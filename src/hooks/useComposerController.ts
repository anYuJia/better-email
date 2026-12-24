import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  emptyDraft,
  isDraftEmpty,
  type SendUndoDelaySeconds,
} from '../app/appConfig';
import {
  analyzeCrossAccountRisks,
  type CrossAccountRiskItem,
} from '../app/crossAccountRisk';
import type {
  Account,
  AccountScope,
  Contact,
  ComposerAutosave,
  DraftInput,
  Folder,
  FolderRole,
  MailIdentity,
  MessageSummary,
  OutboundAttachmentInput,
  OutboxItem,
} from '../app/types';
import type { PendingSendUndo } from '../components/UndoSnackbarStack';
import { formatDate } from '../mailUtils';
import { invoke } from '../tauriBridge';
import { IPC } from '../ipc/commands';
import useComposeFromMessage from './useComposeFromMessage';
import useComposerSend from './useComposerSend';
import useComposerRecovery from './useComposerRecovery';
import useQuickReplyDraft from './useQuickReplyDraft';
import useComposerTemplates from './useComposerTemplates';
import useComposerAttachments from './useComposerAttachments';
import { pendingAttachmentRecovery } from '../app/attachmentImports';
import { canonicalRecipientEmails, invalidDraftRecipientMessage, splitRecipientTokens, parseRecipientToken } from '../components/composer/recipientAddresses';


type LoadMetaResult = {
  folderId: number | null;
  folders: Folder[];
};

export type ReaderReplyTarget = { key: string; focus: () => void };

export type OpenComposerOptions = {
  restoreAutosave?: boolean;
  replaceExisting?: boolean;
};

type UseComposerControllerOptions = {
  account: Account | null;
  mailboxScope?: AccountScope;
  accounts: Account[];
  identities: MailIdentity[];
  selectedId: number | null;
  quickReplyAccountId?: number | null;
  pendingSendUndo: PendingSendUndo | null;
  sendUndoDelaySeconds: SendUndoDelaySeconds;
  setOutbox: Dispatch<SetStateAction<OutboxItem[]>>;
  setPendingSendUndo: Dispatch<SetStateAction<PendingSendUndo | null>>;
  setSelectedId: Dispatch<SetStateAction<number | null>>;
  setStatus: Dispatch<SetStateAction<string>>;
  showToast: (text: string) => void;
  loadMeta: (folderId?: number | null) => Promise<LoadMetaResult>;
  refreshAll: () => Promise<void>;
  refreshContacts?: () => Promise<unknown>;
  focusMailboxRole: (role: FolderRole, targetAccountId: number | null, statusMessage: string) => Promise<void>;
  openExternalComposer?: (nextDraft?: DraftInput, options?: OpenComposerOptions) => void;
  onOpenError?: (message: string) => void;
  setSendProgress?: (progress: number | null) => void;
  setSendProgressMessage?: (message: string | null) => void;
  setAttachmentProgress?: (progress: number | null) => void;
  onQueuedSend?: (item: OutboxItem, undo: PendingSendUndo) => Promise<void>;
};

