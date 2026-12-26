import { Button } from '../../ui/button';
import { Input } from '../../ui/input';
import {
  Eye,
  EyeOff,
  Plus,
  X,
} from '../../icons';
import { useEffect, useId, useRef } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { AccountCreateInput, IncomingProtocol } from '../../../app/types';
import type { AccountProviderPreset } from '../../../providerCatalog';
import ProviderPresetGrid from '../ProviderPresetGrid';
import {
  protocolHint,
  protocolLabel,
  syncModeOptions,
} from './accountSettingsShared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/select';
import { SettingsButton } from '../shared';
import useModalAccessibility from '../../../hooks/useModalAccessibility';

type AddAccountDialogProps = {
  form: AccountCreateInput;
  secret: string;
  secretVisible: boolean;
  manualConfigOpen: boolean;
  error: string;
  submitting: boolean;
  submittingStage?: string;
  canSubmit: boolean;
  requiresSecret: boolean;
  secretLabel: string;
  secretPlaceholder: string;
  matchedProviderLabel: string;
  serverReady: boolean;
  onClose: () => void;
  onSubmit: () => void;
  onSecretChange: (secret: string) => void;
  onSecretVisibleChange: (visible: boolean) => void;
  onManualConfigOpenChange: (open: boolean) => void;
  onEmailChange: (email: string) => void;
  onFormChange: (form: AccountCreateInput) => void;
  onProtocolChange: (protocol: IncomingProtocol) => void;
  onApplyPreset: (preset: AccountProviderPreset) => void;
};

const authTypeOptions = [
  { value: 'password', label: '密码 / 授权码' },
  { value: 'oauth2', label: 'OAuth2 Token' },
] as const;

const protocolOptions = [
  { value: 'imap', label: 'IMAP' },
  { value: 'pop3', label: 'POP3' },
] as const;

