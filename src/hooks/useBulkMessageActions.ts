import type { snapshotMessageSummaries } from '../app/messageActionState';
import React from 'react';
import type {
  Folder,
  Label,
  MessageSummary,
  ThreadSummary,
  UndoMessageSnapshot,
} from '../app/types';
import {
  messageCollectionActionLabel,
  messagesForCollectionAction,
  type BulkMessageAction,
} from '../app/messageActionState';
import { invoke } from '../tauriBridge';
import {
  crossAccountBlockReason,
  runMessageBatch,
  threadMovableMessages,
  uniqueMessages,
} from './messageActionUtils';
import { movableFoldersForBulk } from '../app/appConfig';
import { IPC } from '../ipc/commands';

type BulkMessageActionOptions = {
  folders: Folder[];
  selectedMessages: MessageSummary[];
  refreshAll: () => Promise<void>;
  setActiveThread: React.Dispatch<React.SetStateAction<ThreadSummary | null>>;
  setSelectedMessageIds: React.Dispatch<React.SetStateAction<number[]>>;
  setStatus: React.Dispatch<React.SetStateAction<string>>;
  onRequestPermanentDelete: (messages: MessageSummary[]) => void;
  snapshotMessages: typeof snapshotMessageSummaries;
  queueUndoAction: (
    title: string,
    snapshots: UndoMessageSnapshot[],
    detail?: string,
  ) => void;
  onReadStateChange?: (messageIds: number[], isRead: boolean) => void;
  actionEpochRef?: React.MutableRefObject<number>;
};

