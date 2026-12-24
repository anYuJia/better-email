import { useRef, type Dispatch, type SetStateAction, type MutableRefObject } from 'react';
import type {
  Message,
  MessageSummary,
  ThreadSummary,
  Attachment,
  AttachmentDownload,
  RemoteImageTrust,
  MailRule,
  SystemFolderRole,
} from '../app/types';
import { invoke } from '../tauriBridge';
import { remoteImageTrustInput } from '../mailUtils';
import { flowInfo, flowWarn } from '../app/logger';
import { IPC } from '../ipc/commands';

function appFlowLog(event: string, details: Record<string, unknown> = {}) {
  flowInfo('app-flow', event, details);
}

function appFlowWarn(event: string, details: Record<string, unknown> = {}) {
  flowWarn('app-flow', event, details);
}

function toSummary(msg: Message): MessageSummary {
  const { body, sanitized_html, ...rest } = msg;
  return rest;
}

type UseReaderActionsOptions = {
  selected: MessageSummary | null;
  selectedDetail: Message | null;
  setSelectedDetail: Dispatch<SetStateAction<Message | null>>;
  onUpdateCache: (message: Message) => void;
  activeThread: ThreadSummary | null;
  folderId: number | null;
  setMessages: Dispatch<SetStateAction<MessageSummary[]>>;
  setThreadMessages: Dispatch<SetStateAction<MessageSummary[]>>;
  setAttachments: Dispatch<SetStateAction<Attachment[]>>;
  setRemoteImageTrusts: Dispatch<SetStateAction<RemoteImageTrust[]>>;
  setRules: Dispatch<SetStateAction<MailRule[]>>;
  setSelectedId: Dispatch<SetStateAction<number | null>>;
  setStatus: Dispatch<SetStateAction<string>>;
  visibleFolderIdForRole: (role: SystemFolderRole, accountId: number) => number | null;
  loadMeta: (folderId: number | null) => Promise<any>;
  loadMessages: (folderId: number | null) => Promise<any>;
  bodyFetchFailedRef: MutableRefObject<Set<number>>;
  bodyFetchInFlightRef: MutableRefObject<Set<number>>;
  onBodyFetchStart: (messageId: number, reason?: 'manual') => void;
  onBodyFetchSuccess: (messageId: number) => void;
  onBodyFetchError: (messageId: number, error: string) => void;
};

