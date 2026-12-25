import { Button } from '../ui/button';
import {
  ChevronRight,
  Check,
  PenLine,
  FolderOpen,
  Settings,
  UserRound,
  X,
} from '../icons';
import type { Account, AccountScope, Folder } from '../../app/types';
import { folderIconForRole } from '../../app/appConfig';
import { useRef } from 'react';
import useModalAccessibility from '../../hooks/useModalAccessibility';
import useSurfaceMotion from '../../hooks/useSurfaceMotion';

type MobileMailboxSheetProps = {
  active?: boolean;
  accountScope: AccountScope;
  accounts: Account[];
  folders: Folder[];
  folderId: number | null;
  onClose: () => void;
  onAccountScopeChange: (value: string) => void;
  onSelectFolder: (folderId: number) => void;
  onCompose: () => void;
  onOpenSettings: () => void;
};

function folderLabel(folder: Folder): string {
  switch (folder.role) {
    case 'inbox': return '收件箱';
    case 'sent': return '已发送';
    case 'drafts': return '草稿箱';
    case 'archive': return '归档';
    case 'trash': return '废纸篓';
    case 'spam': return '垃圾邮件';
    case 'snoozed': return '稍后处理';
    default: return folder.name;
  }
}

export default function MobileMailboxSheet({
  active = true,
  accountScope,
  accounts,
  folders,
  folderId,
  onClose,
  onAccountScopeChange,
  onSelectFolder,
  onCompose,
  onOpenSettings,
}: MobileMailboxSheetProps) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useModalAccessibility({ open: active, dialogRef, backdropRef, initialFocusRef: closeButtonRef, onEscape: onClose });
  useSurfaceMotion(scrimRef, active, { axis: 'none' });
  useSurfaceMotion(dialogRef, active, { axis: 'x', distance: -12 });
  return (
    <div ref={backdropRef} className="mobile-sheet-backdrop" role="presentation" onClick={onClose}>
      <div ref={scrimRef} className="mobile-sheet-scrim" aria-hidden="true" />
      <aside
        ref={dialogRef}
        tabIndex={-1}
        className="mobile-mailbox-sheet"
        role="dialog"
        aria-modal={active ? true : undefined}
        aria-labelledby="mobile-mailbox-title"
        onClick={(event) => event.stopPropagation()}
 >
        <header className="mobile-sheet-header">
          <div>
            <span>Better Email</span>
            <h1 id="mobile-mailbox-title">邮箱</h1>
          </div>
          <Button variant="inherit" size="auto" ref={closeButtonRef} type="button" className="mobile-header-icon" aria-label="关闭邮箱导航" onClick={onClose}>
            <X size={20}  aria-hidden="true" />
          </Button>
        </header>

        <div className="mobile-mailbox-scroll">
          <section className="mobile-mailbox-section" aria-labelledby="mobile-account-heading">
            <h2 id="mobile-account-heading">账号</h2>
            <div className="mobile-mailbox-list">
              <Button variant="inherit" size="auto"
                type="button"
                className={accountScope === 'all' ? 'mobile-mailbox-row active' : 'mobile-mailbox-row'}
                aria-current={accountScope === 'all' ? 'true' : undefined}
                onClick={() => {
                  onAccountScopeChange('all');
                  onClose();
                }}
 >
                <span className="mobile-mailbox-row-icon"><UserRound size={20}  aria-hidden="true" /></span>
                <span className="mobile-mailbox-row-copy">
                  <strong>所有账号</strong>
                  <small>{accounts.length ? `${accounts.length} 个账号` : '尚未添加账号'}</small>
                </span>
                {accountScope === 'all' && <span className="mobile-mailbox-check" aria-label="当前"><Check size={18}  aria-hidden="true" /></span>}
              </Button>
              {accounts.map((account) => (
                <Button variant="inherit" size="auto"
                  type="button"
                  className={accountScope === account.id ? 'mobile-mailbox-row active' : 'mobile-mailbox-row'}
                  aria-current={accountScope === account.id ? 'true' : undefined}
                  key={account.id}
                  onClick={() => {
                    onAccountScopeChange(String(account.id));
                    onClose();
                  }}
 >
                  <span className="mobile-mailbox-avatar" aria-hidden="true">
                    {(account.display_name || account.email || '?').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="mobile-mailbox-row-copy">
                    <strong>{account.display_name || account.email}</strong>
                    <small className="mobile-mailbox-account-address">{account.email}</small>
                  </span>
                  {accountScope === account.id && <span className="mobile-mailbox-check" aria-label="当前"><Check size={18}  aria-hidden="true" /></span>}
                </Button>
              ))}
            </div>
          </section>

          <section className="mobile-mailbox-section" aria-labelledby="mobile-folder-heading">
            <h2 id="mobile-folder-heading">文件夹</h2>
            <div className="mobile-mailbox-list">
              {folders.map((folder) => (
                <Button variant="inherit" size="auto"
                  type="button"
                  className={folder.id === folderId ? 'mobile-mailbox-row active' : 'mobile-mailbox-row'}
                  aria-current={folder.id === folderId ? 'page' : undefined}
                  key={folder.id}
                  onClick={() => {
                    onSelectFolder(folder.id);
                    onClose();
                  }}
 >
                  <span className="mobile-mailbox-row-icon">{folderIconForRole(folder.role)}</span>
                  <span className="mobile-mailbox-row-copy">
                    <strong>{folderLabel(folder)}</strong>
                    {folder.name !== folderLabel(folder) && <small>{folder.name}</small>}
                  </span>
                  {folder.unread_count > 0 && <span className="mobile-mailbox-count">{folder.unread_count}</span>}
                  <ChevronRight size={20}  aria-hidden="true" />
                </Button>
              ))}
              {folders.length === 0 && (
                <div className="mobile-mailbox-empty">
                  <FolderOpen size={20}  aria-hidden="true" />
                  <span>暂无邮箱文件夹</span>
                </div>
              )}
            </div>
          </section>
        </div>

        <footer className="mobile-mailbox-footer">
          <Button variant="inherit" size="auto"
            type="button"
            onClick={() => {
              onClose();
              onCompose();
            }}
 >
            <PenLine size={20}  aria-hidden="true" />
            写邮件
          </Button>
          {/* Settings pushes its own destination above this drawer. */}
          <Button variant="inherit" size="auto"
            type="button"
            onClick={onOpenSettings}
 >
            <Settings size={20}  aria-hidden="true" />
            设置
          </Button>
        </footer>
      </aside>
    </div>
  );
}