export default function useBulkMessageActions({
  folders,
  selectedMessages,
  refreshAll,
  setActiveThread,
  setSelectedMessageIds,
  setStatus,
  onRequestPermanentDelete,
  snapshotMessages,
  queueUndoAction,
  onReadStateChange,
  actionEpochRef,
}: BulkMessageActionOptions) {
  const actionEpochRefInternal = React.useRef(0);
  const activeActionEpochRef = actionEpochRef ?? actionEpochRefInternal;
  return React.useMemo(() => {
    const beginAction = () => {
      activeActionEpochRef.current += 1;
      return activeActionEpochRef.current;
    };
    const isCurrent = (epoch: number) => epoch === activeActionEpochRef.current;
    const batchOptions = {
      refreshAll, setStatus, queueUndoAction,
      onApplied: (ids: number[], complete: boolean) => {
        const applied = new Set(complete ? selectedMessages.map((message) => message.id) : ids);
        setSelectedMessageIds((current) => current.filter((id) => !applied.has(id)));
      },
    };

    async function runMessageCollectionAction(
      items: MessageSummary[],
      action: BulkMessageAction,
      context: 'bulk' | 'thread',
      threadTitle = '',
    ) {
      const sourceMessages = uniqueMessages(items);
      const targetMessages = messagesForCollectionAction(items, action, context);
      if (targetMessages.length === 0) {
        if (sourceMessages.length === 0) {
          setStatus(context === 'thread' ? '会话中没有可操作的邮件' : '请先选择邮件');
        } else {
          const actionLabel = messageCollectionActionLabel(action);
          setStatus(context === 'thread' ? `会话中没有可${actionLabel}的邮件` : `所选邮件无法${actionLabel}`);
        }
        return;
      }
      if (action === 'permanent-delete') {
        onRequestPermanentDelete(targetMessages);
        return;
      }
      const field = action === 'read' || action === 'unread' ? 'read'
        : action === 'star' || action === 'unstar' ? 'star' : 'folder';
      const actionLabel = messageCollectionActionLabel(action);
      const count = targetMessages.length;
      const epoch = beginAction();
      await runMessageBatch({
        ...batchOptions,
        isCurrent: () => isCurrent(epoch),
        title: `${context === 'thread' ? '会话' : '批量'}${actionLabel}`,
        success: context === 'thread'
          ? `已对会话${actionLabel} ${count} 封邮件：${threadTitle || '(无主题)'}`
          : `已批量${actionLabel} ${count} 封邮件`,
        snapshots: snapshotMessages(targetMessages, field),
        apply: (messageId) => {
          switch (action) {
            case 'read':
            case 'unread': return invoke(IPC.SetMessageRead, { messageId, isRead: action === 'read' });
            case 'star':
            case 'unstar': return invoke(IPC.SetMessageStarred, { messageId, isStarred: action === 'star' });
            case 'restore':
            case 'not-spam': return invoke(IPC.RestoreMessageToInbox, { messageId });
            case 'unsnooze': return invoke(IPC.UnsnoozeMessage, { messageId });
            default: return invoke(IPC.MoveMessageToRole, { messageId, role: action });
          }
        },
        onApplied: (ids, complete) => {
          batchOptions.onApplied(ids, complete);
          if (field === 'read') onReadStateChange?.(ids, action === 'read');
        },
      });
    }

    async function runBulkAction(action: BulkMessageAction) {
      await runMessageCollectionAction(selectedMessages, action, 'bulk');
    }

    async function runThreadAction(
      thread: ThreadSummary,
      items: MessageSummary[],
      action: BulkMessageAction,
    ) {
      await runMessageCollectionAction(
        items,
        action,
        'thread',
        thread.subject,
      );
    }

    async function moveMessageCollectionToFolder(
      items: MessageSummary[],
      folder: Folder,
      context: 'bulk' | 'thread',
      threadTitle = '',
    ) {
      const targetMessages = uniqueMessages(items)
        .filter((message) => message.folder_role !== folder.role);
      if (targetMessages.length === 0) {
        setStatus(uniqueMessages(items).length === 0
          ? '请先选择邮件'
          : context === 'thread'
            ? `会话邮件已在 ${folder.name}`
            : `所选邮件已在 ${folder.name}`);
        return;
      }
      const canMove = movableFoldersForBulk(folders, targetMessages)
        .some((candidate) => candidate.id === folder.id);
      if (!canMove) {
        setStatus(crossAccountBlockReason(targetMessages) ?? '此文件夹不能接收这些邮件');
        return;
      }
      const count = targetMessages.length;
      const epoch = beginAction();
      await runMessageBatch({
        ...batchOptions,
        isCurrent: () => isCurrent(epoch),
        snapshots: snapshotMessages(targetMessages),
        apply: (messageId) => invoke(IPC.MoveMessageToRole, { messageId, role: folder.role }),
        title: `${context === 'thread' ? '会话' : '批量'}移动到 ${folder.name}`,
        success: context === 'thread'
          ? `已移动会话到 ${folder.name}：${count} 封邮件 · ${threadTitle || '(无主题)'}`
          : `已批量移动到 ${folder.name}：${count} 封邮件`,
      });
    }

    async function moveSelectedMessagesToFolder(folder: Folder) {
      await moveMessageCollectionToFolder(selectedMessages, folder, 'bulk');
    }

    async function moveThreadToFolder(
      thread: ThreadSummary,
      items: MessageSummary[],
      folder: Folder,
    ) {
      await moveMessageCollectionToFolder(
        threadMovableMessages(items),
        folder,
        'thread',
        thread.subject,
      );
    }

    async function toggleMessageCollectionLabel(
      items: MessageSummary[],
      label: Label,
      context: 'bulk' | 'thread',
      threadTitle = '',
    ) {
      const targetMessages = uniqueMessages(items);
      if (targetMessages.length === 0) {
        setStatus(context === 'thread' ? '会话中没有可标记的邮件' : '请先选择邮件');
        return;
      }
      const shouldRemove = targetMessages.every(
        (message) => message.labels.includes(label.name),
      );
      const changed = targetMessages.filter((message) => message.labels.includes(label.name) === shouldRemove);
      const actionLabel = `${shouldRemove ? '移除' : '添加'}标签 ${label.name}`;
      const epoch = beginAction();
      await runMessageBatch({
        ...batchOptions,
        isCurrent: () => isCurrent(epoch),
        snapshots: snapshotMessages(changed, label),
        apply: (messageId) => invoke(shouldRemove ? 'remove_label_from_message' : 'apply_label_to_message', {
          messageId, labelId: label.id,
        }),
        title: `${context === 'thread' ? '会话' : '批量'}${actionLabel}`,
        success: context === 'thread'
          ? `已为会话${actionLabel}：${changed.length} 封邮件 · ${threadTitle || '(无主题)'}`
          : `已批量${actionLabel}：${changed.length} 封邮件`,
      });
    }

    async function toggleBulkLabel(label: Label) {
      await toggleMessageCollectionLabel(selectedMessages, label, 'bulk');
    }

    async function toggleThreadLabel(
      thread: ThreadSummary,
      items: MessageSummary[],
      label: Label,
    ) {
      await toggleMessageCollectionLabel(items, label, 'thread', thread.subject);
    }

    async function toggleThreadMuted(thread: ThreadSummary, items: MessageSummary[]) {
      const targetMessages = uniqueMessages(items);
      if (targetMessages.length === 0) {
        setStatus('会话中没有可静音的邮件');
        return;
      }
      const muted = !thread.is_muted;
      const updatedScopes = await invoke<number>(IPC.SetThreadsMuted, {
        messageIds: targetMessages.map((message) => message.id),
        muted,
      });
      if (updatedScopes <= 0) {
        setStatus('会话缺少可持久化的会话标识');
        return;
      }
      await refreshAll();
      setActiveThread((current) => (
        current?.thread_key === thread.thread_key
          ? { ...current, is_muted: muted }
          : current
      ));
      setStatus(
        muted
          ? `已静音会话：${thread.subject || '(无主题)'}`
          : `已取消静音会话：${thread.subject || '(无主题)'}`,
      );
    }

    return {
      runBulkAction,
      runThreadAction,
      moveSelectedMessagesToFolder,
      moveThreadToFolder,
      toggleBulkLabel,
      toggleThreadLabel,
      toggleThreadMuted,
    };
  }, [
    folders,
    queueUndoAction,
    refreshAll,
    selectedMessages,
    setActiveThread,
    setSelectedMessageIds,
    setStatus,
    snapshotMessages,
    onReadStateChange,
    onRequestPermanentDelete,
    activeActionEpochRef,
  ]);
}
