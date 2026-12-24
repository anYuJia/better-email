import type { snapshotMessageSummaries } from '../app/messageActionState';
import React from 'react';
import type {
  Folder,
  Label,
  Message,
  MessageSummary,
  RemoteActionReport,
  RestoreMessageReport,
  UndoMessageSnapshot,
} from '../app/types';
import type { MessageContextAction } from '../components/messageContextMenu';
import { copyTextToClipboard } from '../app/clipboard';
import { invoke } from '../tauriBridge';
import { reportAfterMessageRefresh, toggleMessagesLabel } from './messageActionUtils';
import { IPC } from '../ipc/commands';

type SingleMessageActionOptions = {
  folders: Folder[];
  selected: MessageSummary | null;
  refreshAll: () => Promise<void>;
  setSelectedId: React.Dispatch<React.SetStateAction<number | null>>;
  setStatus: React.Dispatch<React.SetStateAction<string>>;
  snapshotMessages: typeof snapshotMessageSummaries;
  queueUndoAction: (
    title: string,
    snapshots: UndoMessageSnapshot[],
    detail?: string,
  ) => void;
  onReadStateChange?: (messageIds: number[], isRead: boolean) => void;
  clearSelectedDetailIf: (messageId: number) => void;
  patchSelectedDetailMetadata: (
    messageId: number,
    patch: Partial<MessageSummary>,
  ) => void;
  onRequestSnooze: (items: MessageSummary[]) => void;
  onRequestPermanentDelete: (message: MessageSummary) => void;
  actionEpochRef?: React.MutableRefObject<number>;
};

