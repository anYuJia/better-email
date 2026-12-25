import { Button } from './ui/button';
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  ArrowLeft,
} from './icons';
import type {
  AccountScope,
  OutboxItem,
  Attachment,
  Folder,
  Label,
  Message,
  MessageSummary,
  ThreadSummary,
} from '../app/types';
import { formatBytes, formatDate, bodyLooksLikeHtml, htmlHasRenderableContent, htmlHasRemoteVisualContent, isMessageBodyCorrupted } from '../mailUtils';
import ContextMenu from './ContextMenu';
import { registerMobileOverlay } from '../app/mobileOverlayHistory';
import type { BulkMessageAction } from './messageContextMenu';
import useImagePreview, { type PreviewImage, type AttachmentContextMenu } from './reader/useImagePreview';
import useInlineImages from './reader/useInlineImages';
import useReaderAttachments from '../hooks/useReaderAttachments';
import InlineImageNotice from './reader/InlineImageNotice';
import ReaderBodyContent from './ReaderBodyContent';
import ImageContextMenuOverlay from './reader/ImageContextMenuOverlay';
import useReaderCompletion from '../hooks/useReaderCompletion';
import useReaderScrollPosition from '../hooks/useReaderScrollPosition';
import useReaderReveal from '../hooks/useReaderReveal';
import QuickReplySection, { type QuickReplyHandle } from './reader/QuickReplySection';
import type { ComposerSendIssue } from '../hooks/useComposerSend';
import AttachmentList from './reader/AttachmentList';
import ReaderLabelMenu from './reader/ReaderLabelMenu';
import ReaderSecurityBanner from './reader/ReaderSecurityBanner';
import ReaderToolbar from './reader/ReaderToolbar';
import ReaderSubject from './reader/ReaderSubject';
import ReaderAccountSource from './reader/ReaderAccountSource';
import SenderIdentity from './reader/SenderIdentity';
import ReaderTranslationPanel from './reader/ReaderTranslationPanel';
import useMessageTranslation from '../hooks/useMessageTranslation';
import type { ReaderReplyTarget } from '../hooks/useComposerController';
import type { ReaderBodyFetchState } from '../hooks/useReaderBodyLoading';
import { readerBodyErrorKind } from '../hooks/readerBodyState';
import EmailReaderSkeleton, { EmailBodySkeleton } from './EmailReaderSkeleton';
import DeferredSurface from './DeferredSurface';
import ReaderDeliveryStatus from './reader/ReaderDeliveryStatus';
import { EmptyMessageBody } from './reader/PlainMessageBody';
import EmptyState from './EmptyState';
import { MAX_AUTO_RENDER_BODY_LENGTH } from '../app/messageBodyPolicy';
import type { MessageDetailLoadState } from '../hooks/useMailboxSelectionController';
import type { ThreadLoadState } from '../hooks/useMailboxNavigation';
import ThreadReaderPlaceholder from './reader/ThreadReaderPlaceholder';

const ImagePreviewOverlay = lazy(() => import('./reader/ImagePreviewOverlay'));
const ThreadReaderList = lazy(() => import('./reader/ThreadReaderList'));

type ComposeMode = 'reply' | 'replyAll' | 'forward';
type TrustScope = 'sender' | 'domain';
type ImageContextMenu = PreviewImage & { x: number; y: number } | null;
type ComposeNewFields = {
  to?: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  body?: string;
};