export default function AddAccountDialog({
  form,
  secret,
  secretVisible,
  manualConfigOpen,
  error,
  submitting,
  submittingStage,
  canSubmit,
  requiresSecret,
  secretLabel,
  secretPlaceholder,
  matchedProviderLabel,
  serverReady,
  onClose,
  onSubmit,
  onSecretChange,
  onSecretVisibleChange,
  onManualConfigOpenChange,
  onEmailChange,
  onFormChange,
  onProtocolChange,
  onApplyPreset,
}: AddAccountDialogProps) {
  const titleId = useId();
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const submitLockRef = useRef(false);
  const submittingRef = useRef(submitting);
  submittingRef.current = submitting;

  // The lock lives for one attempt. A round-trip flips `submitting`, a rejected
  // attempt sets `error`; either answer releases Enter for the next try.
  useEffect(() => {
    submitLockRef.current = false;
  }, [submitting, error]);

  /**
   * Enter inside any field and the 添加 button both submit this one form, so
   * validation and the duplicate-submit guard cover the keyboard too.
   */
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || submitLockRef.current) return;
    submitLockRef.current = true;
    onSubmit();
    // A synchronous validation rejection can repeat the very same error text,
    // so the [submitting, error] effect never fires. Release the lock once the
    // turn ends unless a real round-trip (submitting) started.
    window.setTimeout(() => {
      if (!submittingRef.current) submitLockRef.current = false;
    }, 0);
  };

  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type === 'checkbox') return;
    // Inputs own no newline: Enter runs the same submit path as the button.
    event.preventDefault();
    event.currentTarget.requestSubmit();
  };

  useModalAccessibility({
    dialogRef,
    backdropRef,
    initialFocusRef: emailInputRef,
    onEscape: onClose,
    escapeDisabled: submitting,
  });

  const content = (
    <div
      ref={backdropRef}
      className="settings-account-add-overlay"
      role="presentation"
      onClick={(event) => {
        // Submitting owns the dialog until the account round-trip settles.
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
 >
      <section
        ref={dialogRef}
        className="settings-account-add-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
 >
        <header>
          <span>
            <strong id={titleId}>添加邮箱</strong>
            <small>输入邮箱和授权码</small>
          </span>
          <Button variant="inherit" size="auto" type="button" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </Button>
        </header>

        <form
          className="settings-account-add-form"
          noValidate
          onSubmit={handleSubmit}
          onKeyDown={handleFormKeyDown}
        >
        <div className="st-section-body settings-account-form-grid">
          <label>
            邮箱地址
            <Input
              ref={emailInputRef}
              value={form.email}
              onChange={(event) => onEmailChange(event.target.value)}
              placeholder="name@example.com"
              aria-invalid={Boolean(error)}
 />
          </label>
          <label>
            {secretLabel}
            <span className="settings-account-secret-field">
              <Input
                autoComplete="new-password"
                value={secret}
                type={secretVisible ? 'text' : 'password'}
                onChange={(event) => onSecretChange(event.target.value)}
                placeholder={secretPlaceholder}
                required={requiresSecret}
                aria-invalid={Boolean(error)}
 />
              <Button variant="inherit" size="auto"
                type="button"
                aria-label={secretVisible ? '隐藏凭据' : '显示凭据'}
                disabled={!secret}
                onClick={() => onSecretVisibleChange(!secretVisible)}
 >
                {secretVisible ? <EyeOff size={16} /> : <Eye size={16} />}
              </Button>
            </span>
          </label>
          <label>
            显示名称
            <Input
              value={form.display_name}
              onChange={(event) => onFormChange({
                ...form,
                display_name: event.target.value,
              })}
              placeholder="默认使用邮箱地址"
 />
          </label>
          <div className="settings-account-form-field">
            检查新邮件频率
            <Select
              items={[...syncModeOptions]}
              value={form.sync_mode === 'push' ? '5min' : form.sync_mode}
              onValueChange={(val) => {
                if (val) onFormChange({ ...form, sync_mode: val });
              }}
            >
              <SelectTrigger size="sm" className="settings-select-trigger settings-select-trigger--wide" aria-label="检查新邮件频率">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="settings-select-content" alignItemWithTrigger={false}>
                {syncModeOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <label className="settings-account-history-attachments">
          <Input
            type="checkbox"
            checked={form.fetch_history_attachments === true}
            onChange={(event) => onFormChange({
              ...form,
              fetch_history_attachments: event.target.checked,
            })}
 />
          <span>
            <strong>读取历史邮件附件信息</strong>
            <small>正文照常同步；附件内容仅在点击下载时获取。</small>
          </span>
        </label>

        <div className="settings-account-auto-match" data-ready={serverReady}>
          <span>
            <strong>{matchedProviderLabel}</strong>
            <small>
              {serverReady
                ? `${protocolLabel(form.incoming_protocol)} ${form.imap_host} · SMTP ${form.smtp_host}`
                : '未识别服务商，请打开手动配置填写服务器'}
            </small>
          </span>
          <SettingsButton size="sm" onClick={() => onManualConfigOpenChange(!manualConfigOpen)}>
            {manualConfigOpen ? '收起配置' : '手动配置'}
          </SettingsButton>
        </div>

        {manualConfigOpen && (
          <div className="st-section-body dialog-nested-body">
            <div className="settings-account-form-grid">
              <div className="settings-account-form-field">
                认证方式
                <Select
                  items={[...authTypeOptions]}
                  value={form.auth_type}
                  onValueChange={(val) => {
                    if (val) onFormChange({ ...form, auth_type: val });
                  }}
                >
                  <SelectTrigger size="sm" className="settings-select-trigger settings-select-trigger--wide" aria-label="认证方式">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="settings-select-content" alignItemWithTrigger={false}>
                    {authTypeOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="settings-account-protocol-grid" aria-label="邮件协议">
              <div className="settings-account-form-field">
                收信协议
                <Select
                  items={[...protocolOptions]}
                  value={form.incoming_protocol}
                  onValueChange={(val) => {
                    if (val) onProtocolChange(val as IncomingProtocol);
                  }}
                >
                  <SelectTrigger size="sm" className="settings-select-trigger settings-select-trigger--wide" aria-label="收信协议">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="settings-select-content" alignItemWithTrigger={false}>
                    {protocolOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <span>
                {protocolHint(form.incoming_protocol)}
              </span>
            </div>

            <ProviderPresetGrid
              compact
              activeProvider={form.provider}
              onSelect={onApplyPreset}
 />

            <div className="settings-account-form-grid">
              <label>
                收信服务器（{protocolLabel(form.incoming_protocol)}）
                <Input
                  value={form.imap_host}
                  onChange={(event) => onFormChange({
                    ...form,
                    imap_host: event.target.value,
                  })}
 />
              </label>
              <label>
                发信服务器（SMTP）
                <Input
                  value={form.smtp_host}
                  onChange={(event) => onFormChange({
                    ...form,
                    smtp_host: event.target.value,
                  })}
 />
              </label>
            </div>
          </div>
        )}

        {error && (
          <p className="settings-account-add-error" role="alert">
            {error}
          </p>
        )}

        {submitting && (
          <div className="settings-account-add-progress">
            <div className="deferred-spinner" />
            <span>{submittingStage || '正在处理中，请稍候…'}</span>
          </div>
        )}

        <footer>
          <SettingsButton onClick={onClose} disabled={submitting}>取消</SettingsButton>
          <SettingsButton
            type="submit"
            variant="primary"
            disabled={!canSubmit || submitting}
            aria-busy={submitting}
            icon={!submitting ? <Plus size={16} /> : undefined}
 >
            {submitting ? '添加中' : '添加'}
          </SettingsButton>
        </footer>
        </form>
      </section>
    </div>
  );

  const settingsModal = typeof document === 'undefined'
    ? null
    : document.querySelector<HTMLElement>('.settings-modal');
  return settingsModal ? createPortal(content, settingsModal) : content;
}
