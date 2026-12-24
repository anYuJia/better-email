import type { snapshotMessageSummaries } from '../app/messageActionState';
import React, { useRef } from 'react';
import type {
  Folder,
  FolderRole,
  Label,
  Message,
  MessageSummary,
  RemoteActionReport,
  RestoreMessageReport,
  UndoMessageSnapshot,
} from '../app/types';
import type { MutableRefObject } from 'react';
import type { LoadMetaResult } from './useAppMetaLoader';
import { invoke } from '../tauriBridge';
import { reportAfterMessageRefresh, toggleMessagesLabel } from './messageActionUtils';
import { IPC } from '../ipc/commands';

type SelectedMessageActionOptions = {
  selected: MessageSummary | null;
  /** 当前列表的可见顺序，用于操作后把阅读器移动到原位置附近。 */
  messages: MessageSummary[];
  folderId: number | null;
  refreshAll: () => Promise<void>;
  loadMeta: (folderId: number | null) => Promise<LoadMetaResult>;
  loadMessages: (folderId: number | null) => Promise<MessageSummary[]>;
  setSelectedId: React.Dispatch<React.SetStateAction<number | null>>;
  setStatus: React.Dispatch<React.SetStateAction<string>>;
  snapshotMessages: typeof snapshotMessageSummaries;
  queueUndoAction: (
    title: string,
    snapshots: UndoMessageSnapshot[],
    detail?: string,
  ) => void;
  clearSelectedDetailIf: (messageId: number) => void;
  patchSelectedDetailMetadata: (
    messageId: number,
    patch: Partial<MessageSummary>,
  ) => void;
  actionEpochRef?: MutableRefObject<number>;
  /** 当前处于会话阅读器：成员单封动作后刷新整个会话，而非跳到顶层列表邻居。 */
  inThreadView?: boolean;
};