export default function useComposerController({
  account,
  mailboxScope,
  accounts,
  identities,
  selectedId,
  quickReplyAccountId,
  pendingSendUndo,
  sendUndoDelaySeconds,
  setOutbox,
  setPendingSendUndo,
  setStatus,
  showToast,
  refreshAll,
  refreshContacts,
  focusMailboxRole,
  openExternalComposer,
  onOpenError,
  setSendProgress,
  setSendProgressMessage,
  setAttachmentProgress,
  onQueuedSend,
}: UseComposerControllerOptions) {
  const [draft, setDraftState] = useState<DraftInput>(emptyDraft);
  const draftRef = useRef(draft);
  const draftRevisionRef = useRef(0);
  const readerReplyRef = useRef<ReaderReplyTarget | null>(null);
  const editorFlushRef = useRef<(() => void) | null>(null);
  const submissionInFlight = useRef(false);
  const composerActionRef = useRef(0);
  const composeSelectionRef = useRef('');
  composeSelectionRef.current = `${mailboxScope ?? ''}:${quickReplyAccountId ?? ''}:${selectedId ?? ''}`;
  const captureComposeRequestGuard = useCallback(() => {
    const action = composerActionRef.current;
    const revision = draftRevisionRef.current;
    const selection = composeSelectionRef.current;
    return () => action === composerActionRef.current
      && revision === draftRevisionRef.current
      && selection === composeSelectionRef.current
      && !submissionInFlight.current;
  }, []);
  const setDraft: Dispatch<SetStateAction<DraftInput>> = useCallback((value) => {
    const next = typeof value === 'function' ? value(draftRef.current) : value;
    if (next === draftRef.current) return;
    draftRevisionRef.current += 1;
    draftRef.current = next;
    setDraftState(next);
  }, []);
  const getDraftSnapshot = useCallback(() => {
    // Rich text input is batched by animation frame. Actions must first commit
    // the editor DOM; setDraft updates this ref synchronously even while React
    // batches the render, so an existing action closure sees the final edit.
    editorFlushRef.current?.();
    return { draft: draftRef.current, revision: draftRevisionRef.current };
  }, []);
  const {
    quickReplyBody, setQuickReplyBody, getQuickReplySnapshot, clearSubmittedQuickReply,
    quickReplySaveError, retryQuickReplySave,
  } = useQuickReplyDraft(quickReplyAccountId ?? account?.id ?? null, selectedId, setStatus);
  const [isRichComposer, setRichComposer] = useState(true);
  const [isComposerOpen, setComposerOpen] = useState(false);
  const [isComposerMinimized, setComposerMinimized] = useState(false);
  const updateComposerMinimized: Dispatch<SetStateAction<boolean>> = useCallback((value) => {
    if (value !== false) getDraftSnapshot();
    setComposerMinimized(value);
  }, [getDraftSnapshot]);
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  const [composerCloseConfirmOpen, setComposerCloseConfirmOpen] = useState(false);
  const [composerContextAccountId, setComposerContextAccountId] = useState<number | null>(null);
  const [sendRiskConfirm, setSendRiskConfirm] = useState<CrossAccountRiskItem[] | null>(null);
  // The mailbox owning an editing session stays stable if its From identity changes.
  const [recoveryOwner, setRecoveryOwner] = useState<number | null>(null);
  const [recoveryId, setRecoveryId] = useState('');
  const fallbackRecoveryAccount = account?.id || accounts[0]?.id || 0;
  const recoveryDraft = useMemo(() => ({
    ...draft, account_id: draft.account_id || fallbackRecoveryAccount,
  }), [draft, fallbackRecoveryAccount]);
  const {
    composeTemplates,
    setComposeTemplates,
    templateName,
    setTemplateName,
    applyComposeTemplate,
    saveDraftAsTemplate,
    deleteComposeTemplate,
  } = useComposerTemplates({
    draft,
    fallbackAccountId: account?.id ?? accounts[0]?.id ?? 0,
    setDraft,
    setRichComposer,
    setStatus,
  });

  const onAttachmentsReady = useCallback((
    newAttachments: OutboundAttachmentInput[],
    statusPrefix = '已添加附件',
  ) => {
    const validAttachments = newAttachments.filter((attachment) => attachment.filename.trim());
    if (validAttachments.length === 0) {
      setStatus('没有可添加的附件');
      return;
    }
    setDraft((current) => ({
      ...current,
      attachments: [...current.attachments, ...validAttachments],
    }));
    setStatus(`${statusPrefix} ${validAttachments.length} 个`);
  }, [setStatus]);

  const addInlineImages = useCallback((newAttachments: OutboundAttachmentInput[]) => {
    const validAttachments = newAttachments.filter(
      (attachment) => attachment.filename.trim() && attachment.is_inline,
    );
    if (validAttachments.length === 0) {
      setStatus('没有可插入的图片');
      return;
    }
    setDraft((current) => ({
      ...current,
      attachments: [...current.attachments, ...validAttachments],
    }));
  }, [setStatus]);

  const insertInlineImagesAtEnd = useCallback((newAttachments: OutboundAttachmentInput[]) => {
    const validAttachments = newAttachments.filter(
      (attachment) => attachment.filename.trim() && attachment.is_inline,
    );
    if (validAttachments.length === 0) {
      setStatus('没有可插入的图片');
      return;
    }
    setRichComposer(true);
    const imageHtml = validAttachments
      .map((attachment) => (
        `<img src="cid:${attachment.content_id ?? ''}" alt="${(attachment.filename || '图片').replace(/["<>]/g, '')}">`
      ))
      .join('');
    setDraft((current) => {
      const base = current.html_body.trimEnd();
      const separator = base && !base.endsWith('<br>') ? '<br>' : '';
      return {
        ...current,
        attachments: [...current.attachments, ...validAttachments],
        html_body: `${base}${separator}${imageHtml}`,
      };
    });
    setStatus(`已插入 ${validAttachments.length} 张内嵌图片`);
  }, [setStatus]);

  const {
    attachmentImports,
    isImportingAttachments,
    retryAttachmentImport,
    dismissAttachmentImport,
    resetAttachmentImports,
    restoreAttachmentImports,
    getAttachmentSendBlockReason,
    isComposerDropActive,
    pickDraftAttachments,
    buildInlineImageAttachments,
    processDroppedOrPastedFiles,
    handleComposerAttachmentDrop,
    handleComposerAttachmentPaste,
    handleComposerAttachmentDragOver,
    handleComposerAttachmentDragEnter,
    handleComposerAttachmentDragLeave,
  } = useComposerAttachments({
    isComposerOpen,
    setStatus,
    onAttachmentsReady,
    onInlineImagesReady: insertInlineImagesAtEnd,
    setAttachmentProgress,
    canImport: () => !submissionInFlight.current,
    getCurrentAttachments: () => draftRef.current.attachments,
  });
  const { composerAutosave, setComposerAutosave, clearComposerAutosave, retryComposerAutosave, ensureComposerRecovery, readRecovery } =
    useComposerRecovery(recoveryDraft, isRichComposer, isComposerOpen, setStatus,
      pendingAttachmentRecovery(attachmentImports, draft.attachments), recoveryOwner ?? recoveryDraft.account_id, recoveryId);

  const {
    isSubmitting,
    submissionKind,
    sendIssue,
    resetSendIssue,
    saveDraft,
    sendDraft,
    sendQuickReply,
    queueDraft,
    cancelOutboxItem,
    undoPendingSend,
  } = useComposerSend({
    getDraftSnapshot,
    clearSubmittedDraft,
    getQuickReplySnapshot,
    clearSubmittedQuickReply,
    submissionInFlight,
    getAttachmentSendBlockReason,
    beforeSubmitDraft: ensureComposerRecovery,
    account,
    pendingSendUndo,
    sendUndoDelaySeconds,
    setOutbox,
    setPendingSendUndo,
    setStatus,
    showToast,
    draftInputForCurrentAccount,
    threadingForDraft,
    focusMailboxRole,
    refreshAll,
    refreshContacts,
    setSendProgress,
    setSendProgressMessage,
    setAttachmentProgress,
    onQueuedSend,
  });

  const openComposer = useCallback((nextDraft?: DraftInput, options: OpenComposerOptions = {}) => {
    composerActionRef.current += 1;
    if (submissionInFlight.current) {
      setStatus('正在提交邮件，请等待完成后再打开其他草稿');
      return false;
    }
    if (openExternalComposer) {
      openExternalComposer(nextDraft, options);
      return true;
    }
    const shouldReplaceDraft = !isComposerOpen || options.replaceExisting === true;
    const show = (checkpoint?: ComposerAutosave | null) => {
      if (shouldReplaceDraft) {
        resetAttachmentImports();
        resetSendIssue();
        setComposerContextAccountId(nextDraft?.draft_id ? nextDraft.account_id : null);
        setRichComposer(true);
        setSendProgress?.(null);
        setSendProgressMessage?.(null);
        setAttachmentProgress?.(null);
        const initial = checkpoint?.draft ?? nextDraft;
        if (initial) {
          setDraft(initial.account_id || !fallbackRecoveryAccount ? initial : { ...initial, account_id: fallbackRecoveryAccount });
          setRecoveryOwner(checkpoint?.recovery_account_id ?? (initial.account_id || fallbackRecoveryAccount || null));
          // Explicit contact/reply/new requests may coexist with another unfinished letter.
          setRecoveryId(checkpoint ? (checkpoint.recovery_id ?? '') : (initial.draft_id ? '' : crypto.randomUUID()));
        }
        if (options.restoreAutosave && !checkpoint && !nextDraft?.draft_id) setStatus('已打开新邮件');
        if (checkpoint) {
          restoreAttachmentImports(checkpoint.pending_attachments);
          setStatus(`已从恢复点还原邮件：${formatDate(checkpoint.saved_at)}`);
        }
      }
      setSendRiskConfirm(null);
      setComposerMinimized(false);
      setComposerOpen(true);
      setComposerFocusRequest((current) => current + 1);
    };
    const prior = isComposerOpen && shouldReplaceDraft ? getDraftSnapshot().draft : null;
    const needsCheckpoint = prior && (!isDraftEmpty(prior) || getAttachmentSendBlockReason());
    if (needsCheckpoint || (shouldReplaceDraft && options.restoreAutosave)) {
      const isCurrent = captureComposeRequestGuard();
      const prepare = async () => {
        try {
          if (needsCheckpoint) await ensureComposerRecovery({ ...prior, account_id: prior.account_id || fallbackRecoveryAccount });
          if (!isCurrent()) return false;
          const checkpoint = options.restoreAutosave
            ? await readRecovery(nextDraft?.account_id || null, nextDraft?.draft_id ?? null)
            : null;
          if (!isCurrent()) return false;
          show(checkpoint);
          return true;
        } catch (error) {
          if (isCurrent()) {
            const message = `无法打开写信窗口，本机暂存未完成：${String(error)}`;
            setStatus(message);
            if (!isComposerOpen) onOpenError?.(message);
          }
          return false;
        }
      };
      return prepare();
    }
    show();
    return true;
  }, [isComposerOpen, openExternalComposer, setStatus, setSendProgress, setSendProgressMessage, setAttachmentProgress,
    resetAttachmentImports, restoreAttachmentImports, resetSendIssue, readRecovery, fallbackRecoveryAccount, setDraft,
    captureComposeRequestGuard, getDraftSnapshot, getAttachmentSendBlockReason, ensureComposerRecovery, onOpenError]);
  const {
    composeFromMessage: openReplyComposer,
    editDraftMessage,
  } = useComposeFromMessage({
    account,
    identities,
    openComposer,
    captureRequestGuard: captureComposeRequestGuard,
    resolveReplySource: (message) => {
      const snapshot = getQuickReplySnapshot();
      // Keyboard and row-menu replies share the visible message's draft.
      // A matching numeric message id alone is insufficient across accounts.
      return snapshot.key === `${message.account_id}:${message.id}` ? snapshot : undefined;
    },
    onDraftOpened: (accountId) => {
      setComposerContextAccountId(accountId);
      setSendRiskConfirm(null);
    },
    setStatus,
  });

  const composeFromMessage = useCallback(async (
    message: MessageSummary, mode: 'reply' | 'replyAll' | 'forward', prefillBody?: string,
  ) => {
    const key = `${message.account_id}:${message.id}`;
    const source = draftRef.current.quick_reply_source;
    // Re-enter the same expanded reply without replacing edits made there.
    // Explicit AI/generated prefills still request a distinct draft.
    const inline = getQuickReplySnapshot();
    if (source?.key === key && source.mode === mode
      && (prefillBody === undefined || (inline.key === key && prefillBody === inline.body))) {
      return openComposer();
    }
    if (mode === 'reply' && prefillBody === undefined && readerReplyRef.current?.key === key) {
      composerActionRef.current += 1;
      readerReplyRef.current.focus();
      return true;
    }
    return openReplyComposer(message, mode, prefillBody);
  }, [getQuickReplySnapshot, openComposer, openReplyComposer]);
  const quickReplyComposerActive = isComposerOpen && draft.quick_reply_source?.mode === 'reply'
    && draft.quick_reply_source.key === `${quickReplyAccountId ?? account?.id ?? 0}:${selectedId ?? 0}`;

  const crossAccountRisks = useMemo(
    () => analyzeCrossAccountRisks(draft, accounts, {
      originalMessageAccountId: composerContextAccountId,
      contextAccountId: null,
    }),
    [draft, accounts, composerContextAccountId],
  );

  const requestSend = useCallback(async () => {
    const snapshot = getDraftSnapshot().draft;
    const invalidRecipient = invalidDraftRecipientMessage(snapshot);
    if (invalidRecipient) {
      setStatus(invalidRecipient);
      return;
    }
    const risks = analyzeCrossAccountRisks(snapshot, accounts, {
      originalMessageAccountId: composerContextAccountId,
      contextAccountId: null,
    });
    if (risks.length > 0) {
      setSendRiskConfirm(risks);
      return;
    }
    await sendDraft();
  }, [getDraftSnapshot, accounts, composerContextAccountId, sendDraft, setStatus]);

  const confirmSendRisk = useCallback(async () => {
    setSendRiskConfirm(null);
    await sendDraft();
  }, [sendDraft]);


  function composeToContact(contact: Contact) {
    openComposer({
      ...emptyDraft,
      account_id: contact.account_id,
      to: contact.email,
    }, { replaceExisting: true });
    setStatus(`正在给 ${contact.name || contact.email} 写邮件`);
  }

  function closeComposer() {
    composerActionRef.current += 1;
    if (submissionInFlight.current) {
      setStatus('正在提交邮件，请等待完成后再关闭写信窗口');
      return false;
    }
    if (!isDraftEmpty(getDraftSnapshot().draft) || getAttachmentSendBlockReason()) {
      setComposerCloseConfirmOpen(true);
      return false;
    }
    setSendProgress?.(null);
    setSendProgressMessage?.(null);
    setAttachmentProgress?.(null);
    resetAttachmentImports();
    setComposerOpen(false);
    setComposerMinimized(false);
    cleanupTempAttachments();
    return true;
  }

  function forceCloseComposer() {
    composerActionRef.current += 1;
    if (submissionInFlight.current) {
      setStatus('正在提交邮件，请等待完成后再关闭写信窗口');
      return;
    }
    finishCloseComposer();
  }

  function finishCloseComposer() {
    resetAttachmentImports();
    setSendProgress?.(null);
    setSendProgressMessage?.(null);
    setAttachmentProgress?.(null);
    setComposerOpen(false);
    setComposerMinimized(false);
    setComposerCloseConfirmOpen(false);
    cleanupTempAttachments();
  }

  function clearSubmittedDraft(revision: number) {
    if (draftRevisionRef.current !== revision) return false;
    setDraft(emptyDraft);
    clearComposerAutosave();
    finishCloseComposer();
    return true;
  }

  /** 取消/丢弃/发送关闭编辑器后，立即清理不再被草稿/发件箱引用的临时附件。 */
  function cleanupTempAttachments() {
    Promise.resolve(invoke<number>(IPC.CleanupTempAttachments)).catch(() => undefined);
  }

  function draftInputForCurrentAccount(input: DraftInput): DraftInput {
    const resolvedAccountId = input.account_id || account?.id || accounts[0]?.id || 0;
    const resolvedIdentity = identityForDraft({ ...input, account_id: resolvedAccountId });
    return {
      ...input,
      account_id: resolvedAccountId,
      identity_id: input.identity_id || resolvedIdentity?.id || 0,
    };
  }

  function threadingForDraft(input: DraftInput) {
    const inReplyTo = input.in_reply_to?.trim() ?? '';
    const references = input.references?.trim() ?? '';
    return inReplyTo || references
      ? { in_reply_to: inReplyTo, references }
      : null;
  }

  function accountForDraft(input: DraftInput = draft): Account | null {
    const accountId = input.account_id || account?.id || accounts[0]?.id || 0;
    return accounts.find((entry) => entry.id === accountId) ?? account ?? accounts[0] ?? null;
  }

  function identitiesForDraftAccount(input: DraftInput = draft): MailIdentity[] {
    const accountId = input.account_id || account?.id || accounts[0]?.id || 0;
    return identities.filter((identity) => identity.account_id === accountId);
  }

  function identityForDraft(input: DraftInput = draft): MailIdentity | null {
    const draftIdentities = identitiesForDraftAccount(input);
    return (
      draftIdentities.find((identity) => identity.id === input.identity_id) ??
      draftIdentities.find((identity) => identity.is_default) ??
      draftIdentities[0] ??
      null
    );
  }

  function insertSignatureIntoDraft() {
    const signature = identityForDraft()?.signature.trim() || accountForDraft()?.signature.trim() || '';
    if (!signature) {
      setStatus('当前发件身份未设置签名');
      return;
    }
    if (draft.body.includes(signature)) {
      setStatus('签名已在正文中');
      return;
    }
    setDraft((current) => ({
      ...current,
      body: current.body.trimEnd() ? `${current.body.trimEnd()}\n\n${signature}` : signature,
      html_body: current.html_body.trim()
        ? `${current.html_body}<br><br>${signature.replace(/\n/g, '<br>')}`
        : current.html_body,
    }));
    setStatus('已插入当前发件身份签名');
  }

  function removeDraftAttachment(index: number) {
    setDraft((current) => ({
      ...current,
      attachments: current.attachments.filter((_, currentIndex) => currentIndex !== index),
    }));
    setStatus('已移除附件');
  }

  function addContactsToDraft(contactsToAdd: Contact[], field: 'to' | 'cc' | 'bcc' = 'to') {
    const addedIds: number[] = [];
    const skippedIds: number[] = [];
    const fieldLabel = field === 'to' ? '收件人' : field === 'cc' ? '抄送' : '密送';
    const used = canonicalRecipientEmails(draft.to, draft.cc, draft.bcc);
    const currentFieldTokens = splitRecipientTokens(draft[field]);
    for (const contact of contactsToAdd) {
      const primary = parseRecipientToken(contact.email);
      const aliases = [contact.email, ...(contact.aliases ?? [])]
        .map((address) => address.trim().toLowerCase())
        .filter(Boolean);
      if (!primary.valid || aliases.some((address) => used.has(address))) {
        skippedIds.push(contact.id);
        continue;
      }
      used.add(primary.normalized);
      for (const alias of aliases) used.add(alias);
      currentFieldTokens.push(primary.email);
      addedIds.push(contact.id);
    }
    if (addedIds.length > 0) {
      const nextValue = currentFieldTokens.join(', ');
      setDraft((current) => ({ ...current, [field]: nextValue }));
    }
    if (addedIds.length > 0) {
      setStatus(`已添加 ${addedIds.length} 位联系人到${fieldLabel}`);
    } else if (skippedIds.length > 0) {
      setStatus(`联系人已在其他收件字段中，未重复添加`);
    }
    return { addedIds, skippedIds };
  }

  return {
    draft,
    setDraft,
    editorFlushRef,
    readerReplyRef,
    quickReplyComposerActive,
    getDraftSnapshot,
    quickReplyBody,
    setQuickReplyBody,
    quickReplySaveError,
    retryQuickReplySave,
    isSubmitting,
    submissionKind,
    sendIssue,
    attachmentImports,
    isImportingAttachments,
    retryAttachmentImport,
    dismissAttachmentImport,
    isRichComposer,
    setRichComposer,
    composeTemplates,
    setComposeTemplates,
    templateName,
    setTemplateName,
    composerAutosave,
    setComposerAutosave,
    retryComposerAutosave,
    isComposerOpen,
    setComposerOpen,
    isComposerMinimized,
    setComposerMinimized: updateComposerMinimized,
    composerFocusRequest,
    isComposerDropActive,
    composerCloseConfirmOpen,
    setComposerCloseConfirmOpen,
    openComposer,
    closeComposer,
    forceCloseComposer,
    clearComposerAutosave,
    draftInputForCurrentAccount,
    threadingForDraft,
    accountForDraft,
    identityForDraft,
    insertSignatureIntoDraft,
    applyComposeTemplate,
    saveDraftAsTemplate,
    deleteComposeTemplate,
    pickDraftAttachments,
    buildInlineImageAttachments,
    addInlineImages,
    insertInlineImagesAtEnd,
    processDroppedOrPastedFiles,
    handleComposerAttachmentDrop,
    handleComposerAttachmentPaste,
    handleComposerAttachmentDragOver,
    handleComposerAttachmentDragEnter,
    handleComposerAttachmentDragLeave,
    removeDraftAttachment,
    addContactsToDraft,
    composeFromMessage,
    editDraftMessage,
    saveDraft,
    sendDraft,
    requestSend,
    confirmSendRisk,
    sendRiskConfirm,
    setSendRiskConfirm,
    crossAccountRisks,
    composerContextAccountId,
    sendQuickReply,
    queueDraft,
    cancelOutboxItem,
    undoPendingSend,
    composeToContact,
  };
}
