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
  type ChangedMessageField,
} from '../app/messageActionState';
import { invoke } from '../tauriBridge';
import {
  crossAccountBlockReason,
  moveMessagesToRole,
  setMessagesRead,
  setMessagesStarred,
  threadMovableMessages,
  toggleMessagesLabel,
  uniqueMessages,
} from './messageActionUtils';
import { movableFoldersForBulk } from '../app/appConfig';
import { IPC } from '../ipc/commands';

type BulkMessageActionOptions = {
  viewKey?: string;
  navigationGeneration?: React.RefObject<number>;
  folders: Folder[];
  selectedMessages: MessageSummary[];
  refreshAll: () => Promise<void>;
  setActiveThread: React.Dispatch<React.SetStateAction<ThreadSummary | null>>;
  setSelectedMessageIds: React.Dispatch<React.SetStateAction<number[]>>;
  setStatus: React.Dispatch<React.SetStateAction<string>>;
  onRequestPermanentDelete: (messages: MessageSummary[]) => void;
  snapshotMessages: (messages: MessageSummary[], field?: ChangedMessageField) => UndoMessageSnapshot[];
  queueUndoAction: (
    title: string,
    snapshots: UndoMessageSnapshot[],
    detail?: string,
  ) => void;
  onReadStateChange?: (messageIds: number[], isRead: boolean) => void;
};

