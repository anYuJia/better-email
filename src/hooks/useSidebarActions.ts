import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react';
import type { FilterMode, Folder, SavedSearch, SearchScope } from '../app/types';
import { errorText } from '../app/errorText';

type SidebarActionsOptions = {
  queryDraft: string;
  filter: FilterMode;
  searchScope: SearchScope;
  setStatus: Dispatch<SetStateAction<string>>;
  setRenamingFolderId: Dispatch<SetStateAction<number | null>>;
  setShortcutsOpen: Dispatch<SetStateAction<boolean>>;
  setDefaultAccount: (accountId: number) => Promise<unknown>;
  showNarrowList: () => void;
  selectFolder: (nextFolderId: number) => void;
  saveCurrentSearch: (query: string, filter: FilterMode, scope: SearchScope) => void;
  runSavedSearch: (savedSearch: SavedSearch) => Promise<unknown>;
  createCustomFolder: () => Promise<unknown>;
  moveMessagesToFolderByIds: (folder: Folder, messageIds: number[]) => Promise<unknown>;
  renameCustomFolder: (folder: Folder) => Promise<unknown>;
  deleteCustomFolder: (folder: Folder) => void;
  markFolderRead: (folder: Folder) => Promise<unknown>;
  emptyCurrentTrash: () => void;
};

/**
 * 侧栏回调统一在这里保持引用稳定，避免写信/搜索逐键更新击穿 Sidebar 的 memo。
 */
export default function useSidebarActions({
  queryDraft,
  filter,
  searchScope,
  setStatus,
  setRenamingFolderId,
  setShortcutsOpen,
  setDefaultAccount,
  showNarrowList,
  selectFolder,
  saveCurrentSearch,
  runSavedSearch,
  createCustomFolder,
  moveMessagesToFolderByIds,
  renameCustomFolder,
  deleteCustomFolder,
  markFolderRead,
  emptyCurrentTrash,
}: SidebarActionsOptions) {
  const queryDraftRef = useRef(queryDraft);
  queryDraftRef.current = queryDraft;
  const handleSetDefaultAccount = useCallback((accountId: number) => {
    setDefaultAccount(accountId).catch((error) => setStatus(errorText(error)));
  }, [setDefaultAccount, setStatus]);
  const handleRunSavedSearch = useCallback((savedSearch: SavedSearch) => {
    runSavedSearch(savedSearch).catch((error) => setStatus(errorText(error)));
  }, [runSavedSearch, setStatus]);
  const handleSaveCurrentSearch = useCallback(() => {
    saveCurrentSearch(queryDraftRef.current, filter, searchScope);
  }, [filter, saveCurrentSearch, searchScope]);
  const handleCreateFolder = useCallback(() => {
    createCustomFolder().catch((error) => setStatus(errorText(error)));
  }, [createCustomFolder, setStatus]);
  const handleSelectFolder = useCallback((nextFolderId: number) => {
    showNarrowList();
    selectFolder(nextFolderId);
  }, [selectFolder, showNarrowList]);
  const handleDropMessages = useCallback((folder: Folder, messageIds: number[]) => {
    moveMessagesToFolderByIds(folder, messageIds).catch((error) => setStatus(errorText(error)));
  }, [moveMessagesToFolderByIds, setStatus]);
  const handleFavoriteChange = useCallback((folder: Folder, isFavorite: boolean) => {
    setStatus(isFavorite ? `已固定到常用邮箱：${folder.name}` : `已从常用邮箱移除：${folder.name}`);
  }, [setStatus]);
  const handleRenameFolder = useCallback((folder: Folder) => {
    try {
      renameCustomFolder(folder).catch((error) => setStatus(errorText(error)));
    } catch (error) {
      setStatus(errorText(error));
    }
  }, [renameCustomFolder, setStatus]);
  const handleCancelRename = useCallback(() => setRenamingFolderId(null), [setRenamingFolderId]);
  const handleDeleteFolder = useCallback((folder: Folder) => {
    deleteCustomFolder(folder);
  }, [deleteCustomFolder]);
  const handleMarkRead = useCallback((folder: Folder) => {
    markFolderRead(folder).catch((error) => setStatus(errorText(error)));
  }, [markFolderRead, setStatus]);
  const handleEmptyTrash = useCallback(() => {
    emptyCurrentTrash();
  }, [emptyCurrentTrash]);
  const handleOpenShortcuts = useCallback(() => setShortcutsOpen(true), [setShortcutsOpen]);

  return {
    handleSetDefaultAccount,
    handleRunSavedSearch,
    handleSaveCurrentSearch,
    handleCreateFolder,
    handleSelectFolder,
    handleDropMessages,
    handleFavoriteChange,
    handleRenameFolder,
    handleCancelRename,
    handleDeleteFolder,
    handleMarkRead,
    handleEmptyTrash,
    handleOpenShortcuts,
  };
}
