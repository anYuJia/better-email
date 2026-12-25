import { Input } from './ui/input';
import { Button } from './ui/button';
import React from 'react';
import { smtpUploadPercent } from '../app/smtpUploadProgress';
import {
  PenLine,
  Keyboard,
  MoreHorizontal,
  Settings,
  X,
} from './icons';
import type {
  Account,
  AccountScope,
  BackgroundTask,
  Folder,
  SavedSearch,
} from '../app/types';
import AccountSwitcher from './AccountSwitcher';
import SidebarFolderNavigation from './SidebarFolderNavigation';
import { useDetailsMenu } from '../hooks/useDetailsMenu';

export type SidebarProps = {
  accountScope: AccountScope;
  accounts: Account[];
  folders: Folder[];
  folderId: number | null;
  renamingFolderId: number | null;
  renamingFolderName: string;
  backgroundTasks: BackgroundTask[];
  savedSearchName: string;
  savedSearches: SavedSearch[];
  customFolderName: string;
  onAccountScopeChange: (value: string) => void;
  onSetDefaultAccount: (accountId: number) => void;
  onCompose: () => void;
  onComposeIntent?: () => void;
  onSavedSearchNameChange: (value: string) => void;
  onSaveCurrentSearch: () => void;
  onRunSavedSearch: (savedSearch: SavedSearch) => void;
  onDeleteSavedSearch: (savedSearch: SavedSearch) => void;
  onCustomFolderNameChange: (value: string) => void;
  onCreateCustomFolder: () => void;
  onSelectFolder: (folderId: number) => void;
  onDropMessagesToFolder: (folder: Folder, messageIds: number[]) => void;
  onFolderFavoriteChange: (folder: Folder, isFavorite: boolean) => void;
  onRenamingFolderNameChange: (value: string) => void;
  onRenameFolder: (folder: Folder) => void;
  onCancelRename: () => void;
  onStartRename: (folder: Folder) => void;
  onDeleteFolder: (folder: Folder) => void;
  onMarkFolderRead: (folder: Folder) => void;
  onEmptyTrash: () => void;
  onOpenSettings: () => void;
  onSettingsIntent?: () => void;
  onSettingsPressIntent?: () => void;
  onOpenShortcuts: () => void;
  onCloseNavigation?: () => void;
};

function syncTaskLabel(task: BackgroundTask): string {
  if (task.status === 'queued') return '正在等待同步';

  const message = task.message;
  const bodyFolder = message.match(/正在获取\s+(.+?)\s+正文/)?.[1];
  const folderName = bodyFolder
    ?? message.match(/正在同步文件夹\s+\d+\/\d+（(.+?)）/)?.[1];
  const messageProgress = message.match(/已处理\s+(\d+)\s*\/\s*(\d+)/);
  const folderProgress = message.match(/文件夹\s+(\d+)\s*\/\s*(\d+)/)
    ?? message.match(/正在同步第\s+(\d+)\s*\/\s*(\d+)\s*个账号/);
  const progress = messageProgress ?? folderProgress;
  const count = progress ? ` ${progress[1]}/${progress[2]}` : '';

  if (folderName) return `正在同步${syncFolderDisplayName(folderName)}${count}`;
  if (message.includes('正在发现文件夹')) return '正在准备同步';
  return `正在同步邮件${count}`;
}

function outboxTaskLabel(task: BackgroundTask): string {
  if (task.status === 'queued') return `${task.title}已入队`;
  if (task.message) return task.message;
  return `正在${task.title}`;
}

function visibleTaskLabel(task: BackgroundTask): string {
  if (task.kind === 'sync') return syncTaskLabel(task);
  if (task.kind === 'outbox-smtp') return outboxTaskLabel(task);
  return task.title;
}

function isVisibleTask(task: BackgroundTask): boolean {
  return ['sync', 'outbox-smtp'].includes(task.kind)
    && (task.status === 'running' || task.status === 'queued');
}