export default function useBulkMessageActions({
  viewKey = '',
  navigationGeneration,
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
}: BulkMessageActionOptions) {
  const mutationInProgress = React.useRef(false);
  const [bulkProgress, setBulkProgress] = React.useState<string | null>(null);
  const [bulkIssue, setBulkIssue] = React.useState<{
    viewKey: string; message: string; retry?: () => Promise<void>; refreshFailed: boolean;
  } | null>(null);
  return React.useMemo(() => {
    async function applyCollectionMutation(operation: {
      context: 'bulk' | 'thread';
      source: MessageSummary[];
      targets: MessageSummary[];
      mutate: (message: MessageSummary) => Promise<unknown>;
      undoTitle: string;
      completionText: (count: number) => string;
      onApplied?: (ids: number[]) => void;
      isStillApplicable: (message: MessageSummary) => boolean;
      reloadTargets?: boolean;
      undoField: ChangedMessageField;
    }) {
      if (mutationInProgress.current) return;
      const { context, source, targets, mutate, undoTitle, completionText, onApplied, isStillApplicable, reloadTargets, undoField } = operation;
      mutationInProgress.current = true;
      const initialGeneration = navigationGeneration?.current;
      const isOriginalView = () => navigationGeneration?.current === initialGeneration;
      const progress = `正在${undoTitle.replace(/^(批量|会话)/, '')} ${targets.length} 封邮件…`;
      setBulkProgress(progress);
      if (context === 'bulk') setBulkIssue(null);
      try {
        const undoSnapshots: UndoMessageSnapshot[] = [];
        const appliedIds = new Set<number>();
        const failed: MessageSummary[] = [];
        let skippedCount = 0;
        let firstError = '';
        setStatus(progress);
        for (const message of targets) {
          try {
            // A failed row can change while the user decides whether to retry.
            // Read its current local state so undo never snapshots stale flags.
            const current = reloadTargets
              ? await invoke<MessageSummary | undefined>(IPC.GetMessageDetail, { messageId: message.id })
              : message;
            if (current?.id !== message.id || current.account_id !== message.account_id) {
              throw new Error('无法读取待处理邮件的最新状态');
            }
            if (reloadTargets && !isStillApplicable(current)) {
              skippedCount += 1;
              continue;
            }
            const snapshots = snapshotMessages([current], undoField);
            await mutate(current);
            appliedIds.add(message.id);
            undoSnapshots.push(...snapshots);
          } catch (error) {
            failed.push(message);
            firstError ||= (error instanceof Error ? error.message : String(error)).replace(/^Error:\s*/i, '').trim();
          }
        }
        const appliedCount = appliedIds.size;
        const failedCount = failed.length;
        if (appliedCount > 0 || skippedCount > 0) {
          if (appliedCount > 0) onApplied?.([...appliedIds]);
          const failedIds = new Set(failed.map((message) => message.id));
          const cleared = new Set(source.filter((message) => !failedIds.has(message.id)).map((message) => message.id));
          if (isOriginalView()) setSelectedMessageIds((current) => current.filter((id) => !cleared.has(id)));
        }
        let summary = failedCount
          ? `${undoTitle}：已完成 ${appliedCount} 封，${failedCount} 封失败。${firstError}`
          : appliedCount > 0 ? completionText(appliedCount) : '邮件状态已变化，无需重复操作。';
        if (skippedCount > 0 && (appliedCount > 0 || failedCount > 0)) summary += ` 跳过 ${skippedCount} 封状态已变化的邮件。`;
        let refreshFailed = false;
        try {
          // A delayed result must not reopen the folder where it started.
          if (isOriginalView()) await refreshAll();
        } catch {
          refreshFailed = true;
          summary += ' 邮件列表刷新失败，请刷新邮箱后核对。';
        }
        if (appliedCount > 0) {
          queueUndoAction(undoTitle, undoSnapshots, `${appliedCount} 封邮件`);
        }
        if (context === 'bulk' && (failedCount > 0 || refreshFailed)) setBulkIssue({
          viewKey, message: summary, refreshFailed,
          retry: failed.length > 0 ? () => applyCollectionMutation({
            ...operation, source: failed, targets: failed, reloadTargets: true,
          }).catch((error: unknown) => setStatus(String(error))) : undefined,
        });
        setStatus(summary);
      } finally {
        mutationInProgress.current = false;
        setBulkProgress(null);
      }
    }

    async function refreshBulkResult() {
      if (mutationInProgress.current || bulkIssue?.viewKey !== viewKey || !bulkIssue.refreshFailed) return;
      mutationInProgress.current = true;
      setBulkProgress('正在刷新邮件列表…');
      try {
        await refreshAll();
        setBulkIssue((current) => current !== bulkIssue ? current
          : current.retry ? { ...current, refreshFailed: false,
            message: current.message.replace(' 邮件列表刷新失败，请刷新邮箱后核对。', '') } : null);
      } catch {
        setStatus('邮件列表仍无法刷新，请稍后重试。');
      } finally {
        mutationInProgress.current = false;
        setBulkProgress(null);
      }
    }

    async function runMessageCollectionAction(
      items: MessageSummary[],
      action: BulkMessageAction,
      context: 'bulk' | 'thread',
      threadTitle = '',
    ) {
      if (mutationInProgress.current) return;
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
      const actionLabel = messageCollectionActionLabel(action);
      const changesReadState = action === 'read' || action === 'unread';
      await applyCollectionMutation({
        context,
        source: sourceMessages,
        targets: targetMessages,
        mutate: (message) => {
          if (action === 'read' || action === 'unread') return setMessagesRead([message], action === 'read');
          if (action === 'star' || action === 'unstar') return setMessagesStarred([message], action === 'star');
          if (action === 'restore' || action === 'not-spam') return invoke(IPC.RestoreMessageToInbox, { messageId: message.id });
          if (action === 'unsnooze') return invoke(IPC.UnsnoozeMessage, { messageId: message.id });
          return moveMessagesToRole([message], action === 'spam' ? 'spam' : action);
        },
        isStillApplicable: (message) => messagesForCollectionAction([message], action, context).length > 0,
        undoField: action === 'read' || action === 'unread' ? 'read' : action === 'star' || action === 'unstar' ? 'star' : 'folder',
        undoTitle: `${context === 'thread' ? '会话' : '批量'}${actionLabel}`,
        completionText: (count) => context === 'thread'
          ? `已对会话${actionLabel} ${count} 封邮件：${threadTitle || '(无主题)'}`
          : `已批量${actionLabel} ${count} 封邮件`,
        onApplied: changesReadState ? (ids) => onReadStateChange?.(ids, action === 'read') : undefined,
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
      const sourceMessages = uniqueMessages(items);
      const targetMessages = sourceMessages.filter((message) => message.folder_role !== folder.role);
      if (targetMessages.length === 0) {
        setStatus(sourceMessages.length === 0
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
      await applyCollectionMutation({
        context,
        source: sourceMessages,
        targets: targetMessages,
        mutate: (message) => moveMessagesToRole([message], folder.role),
        isStillApplicable: (message) => message.folder_role !== folder.role
          && movableFoldersForBulk(folders, [message]).some((candidate) => candidate.id === folder.id),
        undoField: 'folder',
        undoTitle: `${context === 'thread' ? '会话' : '批量'}移动到 ${folder.name}`,
        completionText: (count) => context === 'thread'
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
      const sourceMessages = uniqueMessages(items);
      if (sourceMessages.length === 0) {
        setStatus(context === 'thread' ? '会话中没有可标记的邮件' : '请先选择邮件');
        return;
      }
      const shouldRemove = sourceMessages.every(
        (message) => message.labels.includes(label.name),
      );
      const targetMessages = sourceMessages.filter((message) => shouldRemove === message.labels.includes(label.name));
      const actionLabel = shouldRemove ? '移除' : '添加';
      await applyCollectionMutation({
        context,
        source: sourceMessages,
        targets: targetMessages,
        mutate: (message) => toggleMessagesLabel([message], label, shouldRemove),
        isStillApplicable: (message) => shouldRemove === message.labels.includes(label.name),
        undoField: { id: label.id, name: label.name },
        undoTitle: `${context === 'thread' ? '会话' : '批量'}${actionLabel}标签 ${label.name}`,
        completionText: (count) => context === 'thread'
          ? `已为会话${actionLabel}标签 ${label.name}：${count} 封邮件 · ${threadTitle || '(无主题)'}`
          : `已批量${actionLabel}标签 ${label.name}：${count} 封邮件`,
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
      bulkActionProgress: bulkProgress,
      bulkActionIssue: bulkIssue?.viewKey === viewKey ? bulkIssue.message : null,
      retryBulkAction: bulkIssue?.viewKey === viewKey ? bulkIssue.retry : undefined,
      refreshBulkResult: bulkIssue?.viewKey === viewKey && bulkIssue.refreshFailed ? refreshBulkResult : undefined,
      dismissBulkActionIssue: () => setBulkIssue(null),
      runBulkAction,
      runThreadAction,
      moveSelectedMessagesToFolder,
      moveThreadToFolder,
      toggleBulkLabel,
      toggleThreadLabel,
      toggleThreadMuted,
    };
  }, [
    bulkIssue,
    bulkProgress,
    navigationGeneration,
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
    viewKey,
  ]);
}
