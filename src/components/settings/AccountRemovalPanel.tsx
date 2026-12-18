import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Trash2,
  X,
} from '../icons';
import type { Account } from '../../app/types';
import { formatInvokeError } from '../../app/accountConnectionFlows';
import { SettingsButton, SettingsSwitch } from './shared';

type AccountRemovalPanelProps = {
  account: Account;
  accountCount: number;
  onRemove: (deleteSecret: boolean) => Promise<void>;
  embedded?: boolean;
};

export default function AccountRemovalPanel({
  account,
  accountCount,
  onRemove,
  embedded = false,
}: AccountRemovalPanelProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [deleteSecret, setDeleteSecret] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  // 打开嵌套框时记录触发元素，关闭后恢复焦点（比 effect 里读 document.activeElement
  // 更可靠，不受渲染时序影响）。
  const triggerFocusRef = useRef<Element | null>(null);
  const canRemove = accountCount > 0;
  const confirmationMatches = confirmation.trim().toLowerCase() === account.email.trim().toLowerCase();
  const confirmationMismatch = !confirmationMatches && confirmation.trim().length > 0;

  useEffect(() => {
    setDialogOpen(false);
    setConfirmation('');
    setDeleteSecret(true);
    setPending(false);
    setError('');
  }, [account.id]);

  useEffect(() => {
    if (embedded) return undefined;
    if (!dialogOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && !pending) {
        // document 冒泡阶段在 window 之前：stopPropagation 后 SettingsFrame 的
        // window 级 Escape 不会把整个设置页一起关闭，本嵌套对话框拥有第一个 Escape。
        event.stopPropagation();
        event.preventDefault();
        setDialogOpen(false);
        // 关闭后焦点回到打开嵌套框的触发按钮。
        const target = triggerFocusRef.current;
        if (target instanceof HTMLElement && target.isConnected) {
          target.focus();
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [dialogOpen, embedded, pending]);

  async function handleRemove() {
    if (!canRemove || !confirmationMatches || pending) return;
    setPending(true);
    setError('');
    try {
      await onRemove(deleteSecret);
      setDialogOpen(false);
    } catch (removeError) {
      setError(formatInvokeError(removeError));
      setPending(false);
    }
  }

  const confirmationForm = (
    <>
      <div className="settings-confirm-summary">
        <strong>{account.display_name || account.email}</strong>
        <span>{account.email}</span>
      </div>
      <label className="st-field">
        <span className="st-field-label">输入完整邮箱地址以确认</span>
        <input
          autoFocus
          value={confirmation}
          aria-label="输入邮箱地址确认移除"
          placeholder="示例：name@example.com"
          disabled={pending}
          onChange={(event) => {
            setConfirmation(event.target.value);
            setError('');
          }}
        />
        <small className="st-field-hint">
          下方灰色文字仅为示例，不会自动填入；请手动输入要移除账号的完整邮箱地址
          <strong>{account.email}</strong>。
        </small>
      </label>
      {confirmationMismatch && (
        <p className="settings-confirm-error" role="alert">邮箱地址不匹配，请检查后重试。</p>
      )}
      <SettingsSwitch
        label="同时删除本机保存的登录凭据"
        description={
          deleteSecret
            ? '若勾选，将从本地 SQLite 凭据记录中删除此账号的登录密码/授权 Token。'
            : '提示：若不勾选，该账号的登录凭据仍将保留在本地 SQLite 数据库的凭据表中。'
        }
        checked={deleteSecret}
        disabled={pending}
        onChange={setDeleteSecret}
      />
      {error && <p className="settings-confirm-error" role="alert">{error}</p>}
      <footer className="st-actions">
        <SettingsButton
          disabled={pending}
          onClick={() => {
            setConfirmation('');
            setError('');
          }}
        >
          清空
        </SettingsButton>
        <SettingsButton
          variant="danger"
          disabled={!confirmationMatches || pending}
          data-account-remove-confirm
          icon={<Trash2 size={15} />}
          onClick={() => { handleRemove().catch(() => undefined); }}
        >
          {pending ? '正在移除…' : '永久移除'}
        </SettingsButton>
      </footer>
    </>
  );

  if (embedded) {
    return (
      <section className="settings-confirm-dialog settings-confirm-dialog-embedded" data-account-remove-dialog>
        <header>
          <span className="settings-confirm-warning" aria-hidden="true">
            <AlertTriangle size={19} />
          </span>
          <div>
            <strong id="remove-account-dialog-title">确认移除邮箱账号？</strong>
            <p>此操作会永久清除当前设备中的该账号数据。</p>
          </div>
        </header>
        {canRemove ? confirmationForm : <p className="settings-confirm-error">当前没有可移除的账号。</p>}
      </section>
    );
  }

  return (
    <>
      <section className="st-section settings-account-danger" aria-labelledby="remove-account-title">
        <div className="st-section-body settings-account-danger-body">
          <span className="st-section-heading">
            <strong id="remove-account-title">删除账号</strong>
            {!canRemove && <small>当前没有可移除的账号。</small>}
          </span>
          <SettingsButton
            variant="danger"
            disabled={!canRemove}
            data-account-remove-trigger
            onClick={() => {
              triggerFocusRef.current = document.activeElement;
              setConfirmation('');
              setError('');
              setDialogOpen(true);
            }}
          >
            移除账号
          </SettingsButton>
        </div>
      </section>

      {dialogOpen && (
        <div
          className="settings-confirm-overlay"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget && !pending) setDialogOpen(false);
          }}
        >
          <section
            className="settings-confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-account-dialog-title"
            data-account-remove-dialog
          >
            <header>
              <span className="settings-confirm-warning" aria-hidden="true">
                <AlertTriangle size={19} />
              </span>
              <div>
                <strong id="remove-account-dialog-title">确认移除邮箱账号？</strong>
                <p>此操作会永久清除当前设备中的该账号数据。</p>
              </div>
              <button
                type="button"
                className="settings-dialog-close"
                aria-label="关闭"
                disabled={pending}
                onClick={() => setDialogOpen(false)}
              >
                <X size={17} />
              </button>
            </header>
            {confirmationForm}
          </section>
        </div>
      )}
    </>
  );
}