export type ReaderPaneProps = {
  deliveryStatus?: OutboxItem;
  onResolveDelivery?: (outboxId: number, delivered: boolean) => Promise<void>;
  onCancelDelivery?: (item: OutboxItem) => Promise<void>;
  activeThread: ThreadSummary | null;
  threadLoadState?: ThreadLoadState;
  onRetryThread?: () => void;
  threadMessages: MessageSummary[];
  activeThreadSelected: Message | null;
  selected: Message | null;
  mailboxPending?: boolean;
  mailboxError?: string | null;
  selectedSummary?: MessageSummary | null;
  onRepairCredentials?: (accountId: number) => void;
  selectedId: number | null;
  activeSelectedId: number | null;
  canAutomaticallyMarkRead?: boolean;
  detailLoadState?: MessageDetailLoadState;
  onRetryDetail?: () => void;
  attachmentsLoaded: boolean;
  accountScope: AccountScope;
  showAccountSource?: boolean;
  folders: Folder[];
  labels: Label[];
  attachments: Attachment[];
  selectedSenderTrusted: boolean;
  selectedSenderDomain: string;
  selectedHasRemoteImageWarning: boolean;
  selectedSenderIsExternal: boolean;
  selectedExternalBlocked: boolean;
  selectedWarnExternalSender: boolean;
  selectedInterceptsHttps: boolean;
  onOpenHttpsLink: (href: string) => void;
  onAiError?: (message: string) => void;
  quickReplyBody: string;
  readerReplyRef?: MutableRefObject<ReaderReplyTarget | null>;
  quickReplyComposerActive?: boolean;
  quickReplySaveError?: string | null;
  quickReplySendIssue?: ComposerSendIssue | null;
  onRetryQuickReplySave?: () => void;
  submissionPending?: boolean;
  onSelectMessage: (messageId: number) => void;
  readTriggerKey: number;
  onComposeNew: (fields?: ComposeNewFields) => void;
  onComposeFromMessage: (message: MessageSummary, mode: ComposeMode, prefillBody?: string) => void;
  onRunThreadAction: (action: BulkMessageAction) => void;
  onRequestSnooze: (messages: MessageSummary[]) => void;
  onMoveThreadToFolder: (folder: Folder) => void;
  onToggleThreadLabel: (label: Label) => void;
  onToggleThreadMute: () => void;
  onToggleStar: (message: Message) => void;
  onEditDraft: (message: Message) => void;
  onRestoreFromTrash: () => void;
  onMoveArchive: () => void;
  onMoveTrash: () => void;
  onToggleRead: (message: Message) => void;
  onReadComplete: (message: Message) => void;
  onUnsnooze: () => void;
  onSnooze: () => void;
  onExportMessage: () => void;
  onFetchBody: (isSilent?: boolean) => void | Promise<void>;
  bodyFetchState?: ReaderBodyFetchState | null;
  onMarkNotSpam: () => void;
  onMarkAsSpam: () => void;
  onAllowRemoteImagesOnce: () => void;
  onTrustRemoteImages: (scope: TrustScope) => void;
  onBlockSender: () => void;
  onPermanentlyDelete: () => void;
  onEmptyTrash: () => void;
  onMoveToFolder: (folder: Folder) => void;
  onToggleLabel: (label: Label) => void;
  onCreateLabel?: (name: string, color: string) => Promise<Label>;
  onUpdateLabel?: (id: number, name: string, color: string) => Promise<void>;
  onDeleteLabel?: (id: number) => Promise<void>;
  onOpenAttachment: (attachment: Attachment) => void;
  onRefreshAttachments?: (messageId: number) => Promise<void>;
  onDownloadAttachment: (attachment: Attachment) => void | Promise<Attachment | null | undefined>;
  onSaveAttachmentAs: (attachment: Attachment) => void;
  onQuickReplyChange: (value: string) => void;
  onSendQuickReply: (message: Message) => void;
  onBackToList?: () => void;
  scrollPositions?: Map<string, number>;
  onStatus?: (status: string) => void;
};

function NarrowReaderNavigation({ onBack, threadMember = false }: { onBack?: () => void; threadMember?: boolean }) {
  const backRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onBack);
  closeRef.current = onBack;
  useLayoutEffect(() => {
    if (!threadMember || !backRef.current) return;
    backRef.current.focus({ preventScroll: true });
    return registerMobileOverlay(backRef.current, () => closeRef.current?.());
  }, [threadMember]);
  if (!onBack) return null;
  return (
    <nav className={threadMember ? 'narrow-reader-navigation thread-member-navigation' : 'narrow-reader-navigation'} aria-label="阅读导航">
      <Button variant="inherit" size="auto" type="button" ref={backRef} data-narrow-reader-back onClick={onBack}>
        <ArrowLeft size={18} aria-hidden="true" />
        {threadMember ? '返回会话' : '返回邮件列表'}
      </Button>
    </nav>
  );
}

