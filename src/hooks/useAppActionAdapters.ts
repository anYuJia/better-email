import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { Folder, Label, MessageSummary, ThreadSummary } from '../app/types';
import type { BulkMessageAction, MessageContextAction } from '../components/MessageListPane';
import { invoke } from '../tauriBridge';
import { IPC } from '../ipc/commands';
import { errorText } from '../app/errorText';

export type UseAppActionAdaptersOptions = {
  moveSelectedMessagesToFolder: (folder: Folder) => Promise<unknown>;
  runBulkAction: (action: BulkMessageAction) => Promise<unknown>;
  toggleBulkLabel: (label: Label) => Promise<unknown>;
  runMessageAction: (message: MessageSummary, action: MessageContextAction) => Promise<unknown>;
  moveMessageToFolder: (message: MessageSummary, folder: Folder) => Promise<unknown>;
  toggleMessageLabel: (message: MessageSummary, label: Label) => Promise<unknown>;
  runThreadAction: (thread: ThreadSummary, items: MessageSummary[], action: BulkMessageAction) => Promise<unknown>;
  moveThreadToFolder: (thread: ThreadSummary, items: MessageSummary[], folder: Folder) => Promise<unknown>;
  toggleThreadLabel: (thread: ThreadSummary, items: MessageSummary[], label: Label) => Promise<unknown>;
  toggleThreadMuted: (thread: ThreadSummary, items: MessageSummary[]) => Promise<unknown>;
  loadMoreMessages: () => Promise<MessageSummary[]>;
  retryMailbox: () => Promise<unknown>;
  retryDeleteRefresh: () => unknown;
  setStatus: Dispatch<SetStateAction<string>>;
};

/**
 * 把各控制器返回的异步动作包成「失败写入状态栏」的界面回调，并处理
 * 外链打开与列表/删除后的重试入口。从 App.tsx 原样迁出。
 */
export default function useAppActionAdapters({
  moveSelectedMessagesToFolder,
  runBulkAction,
  toggleBulkLabel,
  runMessageAction,
  moveMessageToFolder,
  toggleMessageLabel,
  runThreadAction,
  moveThreadToFolder,
  toggleThreadLabel,
  toggleThreadMuted,
  loadMoreMessages,
  retryMailbox,
  retryDeleteRefresh,
  setStatus,
}: UseAppActionAdaptersOptions) {
  const handleMoveBulkToFolder = useCallback((folder: Folder) => {
    moveSelectedMessagesToFolder(folder).catch((error) => setStatus(errorText(error)));
  }, [moveSelectedMessagesToFolder, setStatus]);

  const handleRunBulkAction = useCallback((action: BulkMessageAction) => {
    runBulkAction(action).catch((error) => setStatus(errorText(error)));
  }, [runBulkAction, setStatus]);

  const handleToggleBulkLabel = useCallback((label: Label) => {
    toggleBulkLabel(label).catch((error) => setStatus(errorText(error)));
  }, [toggleBulkLabel, setStatus]);

  const handleRunMessageAction = useCallback((message: MessageSummary, action: MessageContextAction) => {
    runMessageAction(message, action).catch((error) => setStatus(errorText(error)));
  }, [runMessageAction, setStatus]);

  const handleMoveMessageToFolder = useCallback((message: MessageSummary, folder: Folder) => {
    moveMessageToFolder(message, folder).catch((error) => setStatus(errorText(error)));
  }, [moveMessageToFolder, setStatus]);

  const handleToggleMessageLabel = useCallback((message: MessageSummary, label: Label) => {
    toggleMessageLabel(message, label).catch((error) => setStatus(errorText(error)));
  }, [toggleMessageLabel, setStatus]);

  const handleRunThreadAction = useCallback((thread: ThreadSummary, items: MessageSummary[], action: BulkMessageAction) => {
    runThreadAction(thread, items, action).catch((error) => setStatus(errorText(error)));
  }, [runThreadAction, setStatus]);

  const handleMoveThreadToFolder = useCallback((thread: ThreadSummary, items: MessageSummary[], folder: Folder) => {
    moveThreadToFolder(thread, items, folder).catch((error) => setStatus(errorText(error)));
  }, [moveThreadToFolder, setStatus]);

  const handleToggleThreadLabel = useCallback((thread: ThreadSummary, items: MessageSummary[], label: Label) => {
    toggleThreadLabel(thread, items, label).catch((error) => setStatus(errorText(error)));
  }, [toggleThreadLabel, setStatus]);

  const handleToggleThreadMute = useCallback((thread: ThreadSummary, items: MessageSummary[]) => {
    toggleThreadMuted(thread, items).catch((error) => setStatus(errorText(error)));
  }, [toggleThreadMuted, setStatus]);

  const handleLoadMore = useCallback(() => {
    return loadMoreMessages().catch((error) => {
      setStatus(errorText(error));
      return [];
    });
  }, [loadMoreMessages, setStatus]);

  const handleOpenHttpsLink = useCallback((href: string) => {
    invoke(IPC.OpenUrl, { url: href }).catch((error) => setStatus(errorText(error)));
  }, [setStatus]);

  const handleRetryMailboxAction = useCallback(() => {
    void retryMailbox().catch(() => undefined);
  }, [retryMailbox]);

  const handleRetryDeleteRefreshAction = useCallback(() => {
    void retryDeleteRefresh();
  }, [retryDeleteRefresh]);

  return {
    handleMoveBulkToFolder,
    handleRunBulkAction,
    handleToggleBulkLabel,
    handleRunMessageAction,
    handleMoveMessageToFolder,
    handleToggleMessageLabel,
    handleRunThreadAction,
    handleMoveThreadToFolder,
    handleToggleThreadLabel,
    handleToggleThreadMute,
    handleLoadMore,
    handleOpenHttpsLink,
    handleRetryMailboxAction,
    handleRetryDeleteRefreshAction,
  };
}
