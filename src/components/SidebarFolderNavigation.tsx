import { Input } from './ui/input';
import { Button } from './ui/button';
import React from 'react';
import {
  FolderOpen,
  MailOpen,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from './icons';
import {
  favoriteFolderKeysStorageKey,
  folderIconForRole,
  folderPreferenceKey,
  isCustomFolder,
  isMovableMessageFolder,
  loadFavoriteFolderKeys,
  primaryFolderRoles,
} from '../app/appConfig';
import type { Folder } from '../app/types';
import type { FolderRole } from '../app/types';
import ContextMenu, { type ContextMenuItem } from './ContextMenu';
import {
  hasMessageDragPayload,
  readMessageDragPayload,
} from './messageDrag';

type FolderItemsProps = {
  folders: Folder[];
  folderId: number | null;
  favoriteFolderKeys: Set<string>;
  renamingFolderId: number | null;
  renamingFolderName: string;
  dropTargetFolderId: number | null;
  onSelectFolder: (folderId: number) => void;
  onRenamingFolderNameChange: (value: string) => void;
  onRenameFolder: (folder: Folder) => void;
  onCancelRename: () => void;
  onOpenContextMenu: (event: React.MouseEvent, folder: Folder) => void;
  onDragOverFolder: (event: React.DragEvent<HTMLDivElement>, folder: Folder) => void;
  onDragLeaveFolder: (event: React.DragEvent<HTMLDivElement>, folder: Folder) => void;
  onDropOnFolder: (event: React.DragEvent<HTMLDivElement>, folder: Folder) => void;
};

const visibleSystemRoles: FolderRole[] = ['inbox', 'sent', 'drafts', 'archive', 'trash', 'spam', 'snoozed'];

const folderDisplayName: Partial<Record<FolderRole, string>> = {
  inbox: '收件箱',
  sent: '已发送',
  drafts: '草稿箱',
  archive: '归档',
  trash: '废纸篓',
  spam: '垃圾邮件',
  snoozed: '稍后处理',
};

function displayNameForFolder(folder: Folder) {
  return folderDisplayName[folder.role] ?? folder.name;
}

export type SidebarFolderGroups = {
  primaryFolders: Folder[];
  moreFolders: Folder[];
};

export function sidebarFolderGroups(
  folders: Folder[],
  favoriteFolderKeys: ReadonlySet<string>,
): SidebarFolderGroups {
  const firstSystemFolderByRole = new Map<FolderRole, Folder>();

  for (const folder of folders) {
    if (!visibleSystemRoles.includes(folder.role)) continue;
    if (!firstSystemFolderByRole.has(folder.role)) {
      firstSystemFolderByRole.set(folder.role, folder);
    }
  }

  const orderedSystemFolders = visibleSystemRoles
    .map((role) => firstSystemFolderByRole.get(role))
    .filter((folder): folder is Folder => Boolean(folder));
  const orderedSystemIds = new Set(orderedSystemFolders.map((folder) => folder.id));
  const primaryFolders: Folder[] = [];
  const favoriteFolders: Folder[] = [];
  const moreFolders: Folder[] = [];
  const primaryIds = new Set<number>();

  const appendFolder = (folder: Folder) => {
    const isPrimary = primaryFolderRoles.has(folder.role);
    const isFavorite = !isPrimary && favoriteFolderKeys.has(folderPreferenceKey(folder));

    if (isPrimary) {
      if (primaryIds.has(folder.id)) return;
      primaryIds.add(folder.id);
      primaryFolders.push(folder);
      return;
    }
    if (isFavorite) {
      if (primaryIds.has(folder.id)) return;
      primaryIds.add(folder.id);
      favoriteFolders.push(folder);
      return;
    }

    moreFolders.push(folder);
  };

  for (const folder of orderedSystemFolders) {
    appendFolder(folder);
  }
  for (const folder of folders) {
    if (!orderedSystemIds.has(folder.id)) appendFolder(folder);
  }

  return { primaryFolders: [...primaryFolders, ...favoriteFolders], moreFolders };
}

function FolderItems({
  folders,
  folderId,
  favoriteFolderKeys,
  renamingFolderId,
  renamingFolderName,
  dropTargetFolderId,
  onSelectFolder,
  onRenamingFolderNameChange,
  onRenameFolder,
  onCancelRename,
  onOpenContextMenu,
  onDragOverFolder,
  onDragLeaveFolder,
  onDropOnFolder,
}: FolderItemsProps) {
  return folders.map((folder) => {
    const isFavorite = favoriteFolderKeys.has(folderPreferenceKey(folder));
    const hasManagementActions = isCustomFolder(folder) || !primaryFolderRoles.has(folder.role);
    return (
      <div
        key={folder.id}
        className={[
          'folder',
          folder.id === folderId ? 'active' : '',
          isFavorite ? 'favorite' : '',
          folder.id === dropTargetFolderId ? 'message-drop-target' : '',
        ].filter(Boolean).join(' ')}
        data-favorite={isFavorite ? 'true' : undefined}
        data-folder-id={folder.id}
        data-folder-role={folder.role}
        onDragOver={(event) => onDragOverFolder(event, folder)}
        onDragLeave={(event) => onDragLeaveFolder(event, folder)}
        onDrop={(event) => onDropOnFolder(event, folder)}
        onContextMenu={(event) => onOpenContextMenu(event, folder)}
 >
        {renamingFolderId === folder.id ? (
          <form
            className="folder-rename"
            onSubmit={(event) => {
              event.preventDefault();
              onRenameFolder(folder);
            }}
 >
            <Input
              value={renamingFolderName}
              onChange={(event) => onRenamingFolderNameChange(event.target.value)}
              autoFocus
 />
            <Button variant="inherit" size="auto" type="submit">保存</Button>
            <Button variant="inherit" size="auto" type="button" onClick={onCancelRename}>取消</Button>
          </form>
        ) : (
          <>
            <Button variant="inherit" size="auto"
              type="button"
              className="folder-main"
              aria-current={folder.id === folderId ? 'page' : undefined}
              onClick={() => onSelectFolder(folder.id)}
 >
              <span className="folder-name">
                {folderIconForRole(folder.role)}
                <span className="folder-label">{displayNameForFolder(folder)}</span>
              </span>
              {folder.unread_count > 0 && <span className="badge">{folder.unread_count}</span>}
            </Button>
            {hasManagementActions && (
              <span className="folder-actions">
                <Button variant="inherit" size="auto"
                  type="button"
                  title="更多文件夹操作"
                  aria-label={`${folder.name} 更多操作`}
                  onClick={(event) => onOpenContextMenu(event, folder)}
 >
                  <MoreHorizontal size={18}  aria-hidden="true" />
                </Button>
              </span>
            )}
          </>
        )}
      </div>
    );
  });
}

export type SidebarFolderNavigationProps = {
  children?: React.ReactNode;
  folders: Folder[];
  folderId: number | null;
  renamingFolderId: number | null;
  renamingFolderName: string;
  onSelectFolder: (folderId: number) => void;
  onDropMessagesToFolder: (folder: Folder, messageIds: number[]) => void;
  onRenamingFolderNameChange: (value: string) => void;
  onRenameFolder: (folder: Folder) => void;
  onCancelRename: () => void;
  onStartRename: (folder: Folder) => void;
  onDeleteFolder: (folder: Folder) => void;
  onMarkFolderRead: (folder: Folder) => void;
  onEmptyTrash: () => void;
  onFavoriteChange: (folder: Folder, isFavorite: boolean) => void;
};

export default function SidebarFolderNavigation({
  children,
  folders,
  folderId,
  renamingFolderId,
  renamingFolderName,
  onSelectFolder,
  onDropMessagesToFolder,
  onRenamingFolderNameChange,
  onRenameFolder,
  onCancelRename,
  onStartRename,
  onDeleteFolder,
  onMarkFolderRead,
  onEmptyTrash,
  onFavoriteChange,
}: SidebarFolderNavigationProps) {
  const [contextMenu, setContextMenu] = React.useState<{
    targetKey: number;
    x: number;
    y: number;
    ariaLabel: string;
    title: string;
    detail: string;
    items: ContextMenuItem[];
  } | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = React.useState<number | null>(null);
  const [favoriteFolderKeys, setFavoriteFolderKeys] = React.useState(loadFavoriteFolderKeys);
  const favoriteFolderKeySet = React.useMemo(
    () => new Set(favoriteFolderKeys),
    [favoriteFolderKeys],
  );
  const { primaryFolders, moreFolders } = React.useMemo(
    () => sidebarFolderGroups(folders, favoriteFolderKeySet),
    [favoriteFolderKeySet, folders],
  );

  React.useEffect(() => {
    window.localStorage.setItem(favoriteFolderKeysStorageKey, JSON.stringify(favoriteFolderKeys));
  }, [favoriteFolderKeys]);

  function toggleFavoriteFolder(folder: Folder) {
    const key = folderPreferenceKey(folder);
    const nextFavorite = !favoriteFolderKeySet.has(key);
    setFavoriteFolderKeys((current) => (
      nextFavorite ? [...new Set([...current, key])] : current.filter((item) => item !== key)
    ));
    onFavoriteChange(folder, nextFavorite);
  }

  const folderItemProps = {
    folderId,
    favoriteFolderKeys: favoriteFolderKeySet,
    renamingFolderId,
    renamingFolderName,
    dropTargetFolderId,
    onSelectFolder,
    onRenamingFolderNameChange,
    onRenameFolder,
    onCancelRename,
    onDragOverFolder: (event: React.DragEvent<HTMLDivElement>, folder: Folder) => {
      if (!isMovableMessageFolder(folder) || !hasMessageDragPayload(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setDropTargetFolderId(folder.id);
    },
    onDragLeaveFolder: (event: React.DragEvent<HTMLDivElement>, folder: Folder) => {
      const nextTarget = event.relatedTarget as Node | null;
      if (nextTarget && event.currentTarget.contains(nextTarget)) return;
      setDropTargetFolderId((current) => current === folder.id ? null : current);
    },
    onDropOnFolder: (event: React.DragEvent<HTMLDivElement>, folder: Folder) => {
      if (!isMovableMessageFolder(folder) || !hasMessageDragPayload(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      const messageIds = readMessageDragPayload(event.dataTransfer);
      setDropTargetFolderId(null);
      if (messageIds.length > 0) onDropMessagesToFolder(folder, messageIds);
    },
    onOpenContextMenu: (event: React.MouseEvent, folder: Folder) => {
      event.preventDefault();
      event.stopPropagation();
      const bounds = event.currentTarget.getBoundingClientRect();
      const isFavorite = favoriteFolderKeySet.has(folderPreferenceKey(folder));
      const canToggleFavorite = !primaryFolderRoles.has(folder.role);
      setContextMenu({
        targetKey: folder.id,
        x: event.clientX || bounds.right,
        y: event.clientY || bounds.bottom,
        ariaLabel: `${folder.name} 文件夹操作`,
        title: folder.name,
        detail: isCustomFolder(folder) ? '自定义文件夹' : '邮箱文件夹',
        items: [
          {
            id: 'open-folder',
            label: '打开文件夹',
            icon: <FolderOpen size={16} />,
            onSelect: () => onSelectFolder(folder.id),
          },
          {
            id: 'mark-folder-read',
            label: '全部标为已读',
            icon: <MailOpen size={16} />,
            disabled: folder.unread_count <= 0,
            onSelect: () => onMarkFolderRead(folder),
          },
          ...(folder.role === 'trash'
            ? [{
                id: 'empty-trash',
                label: '清空废纸篓',
                icon: <Trash2 size={16} />,
                danger: true,
                separatorBefore: true,
                onSelect: onEmptyTrash,
              }]
            : []),
          ...(canToggleFavorite
            ? [{
                id: isFavorite ? 'unfavorite-folder' : 'favorite-folder',
                label: isFavorite ? '从常用邮箱移除' : '固定到常用邮箱',
                icon: isFavorite ? <PinOff size={16} /> : <Pin size={16} />,
                separatorBefore: true,
                onSelect: () => toggleFavoriteFolder(folder),
              }]
            : []),
          ...(isCustomFolder(folder)
            ? [
                {
                  id: 'rename-folder',
                  label: '重命名',
                  icon: <Pencil size={16} />,
                  separatorBefore: true,
                  onSelect: () => onStartRename(folder),
                },
                {
                  id: 'delete-folder',
                  label: '删除文件夹',
                  icon: <Trash2 size={16} />,
                  danger: true,
                  onSelect: () => onDeleteFolder(folder),
                },
              ]
            : []),
        ],
      });
    },
  };

  return (
    <>
      <nav className="folder-list primary-folder-list" aria-label="邮箱文件夹">
        {primaryFolders.length > 0 && <div className="sidebar-folder-group" role="group" aria-label="常用邮箱">
          <span className="sidebar-label" aria-hidden="true">常用邮箱</span>
          <FolderItems folders={primaryFolders} {...folderItemProps} />
        </div>}
        {moreFolders.length > 0 && <div className="sidebar-folder-group" role="group" aria-label="其他文件夹">
          <span className="sidebar-label" aria-hidden="true">其他文件夹</span>
          <FolderItems folders={moreFolders} {...folderItemProps} />
        </div>}
      </nav>

      {children && <div className="sidebar-secondary sidebar-quick-menus">{children}</div>}

      <ContextMenu menu={contextMenu ? {
        ...contextMenu, onClose: () => setContextMenu(null),
      } : null} />
    </>
  );
}
