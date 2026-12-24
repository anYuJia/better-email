import type { snapshotMessageSummaries } from '../app/messageActionState';
import React from 'react';
import type {
  AccountScope,
  Folder,
  FolderRole,
  Message,
  MessageSummary,
  UndoAction,
  UndoMessageSnapshot,
  UndoMessageStep,
} from '../app/types';
import type { MutableRefObject } from 'react';
import { movableFoldersForBulk } from '../app/appConfig';
import type { LoadMetaResult } from './useAppMetaLoader';
import { invoke } from '../tauriBridge';
import { crossAccountBlockReason, runMessageBatch } from './messageActionUtils';
import { IPC } from '../ipc/commands';

type MessageUndoActionOptions = {
  folders: Folder[];
  messages: MessageSummary[];
  onReadStateChange: (messageIds: number[], isRead: boolean) => void;
  accountScope: AccountScope;
  folderId: number | null;
  mailboxRefreshRef: MutableRefObject<number>;
  refreshAll: () => Promise<void>;
  loadMeta: (folderId: number | null) => Promise<LoadMetaResult>;
  loadMessages: (folderId: number | null, refreshId?: number) => Promise<MessageSummary[]>;
  setSelectedMessageIds: React.Dispatch<React.SetStateAction<number[]>>;
  setSelectedId: React.Dispatch<React.SetStateAction<number | null>>;
  setStatus: React.Dispatch<React.SetStateAction<string>>;
  snapshotMessages: typeof snapshotMessageSummaries;
  queueUndoAction: (
    title: string,
    snapshots: UndoMessageSnapshot[],
    detail?: string,
  ) => void;
  consumeUndoAction: () => UndoAction | null;
  retryUndoAction: (action: UndoAction, remaining: UndoMessageSnapshot[]) => boolean;
  visibleFolderIdForRole: (
    role: FolderRole,
    accountId?: number | null,
  ) => number | null;
  actionEpochRef?: MutableRefObject<number>;
};

async function restoreMessageStep(messageId: number, step: UndoMessageStep) {
  switch (step.kind) {
    case 'read': return invoke(IPC.SetMessageRead, { messageId, isRead: step.value });
    case 'star': return invoke(IPC.SetMessageStarred, { messageId, isStarred: step.value });
    case 'folder': return invoke(IPC.MoveMessageToRole, { messageId, role: step.role });
    case 'snooze': return invoke(IPC.SnoozeMessage, { messageId, snoozedUntil: step.until });
    case 'unsnooze': return invoke(IPC.UnsnoozeMessage, { messageId });
    case 'label': return invoke(step.present ? 'apply_label_to_message' : 'remove_label_from_message', {
      messageId, labelId: step.id,
    });
  }
}

