import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { Folder, Label, MessageSummary, ThreadSummary } from '../app/types';
import type { BulkMessageAction } from '../app/messageActionState';
import { errorText } from '../app/errorText';

type Options = {
  activeThread: ThreadSummary | null;
  threadMessages: MessageSummary[];
  runThreadAction: (thread: ThreadSummary, messages: MessageSummary[], action: BulkMessageAction) => Promise<void>;
  moveThreadToFolder: (thread: ThreadSummary, messages: MessageSummary[], folder: Folder) => Promise<void>;
  toggleThreadLabel: (thread: ThreadSummary, messages: MessageSummary[], label: Label) => Promise<void>;
  toggleThreadMuted: (thread: ThreadSummary, messages: MessageSummary[]) => Promise<void>;
  moveSelected: (role: 'archive' | 'trash') => Promise<void>;
  moveSelectedToFolder: (folder: Folder) => Promise<void>;
  allowRemoteImagesForSelectedOnce: () => Promise<void>;
  setStatus: Dispatch<SetStateAction<string>>;
};

/** 阅读器与会话动作的统一错误反馈包装，保持回调引用稳定。 */
export default function useReaderActionHandlers({
  activeThread,
  threadMessages,
  runThreadAction,
  moveThreadToFolder,
  toggleThreadLabel,
  toggleThreadMuted,
  moveSelected,
  moveSelectedToFolder,
  allowRemoteImagesForSelectedOnce,
  setStatus,
}: Options) {
  const report = useCallback((promise: Promise<unknown>) => {
    promise.catch((error) => setStatus(errorText(error)));
  }, [setStatus]);
  const handleRunActiveThreadAction = useCallback((action: BulkMessageAction) => {
    if (activeThread) report(runThreadAction(activeThread, threadMessages, action));
  }, [activeThread, report, runThreadAction, threadMessages]);
  const handleMoveActiveThreadToFolder = useCallback((folder: Folder) => {
    if (activeThread) report(moveThreadToFolder(activeThread, threadMessages, folder));
  }, [activeThread, moveThreadToFolder, report, threadMessages]);
  const handleToggleActiveThreadLabel = useCallback((label: Label) => {
    if (activeThread) report(toggleThreadLabel(activeThread, threadMessages, label));
  }, [activeThread, report, threadMessages, toggleThreadLabel]);
  const handleToggleActiveThreadMute = useCallback(() => {
    if (activeThread) report(toggleThreadMuted(activeThread, threadMessages));
  }, [activeThread, report, threadMessages, toggleThreadMuted]);
  const handleMoveArchive = useCallback(() => report(moveSelected('archive')), [moveSelected, report]);
  const handleMoveTrash = useCallback(() => report(moveSelected('trash')), [moveSelected, report]);
  const handleAllowRemoteImagesOnce = useCallback(
    () => report(allowRemoteImagesForSelectedOnce()),
    [allowRemoteImagesForSelectedOnce, report],
  );
  const handleMoveToFolder = useCallback(
    (folder: Folder) => report(moveSelectedToFolder(folder)),
    [moveSelectedToFolder, report],
  );
  return {
    handleRunActiveThreadAction,
    handleMoveActiveThreadToFolder,
    handleToggleActiveThreadLabel,
    handleToggleActiveThreadMute,
    handleMoveArchive,
    handleMoveTrash,
    handleAllowRemoteImagesOnce,
    handleMoveToFolder,
  };
}