export default function useReaderActions({
  selected,
  setSelectedDetail,
  onUpdateCache,
  activeThread,
  folderId,
  setMessages,
  setThreadMessages,
  setAttachments,
  setRemoteImageTrusts,
  setRules,
  setSelectedId,
  setStatus,
  visibleFolderIdForRole,
  loadMeta,
  loadMessages,
  bodyFetchFailedRef,
  bodyFetchInFlightRef,
  onBodyFetchStart,
  onBodyFetchSuccess,
  onBodyFetchError,
}: UseReaderActionsOptions) {
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  function isCurrentMessage(message: Pick<Message, 'id' | 'account_id'>) {
    return selectedRef.current?.id === message.id
      && selectedRef.current.account_id === message.account_id;
  }

  function applyLoadedMessage(updated: Message) {
    const summary = toSummary(updated);
    setMessages((current) => current.map((message) => (message.id === summary.id ? summary : message)));
    if (activeThread) {
      setThreadMessages((current) => current.map((message) => (message.id === summary.id ? summary : message)));
    }
    if (isCurrentMessage(updated)) {
      setSelectedDetail((current) => current?.id === updated.id && current.account_id === updated.account_id ? updated : current);
    }
    // Background completion still warms its own cache. It must never replace
    // the currently displayed message or that message's attachment list.
    onUpdateCache(updated);
  }

  async function renderSelectedWithRemoteImagePolicy(messageId = selected?.id) {
    if (!messageId) return null;
    const updated = await invoke<Message>(IPC.RenderMessageWithRemoteImagePolicy, { messageId });
    applyLoadedMessage(updated);
    return updated;
  }

  async function fetchSelectedBody(isSilent = false) {
    if (!selected || bodyFetchInFlightRef.current.has(selected.id)) return;
    bodyFetchFailedRef.current.delete(selected.id);
    bodyFetchInFlightRef.current.add(selected.id);
    onBodyFetchStart(selected.id, 'manual');
    appFlowLog('manualFetchBody start', {
      messageId: selected.id,
      accountId: selected.account_id,
      mailbox: selected.remote_mailbox,
      uid: selected.remote_uid,
    });
    try {
      const updated = await invoke<Message>(IPC.FetchMessageBody, { messageId: selected.id });
      applyLoadedMessage(updated);
      onBodyFetchSuccess(updated.id);
      let refreshedAttachments: Attachment[] = [];
      let attachmentRefreshFailed = false;
      try {
        refreshedAttachments = await invoke<Attachment[]>(IPC.ListAttachments, { messageId: updated.id });
        if (isCurrentMessage(updated)) setAttachments(refreshedAttachments);
      } catch (attachmentError) {
        attachmentRefreshFailed = true;
        const attachmentMessage = String(attachmentError).replace(/^Error:\s*/i, '');
        if (isCurrentMessage(updated)) setStatus(`正文已加载，但附件列表刷新失败：${attachmentMessage}`);
      }
      appFlowLog('manualFetchBody done', {
        messageId: updated.id,
        bodyLength: updated.body.length,
        htmlLength: updated.sanitized_html.length,
        attachments: refreshedAttachments.length,
      });
      if (!isSilent && !attachmentRefreshFailed && isCurrentMessage(updated)) {
        setStatus('已获取服务器上的正文并保存到本地');
      }
    } catch (error) {
      const message = String(error).replace(/^Error:\s*/i, '');
      bodyFetchFailedRef.current.add(selected.id);
      onBodyFetchError(selected.id, message);
      appFlowWarn('manualFetchBody failed', {
        messageId: selected.id,
        accountId: selected.account_id,
        mailbox: selected.remote_mailbox,
        uid: selected.remote_uid,
        error: message,
      });
      if (!isSilent && isCurrentMessage(selected)) {
        setStatus(`正文获取失败：${message}`);
      }
      throw error;
    } finally {
      bodyFetchInFlightRef.current.delete(selected.id);
    }
  }

  async function allowRemoteImagesForSelectedOnce() {
    if (!selected) return;
    const updated = await invoke<Message>(IPC.RenderMessageWithRemoteImagesOnce, { messageId: selected.id });
    applyLoadedMessage(updated);
    if (isCurrentMessage(updated)) setStatus('已允许查看当前邮件的远程图片');
  }

  async function trustRemoteImagesForSelected(scope: 'sender' | 'domain') {
    if (!selected) return;
    const input = remoteImageTrustInput(selected.account_id, selected.sender_email, scope);
    if (!input.value) {
      setStatus('当前发件人地址不完整，无法加入远程图片信任列表');
      return;
    }
    const trust = await invoke<RemoteImageTrust>(IPC.TrustRemoteImages, { input });
    setRemoteImageTrusts((current) => {
      const withoutDuplicate = current.filter((item) => item.id !== trust.id);
      return [...withoutDuplicate, trust].sort((a, b) => `${a.scope}:${a.value}`.localeCompare(`${b.scope}:${b.value}`));
    });
    let updated = await renderSelectedWithRemoteImagePolicy(selected.id);
    if (
      updated?.security_warnings.some((warning) => warning.includes('远程图片')) &&
      selected.remote_uid > 0
    ) {
      bodyFetchFailedRef.current.delete(selected.id);
      await fetchSelectedBody();
      await renderSelectedWithRemoteImagePolicy(selected.id);
    }
    if (isCurrentMessage(selected)) setStatus(scope === 'sender' ? `已信任发件人远程图片：${trust.value}` : `已信任发件人域名远程图片：${trust.value}`);
  }

  async function blockSelectedSender() {
    if (!selected?.sender_email.trim()) {
      setStatus('当前发件人地址不完整，无法阻止');
      return;
    }
    const sender = selected.sender_email.trim().toLowerCase();
    const saved = await invoke<MailRule>(IPC.UpsertRule, {
      ruleId: null,
      accountId: selected.account_id,
      input: {
        name: `阻止 ${sender}`,
        condition: `from contains ${sender}`,
        action: 'move to spam; stop',
        enabled: true,
      },
    });
    setRules((current) => [...current.filter((rule) => rule.id !== saved.id), saved]);
    await invoke(IPC.MoveMessageToRole, { messageId: selected.id, role: 'spam' });
    const spamFolderId = visibleFolderIdForRole('spam', selected.account_id) ?? folderId;
    await loadMeta(spamFolderId);
    await loadMessages(spamFolderId);
    setSelectedId(selected.id);
    setStatus(`已阻止发件人：${sender}，后续邮件将移入垃圾邮件`);
  }

  async function downloadAttachment(attachment: Attachment): Promise<Attachment> {
    try {
      const result = await invoke<AttachmentDownload>(IPC.DownloadAttachment, { attachmentId: attachment.id });
      setAttachments((current) =>
        current.map((item) => (item.id === result.attachment.id ? result.attachment : item)),
      );
      if (!attachment.is_inline) {
        setStatus(result.message);
      }
      // 返回下载接口写入的新附件：local_path 等字段以服务端结果为准。
      return result.attachment;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!attachment.is_inline) {
        setStatus(`附件下载失败：${message.replace(/^Error:\s*/i, '')}`);
      }
      throw error;
    }
  }

  async function openAttachment(attachment: Attachment) {
    if (!attachment.is_downloaded) {
      setStatus('请先下载附件');
      return;
    }
    try {
      const message = await invoke<string>(IPC.OpenAttachment, { attachmentId: attachment.id });
      setStatus(message);
    } catch (error) {
      setStatus(`附件打开失败：${String(error).replace(/^Error:\s*/i, '')}`);
      await refreshMessageAttachments(attachment.message_id);
    }
  }

  async function refreshMessageAttachments(messageId: number) {
    const owner = selectedRef.current;
    if (!owner || owner.id !== messageId) return;
    try {
      const refreshed = await invoke<Attachment[]>(IPC.ListAttachments, { messageId });
      if (isCurrentMessage(owner)) setAttachments(refreshed);
    } catch {
      // Preserve the original file-access error if refreshing also fails.
    }
  }

  async function saveAttachmentAs(attachment: Attachment) {
    if (!attachment.is_downloaded) {
      setStatus('请先下载附件');
      return;
    }
    try {
      const message = await invoke<string>(IPC.SaveAttachmentAs, { attachmentId: attachment.id });
      setStatus(message);
    } catch (error) {
      setStatus(`附件另存失败：${String(error).replace(/^Error:\s*/i, '')}`);
      await refreshMessageAttachments(attachment.message_id);
    }
  }

  async function exportSelectedMessage() {
    if (!selected) return;
    try {
      const message = await invoke<string>(IPC.ExportMessageAsEml, { messageId: selected.id });
      setStatus(message);
    } catch (error) {
      const msg = String(error).replace(/^Error:\s*/i, '');
      if (msg.includes('取消')) {
        setStatus(msg);
      } else {
        setStatus(`邮件导出失败：${msg}`);
      }
    }
  }

  return {
    fetchSelectedBody,
    renderSelectedWithRemoteImagePolicy,
    allowRemoteImagesForSelectedOnce,
    trustRemoteImagesForSelected,
    blockSelectedSender,
    downloadAttachment,
    openAttachment,
    saveAttachmentAs,
    refreshMessageAttachments,
    exportSelectedMessage,
  };
}