function ReaderPane({
  deliveryStatus,
  onResolveDelivery,
  onCancelDelivery,
  activeThread: selectedThread,
  threadLoadState = null,
  onRetryThread,
  threadMessages,
  activeThreadSelected,
  selected: providedSelected,
  mailboxPending = false,
  mailboxError = null,
  selectedSummary,
  onRepairCredentials,
  selectedId,
  activeSelectedId,
  canAutomaticallyMarkRead = false,
  detailLoadState = { status: 'idle' },
  onRetryDetail,
  attachmentsLoaded,
  readTriggerKey,
  accountScope,
  showAccountSource = accountScope === 'all',
  folders,
  labels,
  attachments,
  selectedSenderTrusted,
  selectedSenderDomain,
  selectedHasRemoteImageWarning,
  selectedSenderIsExternal,
  selectedExternalBlocked,
  selectedWarnExternalSender,
  selectedInterceptsHttps,
  onOpenHttpsLink,
  onAiError,
  quickReplyBody,
  readerReplyRef,
  quickReplyComposerActive,
  quickReplySaveError,
  quickReplySendIssue,
  onRetryQuickReplySave,
  submissionPending,
  onSelectMessage,
  onComposeNew,
  onComposeFromMessage,
  onRunThreadAction,
  onRequestSnooze,
  onMoveThreadToFolder,
  onToggleThreadLabel,
  onToggleThreadMute,
  onToggleStar,
  onEditDraft,
  onRestoreFromTrash,
  onMoveArchive,
  onMoveTrash,
  onToggleRead,
  onReadComplete,
  onUnsnooze,
  onSnooze,
  onExportMessage,
  onFetchBody,
  bodyFetchState = null,
  onMarkNotSpam,
  onMarkAsSpam,
  onAllowRemoteImagesOnce,
  onTrustRemoteImages,
  onBlockSender,
  onPermanentlyDelete,
  onEmptyTrash,
  onMoveToFolder,
  onToggleLabel,
  onCreateLabel,
  onUpdateLabel,
  onDeleteLabel,
  onOpenAttachment,
  onRefreshAttachments,
  onDownloadAttachment,
  onSaveAttachmentAs,
  onQuickReplyChange,
  onSendQuickReply,
  onBackToList,
  scrollPositions,
  onStatus,
}: ReaderPaneProps) {
  const [member, setMember] = useState<{ threadKey: string; id: number } | null>(null);
  const threadReaderRef = useRef<HTMLElement | null>(null);
  const returnFocusId = useRef<number | null>(null);
  const threadVisibleWindowRef = useRef<{ threadKey: string; count: number } | null>(null);
  const selectedThreadKey = selectedThread?.thread_key ?? null;
  const handleThreadMemberSelect = useCallback((id: number) => {
    if (!selectedThreadKey) return;
    setMember({ threadKey: selectedThreadKey, id });
    onSelectMessage(id);
  }, [onSelectMessage, selectedThreadKey]);
  const handleThreadVisibleCountChange = useCallback((count: number) => {
    if (!selectedThreadKey) return;
    threadVisibleWindowRef.current = { threadKey: selectedThreadKey, count };
  }, [selectedThreadKey]);
  const memberBelongs = Boolean(member && member.threadKey === selectedThread?.thread_key
    && member.id === activeSelectedId);
  const readingMember = Boolean(memberBelongs && !threadLoadState && !mailboxPending);
  useLayoutEffect(() => {
    if (!member) return;
    if (!memberBelongs) {
      setMember(null);
      return;
    }
    // 刷新会话期间保持成员归属；等新列表到达后再判断成员是否已被移动走。
    if (mailboxPending || threadLoadState?.threadKey === member.threadKey) return;
    if (threadMessages.length > 0 && !threadMessages.some((item) => item.id === member.id)) {
      setMember(null);
      onSelectMessage(threadMessages[threadMessages.length - 1].id);
    }
  }, [member, memberBelongs, mailboxPending, threadLoadState, threadMessages, onSelectMessage]);
  const activeThread = readingMember ? null : selectedThread;
  const closeMember = () => {
    returnFocusId.current = member?.id ?? null;
    setMember(null);
    const latest = threadMessages[threadMessages.length - 1];
    if (latest) onSelectMessage(latest.id);
  };
  useLayoutEffect(() => {
    if (!activeThread || returnFocusId.current == null) return;
    const row = threadReaderRef.current?.querySelector<HTMLElement>(`[data-message-id="${returnFocusId.current}"]`);
    row?.focus({ preventScroll: true });
    returnFocusId.current = null;
  }, [activeThread, readingMember]);
  const backNavigation = <NarrowReaderNavigation threadMember={readingMember} onBack={readingMember ? closeMember : onBackToList} />;
  const currentThreadLoadState = threadLoadState?.threadKey === activeThread?.thread_key ? threadLoadState : null;
  const threadUnavailable = Boolean(activeThread && (currentThreadLoadState || threadMessages.length === 0));
  const selected = mailboxPending || threadUnavailable ? null : providedSelected;
  const [linksRevealed, setLinksRevealed] = useState(false);
  const quickReplyRef = useRef<QuickReplyHandle>(null);
  const [expandedBody, setExpandedBody] = useState<{ id: number; source: string } | null>(null);
  const selectedBodySource = selected ? selected.body || selected.sanitized_html : '';
  const isBodyExpanded = Boolean(selected && expandedBody?.id === selected.id
    && expandedBody.source === selectedBodySource);
  const requiresExplicitRender = Boolean(selected
    && Math.max(selected.body.length, selected.sanitized_html.length) > MAX_AUTO_RENDER_BODY_LENGTH
    && !isBodyExpanded);
  const invalidBody = useMemo(() => !requiresExplicitRender && Boolean(selected && isMessageBodyCorrupted(selected.body)), [requiresExplicitRender, selected?.body]);
  const activeBodyFetchState: ReaderBodyFetchState | null = bodyFetchState?.messageId === selected?.id ? bodyFetchState
    : selected && invalidBody
      ? { messageId: selected.id, status: 'error', errorKind: 'invalid-content', error: '正文格式解析失败，邮件及附件已安全保存在本地。' } : null;
 // Only the current message's usable local body may remain visible on refresh.
 // A header-only or corrupt message still uses the blocking recovery state.
  const cachedBodyRefresh = selected && selected.id === selectedId && activeBodyFetchState
    && activeBodyFetchState.errorKind !== 'invalid-content'
    && !isMessageBodyCorrupted(selected.body)
    && (selected.remote_body_fetched === true || selected.body.trim() || selected.sanitized_html.trim())
    ? activeBodyFetchState : null;
  const cachedBodyNeedsLogin = cachedBodyRefresh?.status === 'error'
    && (cachedBodyRefresh.errorKind ?? readerBodyErrorKind(cachedBodyRefresh.error ?? '')) === 'credentials';
  const isActiveMessage = Boolean(selected && selected.id === activeSelectedId);
  const canCompleteReading = isActiveMessage && canAutomaticallyMarkRead && !activeThread && activeBodyFetchState == null;
  useEffect(() => setExpandedBody(null), [selected?.id]);
  const {
    readerRef,
    bodySelected,
    isBodyRenderReady,
    showPlaceholder,
    maybeCompleteReading,
  } = useReaderCompletion({
    selected,
    selectedId,
    readTriggerKey,
    onReadComplete,
    canRenderBody: !requiresExplicitRender,
    canCompleteReading,
  });






  const [imageContextMenu, setImageContextMenu] = useState<ImageContextMenu>(null);
  const [attachmentContextMenu, setAttachmentContextMenu] = useState<AttachmentContextMenu>(null);




  const {
    imagePreview,
    imagePreviewZoom,
    imagePreviewScale,
    imagePreviewFit,
    imagePreviewPan,
    isImagePreviewPanning,
    imagePreviewLoading,
    imagePreviewError,
    imagePreviewStageRef,
    imagePreviewImageRef,
    openImagePreview,
    openImagePreviewFromContextMenu,
    closeImagePreview,
    restoreImagePreviewFocus,
    resetImagePreview,
    zoomIn,
    zoomOut,
    showOriginalSize,
    handleImageLoad,
    handleImagePreviewError,
    handleImagePreviewWheel,
    handleImagePreviewPointerDown,
    handleImagePreviewPointerMove,
    stopImagePreviewPanning,
    downloadImage,
    saveImageAs,
    downloadPreviewImage,
    savePreviewImageAs,
    copyPreviewImageSource,
    copyPreviewImageToClipboard,
    handleReaderHtmlClick,
    handleReaderHtmlContextMenu,
  } = useImagePreview(
    selected,
    imageContextMenu,
    setImageContextMenu,
    attachmentContextMenu,
    setAttachmentContextMenu,
    onStatus,
  );

  const {
    downloadingAttachmentIds,
    attachmentErrors,
    setAttachmentErrors,
    isDownloadingAllAttachments,
    regularAttachments,
    pendingAttachmentCount,
    regularAttachmentTotalSize,
    handleAttachmentDownload,
    handleDownloadAllAttachments,
    previewAttachment,
    attachmentMenuItems,
  } = useReaderAttachments({
    attachments,
    selectedId,
    onDownloadAttachment,
    onOpenAttachment,
    onRefreshAttachments,
    onSaveAttachmentAs,
    openImagePreview,
  });


  const {
    inlineImageResolution,
    inlineImageError,
    inlineImageRefreshError,
    isDownloadingInlineImages,
    isRefreshingInlineImages,
    handleLoadInlineImages,
  } = useInlineImages({
    selected: requiresExplicitRender ? null : bodySelected,
    attachments: bodySelected && !requiresExplicitRender ? attachments : [],
    attachmentErrors,
    setAttachmentErrors,
    onFetchBody: () => onFetchBody(true),
    handleAttachmentDownload,
  });

  const requestBodyFromReader = () => {
 // The reader already renders an actionable error for this request.
    Promise.resolve(onFetchBody(true)).catch(() => undefined);
  };

  const retryBodyInPlace = () => {
 // The retry button is replaced by loading UI, so keep a stable focus target.
    readerRef.current?.focus({ preventScroll: true });
    requestBodyFromReader();
  };

  const visibleSecurityWarnings = useMemo(
    () => selected?.security_warnings.filter(
      (warning) =>
        warning !== '正文包含外部链接，请核对域名后再访问。' &&
        !(selectedSenderTrusted && warning.includes('远程图片')),
    ) ?? [],
    [selected?.security_warnings, selectedSenderTrusted],
  );
  const readerHtml = inlineImageResolution.html;
  const handleRepairSelectedCredentials = useCallback(() => {
    if (onRepairCredentials && selected) onRepairCredentials(selected.account_id);
  }, [onRepairCredentials, selected]);
  const hasRenderableHtml = useMemo(() => Boolean(
    !requiresExplicitRender && bodySelected?.sanitized_html.trim()
      && htmlHasRenderableContent(readerHtml),
  ), [requiresExplicitRender, bodySelected?.sanitized_html, readerHtml]);
  const selectedBodyLooksLikeHtml = useMemo(() => !requiresExplicitRender && Boolean(bodySelected && bodyLooksLikeHtml(bodySelected.body)), [requiresExplicitRender, bodySelected?.body]);
  const selectedHasRemoteVisualContent = useMemo(() => !requiresExplicitRender && Boolean(
    bodySelected && htmlHasRemoteVisualContent(bodySelected.body),
  ), [requiresExplicitRender, bodySelected?.body]);
  const shouldOfferRemoteContent = Boolean(
    bodySelected
      && (selectedHasRemoteImageWarning || selectedHasRemoteVisualContent)
      && !hasRenderableHtml
      && bodySelected.body.trim(),
  );
  const isSelectedBodyCorrupted = useMemo(() => !requiresExplicitRender && Boolean(bodySelected && isMessageBodyCorrupted(bodySelected.body)), [requiresExplicitRender, bodySelected?.body]);
  const plainBodyForReader = !requiresExplicitRender && bodySelected && !bodySelected.sanitized_html.trim() && !selectedBodyLooksLikeHtml && !isSelectedBodyCorrupted
    ? bodySelected.body
    : '';
  const selectedHasLinks = useMemo(() => {
    if (!bodySelected || requiresExplicitRender) return false;
    if (/href\s*=\s*["']https?:\/\//i.test(bodySelected.sanitized_html)) return true;
    return /https?:\/\/[^\s"'<>]+/i.test(bodySelected.body);
  }, [requiresExplicitRender, bodySelected?.sanitized_html, bodySelected?.body]);
  const linksHidden = Boolean(selectedInterceptsHttps && !linksRevealed);

  useEffect(() => {
    setLinksRevealed(false);
  }, [selectedId]);
 // 正文真正渲染出来、且展示的就是当前选中的邮件时才显示快速回复框：
 // 切换加载期间、正文未就绪、附件列表未加载完
 // 或内嵌图片尚未解析完成时都不出现，避免回复框先于内容出现
 // （含"有图片的邮件先出回复框、图片后加载出来"的情况）
  const inlineImagesSettled = Boolean(
    inlineImageResolution.pendingAttachments.length === 0 || inlineImageError,
  );
 // A successfully loaded empty message is still replyable. Loading and failed
 // fetches must not be mistaken for that empty state (including cached reloads).
  const canShowQuickReply = isBodyRenderReady && isActiveMessage && attachmentsLoaded
    && inlineImagesSettled && activeBodyFetchState == null;

  const replyTargetKey = selected && !activeThread && selected.folder_role !== 'drafts' && selected.folder_role !== 'trash' && canShowQuickReply
    ? `${selected.account_id}:${selected.id}` : null;
  useLayoutEffect(() => {
    if (!readerReplyRef || !replyTargetKey) return undefined;
    const target = { key: replyTargetKey, focus: () => quickReplyRef.current?.focus() };
    readerReplyRef.current = target;
    return () => { if (readerReplyRef.current === target) readerReplyRef.current = null; };
  }, [readerReplyRef, replyTargetKey]);

  // Thread summaries remember scroll without participating in the single
  // message's "read to the bottom" completion policy.
  useReaderScrollPosition(
    activeThread ? threadReaderRef : readerRef,
    activeThread ? `thread:${accountScope}:${activeThread.thread_key}`
      : selected ? `${selected.account_id}:${selected.id}` : null,
    activeThread ? !threadUnavailable
 // A visible cached body is still a reading surface. Only a blocking
 // placeholder should suppress scroll tracking during refresh.
      : isBodyRenderReady && attachmentsLoaded && (activeBodyFetchState == null || cachedBodyRefresh != null),
    scrollPositions,
  );
  useReaderReveal(
    readerRef,
    selected && !activeThread ? `${selected.account_id}:${selected.id}` : null,
    isBodyRenderReady && activeBodyFetchState == null,
  );

  useEffect(() => {
    maybeCompleteReading();
  }, [maybeCompleteReading, readerHtml, plainBodyForReader]);

  const {
    needsTranslation,
    translationState,
    translate: translateMessage,
    toggleTranslation,
  } = useMessageTranslation(requiresExplicitRender ? null : selected, { sourceHtml: readerHtml, onError: onAiError });
  const translationContent = useMemo(() => (
    translationState.status === 'success' && translationState.showTranslation
      ? {
        format: translationState.format,
        content: translationState.translation,
      }
      : null
  ), [
    translationState.format,
    translationState.showTranslation,
    translationState.status,
    translationState.translation,
  ]);

  if (mailboxPending) {
    return <section className="reader-panel" aria-busy={!mailboxError}>{backNavigation}<article className="reader">
      {mailboxError ? <EmptyMessageBody title="邮件列表加载失败" detail="请在邮件列表中重试，已缓存的邮件仍保留。" /> : <EmailBodySkeleton />}
    </article></section>;
  }
  if (activeThread) {
    return (
      <section className="reader-panel" ref={threadReaderRef} tabIndex={-1} aria-busy={currentThreadLoadState?.status === 'loading'}>
        {backNavigation}
        <article className="reader thread-reader">
          {threadUnavailable ? <ThreadReaderPlaceholder thread={activeThread}
            state={currentThreadLoadState?.status ?? 'empty'} onRetry={onRetryThread && (() => {
              threadReaderRef.current?.focus({ preventScroll: true });
              onRetryThread();
            })} /> : <Suspense fallback={<ThreadReaderPlaceholder thread={activeThread} />}>
            <ThreadReaderList
              key={activeThread.thread_key} restoreMemberId={returnFocusId.current}
              restoreVisibleCount={threadVisibleWindowRef.current?.threadKey === activeThread.thread_key
                ? threadVisibleWindowRef.current.count : undefined}
              onVisibleCountChange={handleThreadVisibleCountChange}
              activeThread={activeThread}
              threadMessages={threadMessages}
              activeThreadSelected={activeThreadSelected}
              selectedId={selectedId}
              showAccountSource={showAccountSource}
              folders={folders}
              labels={labels}
              onSelectMessage={handleThreadMemberSelect}
              onRunThreadAction={onRunThreadAction}
              onRequestSnooze={onRequestSnooze}
              onComposeFromMessage={onComposeFromMessage}
              onMoveThreadToFolder={onMoveThreadToFolder}
              onToggleThreadLabel={onToggleThreadLabel}
              onToggleThreadMute={onToggleThreadMute}
 />
          </Suspense>}
        </article>
      </section>
    );
  }

  if (!selected) {
    const detailFailed = detailLoadState.status === 'error' && detailLoadState.messageId === activeSelectedId;
    const summary = selectedSummary?.id === activeSelectedId ? selectedSummary : null;
    if (summary) {
      return <section className="reader-panel">
        {backNavigation}
        <article className="reader">
          <header className="reader-header">
            <ReaderSubject subject={summary.subject} />
            <SenderIdentity message={summary} onComposeNew={onComposeNew} />
            <div className="reader-actions-placeholder" aria-hidden="true" />
            <div className="reader-context-row">
              <div className="reader-meta">
                <time dateTime={summary.received_at}>{formatDate(summary.received_at)}</time>
                {showAccountSource && summary.account_email && <ReaderAccountSource email={summary.account_email} />}
              </div>
            </div>
          </header>
          {detailFailed ? <EmptyMessageBody role="alert" title="无法加载这封邮件" detail="邮件仍保留在列表中，请重试。"
            action={<Button variant="inherit" size="auto" type="button" className="reader-warning-primary-action" onClick={onRetryDetail}>重新加载邮件</Button>} /> : <EmailBodySkeleton />}
        </article>
      </section>;
    }
    return (
      <section className="reader-panel">
        {backNavigation}
        {activeSelectedId && !detailFailed ? <article className="reader" aria-busy="true" aria-label="正在加载邮件"><EmailReaderSkeleton /></article>
          : detailFailed ? <article className="reader"><EmptyMessageBody
            role="alert"
            title="无法加载这封邮件"
            detail="邮件列表仍可使用。请重试，或选择另一封邮件。"
            action={<Button variant="inherit" size="auto" type="button" className="reader-warning-primary-action" onClick={onRetryDetail}>重新加载邮件</Button>}
 /></article> : <div className="empty-reader">
          <EmptyState
            className="empty-reader-quiet"
            role="status"
            live="polite"
            title="未选择邮件"
            detail="从列表中选择一封邮件即可在这里阅读。"
          />
        </div>}
      </section>
    );
  }

  const isDraft = selected.folder_role === 'drafts';
  const isTrash = selected.folder_role === 'trash';

  return (
    <section className="reader-panel" ref={readerRef} tabIndex={-1} aria-label="邮件阅读区域" onScroll={maybeCompleteReading}>
      {backNavigation}
      <article className="reader">
        <ReaderToolbar
          selected={selected}
          folders={folders}
          selectedSenderTrusted={selectedSenderTrusted}
          selectedSenderDomain={selectedSenderDomain}
          selectedExternalBlocked={selectedExternalBlocked}
          onTrustRemoteImages={onTrustRemoteImages}
          onBlockSender={onBlockSender}
          needsTranslation={needsTranslation}
          translationActive={translationState.status === 'success' && translationState.showTranslation}
          translationCompleted={translationState.status === 'success'}
          translationLoading={translationState.status === 'translating'}
          onTranslateMessage={translateMessage}
          onToggleTranslation={toggleTranslation}
          onToggleStar={onToggleStar}
          onEditDraft={onEditDraft}
          onComposeNew={onComposeNew}
          onComposeFromMessage={onComposeFromMessage}
          onReply={() => {
            if (readerReplyRef) {
              onComposeFromMessage(selected, 'reply');
              return;
            }
            if (quickReplyRef.current) {
              quickReplyRef.current.focus();
              return;
            }
 // A body still loading (or requiring explicit approval) has no
 // inline editor. Preserve its saved reply in the full composer.
            onComposeFromMessage(selected, 'reply', quickReplyBody);
          }}
          onRestoreFromTrash={onRestoreFromTrash}
          onMoveArchive={onMoveArchive}
          onToggleRead={onToggleRead}
          onMoveTrash={onMoveTrash}
          onUnsnooze={onUnsnooze}
          onSnooze={onSnooze}
          onExportMessage={onExportMessage}
          onFetchBody={requestBodyFromReader}
          onMarkNotSpam={onMarkNotSpam}
          onMarkAsSpam={onMarkAsSpam}
          onPermanentlyDelete={onPermanentlyDelete}
          onEmptyTrash={onEmptyTrash}
          onMoveToFolder={onMoveToFolder}
          metadata={(
            <div className="reader-meta">
              <time dateTime={selected.received_at}>{formatDate(selected.received_at)}</time>
              {showAccountSource && selected.account_email && <ReaderAccountSource email={selected.account_email} />}
              {selected.snoozed_until && <span>稍后到 {formatDate(selected.snoozed_until)}</span>}
            </div>
          )}
          labelsMenu={(
            <ReaderLabelMenu
              selectedLabels={selected.labels}
              labels={labels}
              onToggleLabel={onToggleLabel}
              onCreateLabel={onCreateLabel}
              onUpdateLabel={onUpdateLabel}
              onDeleteLabel={onDeleteLabel}
 />
          )}
 />

        {deliveryStatus?.message_id === selected.id && <ReaderDeliveryStatus key={deliveryStatus.id} item={deliveryStatus} onResolve={onResolveDelivery} onCancel={onCancelDelivery} onRepairCredentials={onRepairCredentials ? () => onRepairCredentials(selected.account_id) : undefined} />}

        {regularAttachments.length > 0 && (
          <AttachmentList
            key={`attachments:${selected.account_id}:${selected.id}`}
            attachments={regularAttachments}
            pendingAttachmentCount={pendingAttachmentCount}
            totalSize={regularAttachmentTotalSize}
            downloadingIds={downloadingAttachmentIds}
            errors={attachmentErrors}
            isDownloadingAll={isDownloadingAllAttachments}
            onDownloadAll={handleDownloadAllAttachments}
            onDownload={handleAttachmentDownload}
            onPreview={previewAttachment}
            onOpen={onOpenAttachment}
            onContextMenu={setAttachmentContextMenu}
 />
        )}

        <InlineImageNotice
          inlineImageResolution={inlineImageResolution}
          inlineImageError={inlineImageError}
          inlineImageRefreshError={inlineImageRefreshError}
          isDownloadingInlineImages={isDownloadingInlineImages}
          isRefreshingInlineImages={isRefreshingInlineImages}
          onLoadInlineImages={handleLoadInlineImages}
 />



        <ReaderSecurityBanner
          warnings={visibleSecurityWarnings}
          showRemoteImageNote={selectedHasRemoteImageWarning || shouldOfferRemoteContent}
          hasRenderableHtml={hasRenderableHtml}
          selectedSenderTrusted={selectedSenderTrusted}
          selectedSenderDomain={selectedSenderDomain}
          selectedSenderIsExternal={selectedSenderIsExternal}
          selectedExternalBlocked={selectedExternalBlocked}
          selectedWarnExternalSender={selectedWarnExternalSender}
          showLinkAction={Boolean(selectedInterceptsHttps && selectedHasLinks)}
          linkActionLabel={linksRevealed ? '隐藏链接' : '查看链接'}
          onLinkAction={() => setLinksRevealed((current) => !current)}
          onAllowRemoteImagesOnce={onAllowRemoteImagesOnce}
          onTrustSender={() => onTrustRemoteImages('sender')}
          onTrustDomain={() => onTrustRemoteImages('domain')}
 />

        {cachedBodyRefresh && (
          <div className="reader-translation-banner" role={cachedBodyRefresh.status === 'error' ? 'alert' : 'status'}>
            <span>{cachedBodyRefresh.status === 'loading'
              ? '正在重新获取正文，仍可阅读本地版本。'
              : cachedBodyNeedsLogin ? '需要恢复登录，仍在显示本地版本。' : '未能重新获取正文，仍在显示本地版本。'}</span>
            {cachedBodyRefresh.status === 'error' && (cachedBodyNeedsLogin && onRepairCredentials
              ? <Button variant="inherit" size="auto" type="button" onClick={() => onRepairCredentials(selected.account_id)}>重新登录账号</Button>
              : selected.remote_uid > 0 && <Button variant="inherit" size="auto" type="button" onClick={retryBodyInPlace}>重新获取正文</Button>)}
          </div>
        )}

        {requiresExplicitRender && (!activeBodyFetchState || cachedBodyRefresh) ? (
          <EmptyMessageBody
            title="邮件内容较长，暂未完整显示"
            detail="完整内容已保存在本地，按需加载可保持界面流畅。"
            action={<Button variant="inherit" size="auto" type="button" className="reader-warning-primary-action" onClick={() => setExpandedBody({ id: selected.id, source: selectedBodySource })}>加载完整邮件</Button>}
 />
        ) : <ReaderBodyContent
          largeBodyApproved={isBodyExpanded}
          isBodyRenderReady={isBodyRenderReady}
          showPlaceholder={showPlaceholder}
          hasRenderableHtml={hasRenderableHtml}
          shouldOfferRemoteContent={shouldOfferRemoteContent}
          readerHtml={readerHtml}
          plainBodyForReader={plainBodyForReader}
          linksHidden={linksHidden}
          handleReaderHtmlClick={handleReaderHtmlClick}
          handleReaderHtmlContextMenu={handleReaderHtmlContextMenu}
          onAllowRemoteImagesOnce={onAllowRemoteImagesOnce}
          onOpenLink={onOpenHttpsLink}
          onComposeNew={onComposeNew}
          translation={translationContent}
          bodyFetchStatus={cachedBodyRefresh ? null : activeBodyFetchState?.status ?? null}
          bodyFetchError={activeBodyFetchState?.error ?? null}
          bodyErrorKind={activeBodyFetchState?.errorKind}
          onRepairCredentials={onRepairCredentials ? handleRepairSelectedCredentials : undefined}
          onExportMessage={onExportMessage}
          onRetryBodyFetch={selected.remote_uid > 0 ? retryBodyInPlace : undefined}
        />}

        <ReaderTranslationPanel
          state={translationState}
          needsTranslation={needsTranslation}
          onToggle={toggleTranslation}
 />



        {!isDraft && !isTrash && canShowQuickReply && (
          <QuickReplySection
            key={`quick-reply:${selected.account_id}:${selected.id}`}
            ref={quickReplyRef}
            submissionPending={submissionPending}
            saveError={quickReplySaveError}
            sendIssue={quickReplySendIssue}
            onRetrySave={onRetryQuickReplySave}
            selected={selected}
            quickReplyBody={quickReplyBody}
            continuingInComposer={quickReplyComposerActive}
            onQuickReplyChange={onQuickReplyChange}
            onComposeFromMessage={onComposeFromMessage}
            onSendQuickReply={onSendQuickReply}
 />
        )}
      </article>
      {imagePreview && (
        <Suspense fallback={<DeferredSurface label="正在打开图片预览" />}>
          <ImagePreviewOverlay
            imagePreview={imagePreview}
            imagePreviewFit={imagePreviewFit}
            imagePreviewZoom={imagePreviewZoom}
            imagePreviewScale={imagePreviewScale}
            imagePreviewPan={imagePreviewPan}
            imagePreviewLoading={imagePreviewLoading}
            imagePreviewError={imagePreviewError}
            imagePreviewStageRef={imagePreviewStageRef}
            imagePreviewImageRef={imagePreviewImageRef}
            zoomIn={zoomIn}
            zoomOut={zoomOut}
            showOriginalSize={showOriginalSize}
            resetImagePreview={resetImagePreview}
            saveImageAs={saveImageAs}
            downloadImage={downloadImage}
            handleImageLoad={handleImageLoad}
            handleImagePreviewError={handleImagePreviewError}
            handleImagePreviewWheel={handleImagePreviewWheel}
            handleImagePreviewPointerDown={handleImagePreviewPointerDown}
            handleImagePreviewPointerMove={handleImagePreviewPointerMove}
            stopImagePreviewPanning={stopImagePreviewPanning}
            isPanning={isImagePreviewPanning}
            onClose={closeImagePreview}
            onBackgroundRestored={restoreImagePreviewFocus}
 />
        </Suspense>
      )}
      {imageContextMenu && (
        <ImageContextMenuOverlay
          imageContextMenu={imageContextMenu}
          openImagePreview={openImagePreviewFromContextMenu}
          setImageContextMenu={setImageContextMenu}
          savePreviewImageAs={savePreviewImageAs}
          downloadPreviewImage={downloadPreviewImage}
          copyPreviewImageToClipboard={copyPreviewImageToClipboard}
          copyPreviewImageSource={copyPreviewImageSource}
 />
      )}
      <ContextMenu menu={attachmentContextMenu ? {
        targetKey: attachmentContextMenu.attachment.id,
        x: attachmentContextMenu.x,
        y: attachmentContextMenu.y,
        title: attachmentContextMenu.attachment.filename,
        detail: `${attachmentContextMenu.attachment.mime_type || '未知类型'} · ${formatBytes(attachmentContextMenu.attachment.size_bytes)}`,
        items: attachmentMenuItems(attachmentContextMenu.attachment, attachmentContextMenu.trigger),
        onClose: () => setAttachmentContextMenu(null),
        ariaLabel: '附件操作',
      } : null} />
    </section>
  );
}

export default memo(ReaderPane);