export default function useMessageUndoActions({
  folders,
  messages,
  onReadStateChange,
  accountScope,
  folderId,
  mailboxRefreshRef,
  refreshAll,
  loadMeta,
  loadMessages,
  setSelectedMessageIds,
  setSelectedId,
  setStatus,
  snapshotMessages,
  queueUndoAction,
  consumeUndoAction,
  retryUndoAction,
  visibleFolderIdForRole,
  actionEpochRef,
}: MessageUndoActionOptions) {
  const activeAccountScopeRef = React.useRef(accountScope);
  const activeFolderIdRef = React.useRef(folderId);
  const actionEpochRefInternal = React.useRef(0);
  const activeActionEpochRef = actionEpochRef ?? actionEpochRefInternal;
  activeAccountScopeRef.current = accountScope;
  activeFolderIdRef.current = folderId;
  return React.useMemo(() => {
    async function restoreUndoAction() {
      const action = consumeUndoAction();
      if (!action) return;
      activeActionEpochRef.current += 1;
      const epoch = activeActionEpochRef.current;
      const isCurrent = () => epoch === activeActionEpochRef.current;
      for (const [index, snapshot] of action.snapshots.entries()) {
        for (const [stepIndex, step] of snapshot.steps.entries()) {
          try {
            await restoreMessageStep(snapshot.id, step);
          } catch (error) {
            const remaining = [
              { ...snapshot, steps: snapshot.steps.slice(stepIndex) },
              ...action.snapshots.slice(index + 1),
            ];
            const canRetry = isCurrent() && retryUndoAction(action, remaining);
            let status = `撤销「${action.title}」未完成${canRetry ? '，可再次点击撤销' : ''}：${String(error)}`;
            if (index > 0 || stepIndex > 0) {
              try { await refreshAll(); } catch (refreshError) {
                status += `，列表刷新失败：${String(refreshError)}`;
              }
            }
            if (isCurrent()) setStatus(status);
            return;
          }
          if (step.kind === 'read') onReadStateChange([snapshot.id], step.value);
        }
      }
      const first = action.snapshots[0];
      const restoresFolder = first?.steps.some((step) =>
        step.kind === 'folder' || step.kind === 'snooze' || step.kind === 'unsnooze');
      const origin = action.context;
      const originStillCurrent = () => !origin || (
        origin.accountScope === activeAccountScopeRef.current
        && origin.folderId === activeFolderIdRef.current
        && origin.refreshId === mailboxRefreshRef.current
      );
      try {
        if (first && restoresFolder) {
          if (!isCurrent() || !originStillCurrent()) {
            // 用户已切换账号/目录：只在后台恢复数据并刷新当前视图，不抢走导航或选择。
            if (isCurrent()) {
              try { await refreshAll(); } catch { /* 状态提示仍以撤销完成为主 */ }
              if (isCurrent()) setStatus(`已撤销：${action.title}`);
            }
            return;
          }
          const restoredFolderId = origin?.folderId
            ?? visibleFolderIdForRole(first.folder_role, first.account_id)
            ?? folderId;
          setSelectedMessageIds([]);
          await loadMeta(restoredFolderId);
          if (!isCurrent() || !originStillCurrent()) return;
          await loadMessages(restoredFolderId, origin?.refreshId);
          if (!isCurrent() || !originStillCurrent()) return;
          setSelectedId(first.id);
        } else {
          if (!isCurrent()) return;
          await refreshAll();
          if (!isCurrent()) return;
        }
        setStatus(`已撤销：${action.title}`);
      } catch (error) {
        if (isCurrent()) setStatus(`已撤销「${action.title}」，列表刷新失败：${String(error)}`);
      }
    }

    async function moveMessagesToFolderByIds(folder: Folder, messageIds: number[]) {
      const uniqueMessageIds = [...new Set(messageIds)];
      const messageById = new Map(messages.map((message) => [message.id, message]));
      const draggedMessages = uniqueMessageIds
        .map((messageId) => messageById.get(messageId))
        .filter((message): message is Message => Boolean(message));

      if (draggedMessages.length === 0) {
        setStatus('没有找到可移动的邮件');
        return;
      }

      const canMoveToFolder = movableFoldersForBulk(folders, draggedMessages)
        .some((candidate) => candidate.id === folder.id);
      if (!canMoveToFolder) {
        setStatus(crossAccountBlockReason(draggedMessages) ?? '此文件夹不能接收拖拽邮件');
        return;
      }

      const messagesToMove = draggedMessages.filter((message) => message.folder_role !== folder.role);
      if (messagesToMove.length === 0) {
        setStatus(`邮件已在 ${folder.name}`);
        return;
      }

      await runMessageBatch({
        snapshots: snapshotMessages(messagesToMove),
        title: `移动到 ${folder.name}`,
        success: `已拖动到 ${folder.name}：${messagesToMove.length} 封邮件`,
        apply: (messageId) => invoke(IPC.MoveMessageToRole, { messageId, role: folder.role }),
        onApplied: (ids) => {
          const moved = new Set(ids);
          setSelectedMessageIds((current) => current.filter((id) => !moved.has(id)));
          setSelectedId((current) => current !== null && moved.has(current) ? null : current);
        },
        queueUndoAction, refreshAll, setStatus,
      });
    }

    return {
      restoreUndoAction,
      moveMessagesToFolderByIds,
    };
  }, [
    folders,
    onReadStateChange,
    messages,
    accountScope,
    folderId,
    mailboxRefreshRef,
    refreshAll,
    loadMeta,
    loadMessages,
    setSelectedMessageIds,
    setSelectedId,
    setStatus,
    snapshotMessages,
    queueUndoAction,
    consumeUndoAction,
    retryUndoAction,
    visibleFolderIdForRole,
    activeActionEpochRef,
  ]);
}