export default function useSelectedMessageActions({
  selected,
  messages,
  folderId,
  refreshAll,
  loadMeta,
  loadMessages,
  setSelectedId,
  setStatus,
  snapshotMessages,
  queueUndoAction,
  clearSelectedDetailIf,
  patchSelectedDetailMetadata,
  actionEpochRef,
  inThreadView = false,
}: SelectedMessageActionOptions) {
  const selectedRef = useRef<MessageSummary | null>(null);
  const labelActionInFlightRef = useRef(new Set<string>());
  const actionEpochRefInternal = useRef(0);
  const activeActionEpochRef = actionEpochRef ?? actionEpochRefInternal;

  selectedRef.current = selected;

  return React.useMemo(() => {
    const beginAction = () => {
      activeActionEpochRef.current += 1;
      return activeActionEpochRef.current;
    };
    const isCurrent = (epoch: number) => epoch === activeActionEpochRef.current;

    async function refreshSourceAndSelectNeighbor(messageId: number, epoch: number) {
      const previousIndex = messages.findIndex((message) => message.id === messageId);
      await loadMeta(folderId);
      if (!isCurrent(epoch)) return;
      const refreshedMessages = await loadMessages(folderId);
      if (!isCurrent(epoch)) return;
      const messageStillVisible = refreshedMessages.some((message) => message.id === messageId);

      if (messageStillVisible) {
        // 全局搜索等统一视图可能仍包含已移动邮件；保留当前阅读上下文。
        setSelectedId(messageId);
        return;
      }

      clearSelectedDetailIf(messageId);
      // 删除中间项后，同一索引就是原列表的下一项；删除末项时自然回退到前一项。
      // 线程内邮件不一定存在于顶层 messages，此时退回刷新后第一封可见邮件。
      const fallbackIndex = previousIndex >= 0
        ? Math.min(previousIndex, refreshedMessages.length - 1)
        : 0;
      setSelectedId(refreshedMessages[fallbackIndex]?.id ?? null);
    }

    async function refreshAfterSelectedChange(messageId: number, epoch: number, success: string) {
      const refresh = inThreadView
        ? refreshAll()
        : refreshSourceAndSelectNeighbor(messageId, epoch);
      await reportAfterMessageRefresh(refresh, success, setStatus, () => isCurrent(epoch));
    }

    async function moveSelected(role: FolderRole) {
      if (!selected) return;
      const epoch = beginAction();
      const undoSnapshots = snapshotMessages([selected]);
      const report = await invoke<RemoteActionReport>(IPC.MoveMessageToRole, { messageId: selected.id, role });
      if (!isCurrent(epoch)) return;
      patchSelectedDetailMetadata(selected.id, { folder_role: role });
      queueUndoAction(role === 'trash' ? '移到废纸篓' : role === 'archive' ? '归档' : `移动到 ${role}`, undoSnapshots);
      await refreshAfterSelectedChange(selected.id, epoch, report.message);
    }

    async function moveSelectedToFolder(folder: Folder) {
      if (!selected) return;
      const epoch = beginAction();
      const undoSnapshots = snapshotMessages([selected]);
      const report = await invoke<RemoteActionReport>(IPC.MoveMessageToRole, { messageId: selected.id, role: folder.role });
      if (!isCurrent(epoch)) return;
      patchSelectedDetailMetadata(selected.id, { folder_id: folder.id, folder_role: folder.role });
      queueUndoAction(`移动到 ${folder.name}`, undoSnapshots, report.message);
      await refreshAfterSelectedChange(selected.id, epoch, `已移动到 ${folder.name}`);
    }

    async function markSelectedAsSpam() {
      if (!selected) return;
      const epoch = beginAction();
      const undoSnapshots = snapshotMessages([selected]);
      await invoke(IPC.MoveMessageToRole, { messageId: selected.id, role: 'spam' });
      if (!isCurrent(epoch)) return;
      patchSelectedDetailMetadata(selected.id, { folder_role: 'spam' });
      queueUndoAction('标为垃圾邮件', undoSnapshots);
      await refreshAfterSelectedChange(selected.id, epoch, '已标为垃圾邮件');
    }

    async function markSelectedNotSpam() {
      if (!selected) return;
      const epoch = beginAction();
      const undoSnapshots = snapshotMessages([selected]);
      const result = await invoke<RestoreMessageReport>(IPC.RestoreMessageToInbox, { messageId: selected.id });
      if (!isCurrent(epoch)) return;
      patchSelectedDetailMetadata(selected.id, {
        folder_id: result.restored.folder_id,
        folder_role: result.restored.folder_role,
        is_read: result.restored.is_read,
        is_starred: result.restored.is_starred,
        labels: result.restored.labels,
        snoozed_until: result.restored.snoozed_until,
        remote_mailbox: result.restored.remote_mailbox,
        remote_uid: result.restored.remote_uid,
      });
      queueUndoAction('不是垃圾邮件', undoSnapshots, result.remote.message);
      await refreshAfterSelectedChange(selected.id, epoch, '已移回收件箱，并标记为不是垃圾邮件');
    }

    async function restoreSelectedFromTrash() {
      if (!selected) return;
      const epoch = beginAction();
      const undoSnapshots = snapshotMessages([selected]);
      const result = await invoke<RestoreMessageReport>(IPC.RestoreMessageToInbox, { messageId: selected.id });
      if (!isCurrent(epoch)) return;
      patchSelectedDetailMetadata(selected.id, {
        folder_id: result.restored.folder_id,
        folder_role: result.restored.folder_role,
        is_read: result.restored.is_read,
        is_starred: result.restored.is_starred,
        labels: result.restored.labels,
        snoozed_until: result.restored.snoozed_until,
        remote_mailbox: result.restored.remote_mailbox,
        remote_uid: result.restored.remote_uid,
      });
      queueUndoAction('恢复到收件箱', undoSnapshots, result.remote.message);
      await refreshAfterSelectedChange(selected.id, epoch, result.remote.message);
    }

    async function unsnoozeSelected() {
      if (!selected) return;
      const epoch = beginAction();
      const undoSnapshots = snapshotMessages([selected]);
      const updated = await invoke<Message>(IPC.UnsnoozeMessage, { messageId: selected.id });
      if (!isCurrent(epoch)) return;
      patchSelectedDetailMetadata(selected.id, {
        folder_id: updated.folder_id,
        folder_role: updated.folder_role,
        is_read: updated.is_read,
        snoozed_until: updated.snoozed_until,
      });
      queueUndoAction('取消稍后处理', undoSnapshots);
      await refreshAfterSelectedChange(selected.id, epoch, '已取消稍后处理');
    }

    async function toggleLabel(label: Label) {
      const active = selectedRef.current;
      if (!active) return;
      const actionKey = `${active.id}:${label.id}`;
      if (labelActionInFlightRef.current.has(actionKey)) return;
      labelActionInFlightRef.current.add(actionKey);
      const epoch = beginAction();

      const undoSnapshots = snapshotMessages([active], label);
      try {
        const latestLabels = selectedRef.current?.id === active.id
          ? selectedRef.current.labels
          : active.labels;
        const hasLabel = latestLabels.includes(label.name);
        await toggleMessagesLabel([active], label, hasLabel);
        if (!isCurrent(epoch)) return;
        const nextLabels = hasLabel
          ? latestLabels.filter((l) => l !== label.name)
          : [...latestLabels, label.name];
        patchSelectedDetailMetadata(active.id, { labels: nextLabels });
        queueUndoAction(hasLabel ? `移除标签 ${label.name}` : `添加标签 ${label.name}`, undoSnapshots);
        await reportAfterMessageRefresh(
          refreshAll(),
          hasLabel ? `已移除标签：${label.name}` : `已添加标签：${label.name}`,
          setStatus,
          () => isCurrent(epoch),
        );
      } finally {
        labelActionInFlightRef.current.delete(actionKey);
      }
    }


    return {
      moveSelected,
      moveSelectedToFolder,
      markSelectedAsSpam,
      markSelectedNotSpam,
      restoreSelectedFromTrash,
      unsnoozeSelected,
      toggleLabel,
    };
  }, [
    selected,
    messages,
    folderId,
    refreshAll,
    loadMeta,
    loadMessages,
    setSelectedId,
    setStatus,
    snapshotMessages,
    queueUndoAction,
    clearSelectedDetailIf,
    patchSelectedDetailMetadata,
    activeActionEpochRef,
    inThreadView,
  ]);
}