function syncFolderDisplayName(folderName: string): string {
  const normalized = folderName.trim().toLowerCase();
  if (normalized === 'inbox') return '收件箱';
  if (normalized.includes('sent')) return '已发送';
  if (normalized.includes('draft')) return '草稿箱';
  if (normalized.includes('archive') || normalized.includes('all mail')) return '归档';
  if (normalized.includes('trash') || normalized.includes('deleted')) return '废纸篓';
  if (normalized.includes('junk') || normalized.includes('spam')) return '垃圾邮件';
  return /[\u4e00-\u9fff]/.test(folderName) ? folderName.trim() : '邮件';
}

function Sidebar({
  accountScope,
  accounts,
  folders,
  folderId,
  renamingFolderId,
  renamingFolderName,
  backgroundTasks,
  savedSearchName,
  savedSearches,
  customFolderName,
  onAccountScopeChange,
  onSetDefaultAccount,
  onCompose,
  onComposeIntent,
  onSavedSearchNameChange,
  onSaveCurrentSearch,
  onRunSavedSearch,
  onDeleteSavedSearch,
  onCustomFolderNameChange,
  onCreateCustomFolder,
  onSelectFolder,
  onDropMessagesToFolder,
  onFolderFavoriteChange,
  onRenamingFolderNameChange,
  onRenameFolder,
  onCancelRename,
  onStartRename,
  onDeleteFolder,
  onMarkFolderRead,
  onEmptyTrash,
  onOpenSettings,
  onSettingsIntent,
  onSettingsPressIntent,
  onOpenShortcuts,
  onCloseNavigation,
}: SidebarProps) {
  const activeTasks = backgroundTasks.filter(isVisibleTask);
  const toolsMenuRef = React.useRef<HTMLDetailsElement>(null);
  useDetailsMenu(toolsMenuRef, {
    floating: true,
    initialFocus: () => toolsMenuRef.current?.querySelector('input') ?? null,
  });

  return (
    <aside
      className="sidebar"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !onCloseNavigation || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        if (renamingFolderId !== null && event.target instanceof Element
          && event.target.closest('.folder-rename')) {
          onCancelRename();
          return;
        }
        onCloseNavigation();
      }}
 >
      <div className="brand">
        <img
          className="brand-mark brand-glyph"
          src="/brand/v5/mark-dark.png"
          alt=""
          width={28}
          height={28}
          draggable={false}
 />
        <div>
          <strong>Better Email</strong>
        </div>
        {onCloseNavigation && (
          <Button variant="inherit" size="auto"
            type="button"
            className="narrow-navigation-button sidebar-narrow-close"
            data-narrow-sidebar-close
            aria-label="关闭邮箱导航"
            onClick={onCloseNavigation}
 >
            <X size={18}  aria-hidden="true" />
          </Button>
        )}
      </div>
      <AccountSwitcher
        variant="identity"
        accountScope={accountScope}
        accounts={accounts}
        onChange={onAccountScopeChange}
        onSetDefault={onSetDefaultAccount}
        onAddAccount={onOpenSettings}
        onManageAccounts={onOpenSettings}
 />
      <Button variant="inherit" size="auto" type="button" className="compose-button" onClick={onCompose} onPointerEnter={onComposeIntent} onFocus={onComposeIntent}>
        <PenLine size={18}  aria-hidden="true" /> <span>写邮件</span>
      </Button>
      <SidebarFolderNavigation
        folders={folders}
        folderId={folderId}
        renamingFolderId={renamingFolderId}
        renamingFolderName={renamingFolderName}
        onSelectFolder={onSelectFolder}
        onDropMessagesToFolder={onDropMessagesToFolder}
        onRenamingFolderNameChange={onRenamingFolderNameChange}
        onRenameFolder={onRenameFolder}
        onCancelRename={onCancelRename}
        onStartRename={onStartRename}
        onDeleteFolder={onDeleteFolder}
        onMarkFolderRead={onMarkFolderRead}
        onEmptyTrash={onEmptyTrash}
        onFavoriteChange={onFolderFavoriteChange}
 />


      <div className={`sidebar-footer${activeTasks.length > 0 ? ' has-sync-status' : ''}`}>
        {activeTasks.length > 0 && (
          <div className="sidebar-task-stack" role="status" aria-live="polite">
            {activeTasks.map((task) => {
              const uploadPercent = smtpUploadPercent(task.message);
              const separator = task.message.lastIndexOf('· 邮件上传');
              const label = uploadPercent === null ? visibleTaskLabel(task)
                : separator >= 0 ? `发送 ${task.message.slice(0, separator).trim()}` : '正在发送邮件';
              const progress = uploadPercent ?? Math.min(100, Math.max(0, task.progress));
              return (
                <div className="sidebar-task-item" key={task.id}>
                  <div className="sidebar-task-heading">
                    <span className="sidebar-task-title">{label}</span>
                    {uploadPercent !== null && <span className="sidebar-task-percent" aria-hidden="true">{uploadPercent}%</span>}
                  </div>
                  <div
                    className="sidebar-task-progress"
                    role="progressbar"
                    aria-label={`${uploadPercent === null ? label : task.message}进度`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progress}
 >
                    <span style={{ transform: `scaleX(${progress / 100})` }} />
                  </div>
                  {task.status === 'queued' && (
                    <small className="sidebar-task-status">等待开始</small>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <div className="sidebar-footer-actions">
          <Button variant="inherit" size="auto"
            className="settings-button"
            data-no-tooltip
            onPointerEnter={onSettingsIntent}
            onFocus={onSettingsIntent}
            onPointerDown={onSettingsPressIntent ?? onSettingsIntent}
            onClick={onOpenSettings}
 >
            <Settings size={18}  aria-hidden="true" /> <span>设置</span>
          </Button>
          <Button variant="inherit" size="auto"
            className="settings-button shortcut-help-button"
            data-no-tooltip
            onClick={onOpenShortcuts}
 >
            <Keyboard size={18}  aria-hidden="true" /> <span>快捷键</span>
          </Button>
        {import.meta.env.VITE_BETTER_EMAIL_UI_MOCK === '1' && (
          <details ref={toolsMenuRef} className="sidebar-tools" data-floating-menu="true">
            <summary aria-label="更多邮箱工具" title="更多邮箱工具"><MoreHorizontal size={18}  aria-hidden="true" /></summary>
            <div className="sidebar-tool-stack" data-floating-menu-panel="true">
              <form
                className="saved-search-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  onSaveCurrentSearch();
                }}
 >
                <Input
                  value={savedSearchName}
                  placeholder="保存当前搜索"
                  onChange={(event) => onSavedSearchNameChange(event.target.value)}
 />
                <Button variant="inherit" size="auto" type="submit">保存</Button>
              </form>
              {savedSearches.length > 0 && (
                <div className="saved-search-list">
                  {savedSearches.map((savedSearch) => (
                    <span key={savedSearch.id}>
                      <Button variant="inherit" size="auto" type="button" onClick={() => onRunSavedSearch(savedSearch)}>
                        {savedSearch.name}
                      </Button>
                      <Button variant="inherit" size="auto" type="button" aria-label={`删除保存搜索 ${savedSearch.name}`} onClick={() => onDeleteSavedSearch(savedSearch)}>
                        删除
                      </Button>
                    </span>
                  ))}
                </div>
              )}
              <form
                className="custom-folder-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  onCreateCustomFolder();
                }}
 >
                <Input
                  value={customFolderName}
                  placeholder="新建文件夹"
                  onChange={(event) => onCustomFolderNameChange(event.target.value)}
 />
                <Button variant="inherit" size="auto" type="submit">添加</Button>
              </form>
            </div>
          </details>
        )}
        </div>
      </div>
    </aside>
  );
}

export default React.memo(Sidebar);