export default function useSingleMessageActions({
  folders,
  selected,
  refreshAll,
  setSelectedId,
  setStatus,
  snapshotMessages,
  queueUndoAction,
  onReadStateChange,
  clearSelectedDetailIf,
  patchSelectedDetailMetadata,
  onRequestSnooze,
  onRequestPermanentDelete,
  actionEpochRef,
}: SingleMessageActionOptions) {
  const labelActionInFlightRef = React.useRef(new Set<string>());
  const actionEpochRefInternal = React.useRef(0);
  const activeActionEpochRef = actionEpochRef ?? actionEpochRefInternal;

  return React.useMemo(() => {
    const beginAction = () => {
      activeActionEpochRef.current += 1;
      return activeActionEpochRef.current;
    };
    const isCurrent = (epoch: number) => epoch === activeActionEpochRef.current;
    const toggleRead = async (message: MessageSummary) => {
      const epoch = beginAction();
      const undoSnapshots = snapshotMessages([message], 'read');
      const nextRead = !message.is_read;
      const report = await invoke<RemoteActionReport>(IPC.SetMessageRead, { messageId: message.id, isRead: nextRead });
      if (!isCurrent(epoch)) return;
      onReadStateChange?.([message.id], nextRead);
      patchSelectedDetailMetadata(message.id, { is_read: nextRead });
      queueUndoAction(message.is_read ? '标为未读' : '标为已读', undoSnapshots);
      await reportAfterMessageRefresh(refreshAll(), report.message, setStatus, () => isCurrent(epoch));
    };

    const toggleStar = async (message: MessageSummary) => {
      const epoch = beginAction();
      const undoSnapshots = snapshotMessages([message], 'star');
      const report = await invoke<RemoteActionReport>(IPC.SetMessageStarred, {
        messageId: message.id,
        isStarred: !message.is_starred,
      });
      if (!isCurrent(epoch)) return;
      patchSelectedDetailMetadata(message.id, { is_starred: !message.is_starred });
      queueUndoAction(message.is_starred ? '取消星标' : '添加星标', undoSnapshots);
      await reportAfterMessageRefresh(refreshAll(), report.message, setStatus, () => isCurrent(epoch));
    };

    async function runMessageAction(message: MessageSummary, action: MessageContextAction) {
      if (action === 'copy-sender' || action === 'copy-subject') {
        const copySender = action === 'copy-sender';
        const value = copySender ? message.sender_email : message.subject;
        await copyTextToClipboard(value);
        setStatus(copySender ? `已复制发件人邮箱：${value}` : `已复制邮件主题：${value}`);
        return;
      }

      if (action === 'read' || action === 'unread') {
        const shouldRead = action === 'read';
        if (message.is_read !== shouldRead) await toggleRead(message);
        return;
      }
      if (action === 'star' || action === 'unstar') {
        const shouldStar = action === 'star';
        if (message.is_starred !== shouldStar) await toggleStar(message);
        return;
      }

      if (action === 'snooze') {
        onRequestSnooze([message]);
        return;
      }

      const undoSnapshots = snapshotMessages([message]);
      if (action === 'permanent-delete') {
        onRequestPermanentDelete(message);
        return;
      }

      if (action === 'restore' || action === 'not-spam') {
        const epoch = beginAction();
        const result = await invoke<RestoreMessageReport>(IPC.RestoreMessageToInbox, { messageId: message.id });
        if (!isCurrent(epoch)) return;
        clearSelectedDetailIf(message.id);
        setSelectedId((current) => current === message.id ? null : current);
        const actionLabel = action === 'restore' ? '恢复到收件箱' : '标记为不是垃圾邮件';
        queueUndoAction(actionLabel, undoSnapshots, result.remote.message);
        await reportAfterMessageRefresh(
          refreshAll(),
          action === 'restore' ? result.remote.message : `已${actionLabel}：${message.subject || '(无主题)'}`,
          setStatus,
          () => isCurrent(epoch),
        );
        return;
      }

      if (action === 'unsnooze') {
        const epoch = beginAction();
        await invoke<Message>(IPC.UnsnoozeMessage, { messageId: message.id });
        if (!isCurrent(epoch)) return;
        clearSelectedDetailIf(message.id);
        setSelectedId((current) => current === message.id ? null : current);
        queueUndoAction('取消稍后处理', undoSnapshots);
        await reportAfterMessageRefresh(
          refreshAll(),
          `已取消稍后处理：${message.subject || '(无主题)'}`,
          setStatus,
          () => isCurrent(epoch),
        );
        return;
      }

      const targetRole = action === 'spam' ? 'spam' : action;
      const epoch = beginAction();
      await invoke(IPC.MoveMessageToRole, { messageId: message.id, role: targetRole });
      if (!isCurrent(epoch)) return;
      clearSelectedDetailIf(message.id);
      setSelectedId((current) => current === message.id ? null : current);
      const actionLabel =
        action === 'archive'
          ? '归档'
          : action === 'spam'
            ? '标为垃圾邮件'
            : '移到废纸篓';
      queueUndoAction(actionLabel, undoSnapshots);
      await reportAfterMessageRefresh(
        refreshAll(),
        `已${actionLabel}：${message.subject || '(无主题)'}`,
        setStatus,
        () => isCurrent(epoch),
      );
    }

    async function moveMessageToFolder(message: MessageSummary, folder: Folder) {
      const epoch = beginAction();
      const undoSnapshots = snapshotMessages([message]);
      await invoke(IPC.MoveMessageToRole, { messageId: message.id, role: folder.role });
      if (!isCurrent(epoch)) return;
      clearSelectedDetailIf(message.id);
      setSelectedId((current) => current === message.id ? null : current);
      queueUndoAction(`移动到 ${folder.name}`, undoSnapshots);
      await reportAfterMessageRefresh(
        refreshAll(),
        `已移动到 ${folder.name}：${message.subject || '(无主题)'}`,
        setStatus,
        () => isCurrent(epoch),
      );
    }

    async function toggleMessageLabel(message: MessageSummary, label: Label) {
      const actionKey = `${message.id}:${label.id}`;
      if (labelActionInFlightRef.current.has(actionKey)) return;
      labelActionInFlightRef.current.add(actionKey);
      const epoch = beginAction();

      const undoSnapshots = snapshotMessages([message], label);
      try {
        const latestLabels = message.labels;
        const hasLabel = latestLabels.includes(label.name);
        await toggleMessagesLabel([message], label, hasLabel);
        if (!isCurrent(epoch)) return;
        // 同步更新 selectedDetail 和 cache 中的 labels
        const nextLabels = hasLabel
          ? latestLabels.filter((l) => l !== label.name)
          : [...latestLabels, label.name];
        patchSelectedDetailMetadata(message.id, { labels: nextLabels });
        queueUndoAction(`${hasLabel ? '移除' : '添加'}标签 ${label.name}`, undoSnapshots);
        await reportAfterMessageRefresh(
          refreshAll(),
          `${hasLabel ? '已移除' : '已添加'}标签 ${label.name}`,
          setStatus,
          () => isCurrent(epoch),
        );
      } finally {
        labelActionInFlightRef.current.delete(actionKey);
      }
    }

    return {
      runMessageAction,
      moveMessageToFolder,
      toggleMessageLabel,
      toggleRead,
      toggleStar,
    };
  }, [
    folders,
    selected,
    refreshAll,
    setSelectedId,
    setStatus,
    snapshotMessages,
    queueUndoAction,
    onReadStateChange,
    clearSelectedDetailIf,
    patchSelectedDetailMetadata,
    onRequestSnooze,
    onRequestPermanentDelete,
    activeActionEpochRef,
  ]);
}
