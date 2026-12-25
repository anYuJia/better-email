import { Button } from './ui/button';
import React from 'react';
import {
  ChevronDown,
  ChevronsUpDown,
  Layers3,
  Plus,
  Settings,
  Star,
} from './icons';
import type { Account, AccountScope } from '../app/types';
import ContextMenu, { type ContextMenuItem } from './ContextMenu';
import './account-switcher.css';

type AccountSwitcherProps = {
  accountScope: AccountScope;
  accounts: Account[];
  onChange: (value: string) => void;
  onSetDefault: (accountId: number) => void;
  onAddAccount: () => void;
  onManageAccounts?: () => void;
  disabled?: boolean;
  className?: string;
  variant?: 'compact' | 'identity';
};

function providerLabel(provider: string) {
  const value = provider.trim();
  if (!value) return '邮箱账号';
  const knownProviders: Record<string, string> = {
    gmail: 'Gmail',
    google: 'Gmail',
    icloud: 'iCloud',
    microsoft: 'Microsoft',
    netease: '网易邮箱',
    outlook: 'Outlook',
    qq: 'QQ 邮箱',
  };
  const knownProvider = knownProviders[value.toLowerCase()];
  if (knownProvider) return knownProvider;
  return value.length <= 4 ? value.toUpperCase() : `${value[0].toUpperCase()}${value.slice(1)}`;
}

export default function AccountSwitcher({
  accountScope,
  accounts,
  onChange,
  onSetDefault,
  onAddAccount,
  onManageAccounts,
  disabled = false,
  className = '',
  variant = 'compact',
}: AccountSwitcherProps) {
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const selectedAccount = accountScope === 'all'
    ? null
    : accounts.find((account) => account.id === accountScope) ?? null;
  const accountCountLabel = `${accounts.length} 个账号`;
  const allAccountsSecondaryLabel = accounts.length > 0
    ? `所有邮箱账号 · ${accountCountLabel}`
    : '所有邮箱账号';
  const primaryLabel = selectedAccount?.display_name.trim()
    || selectedAccount?.email
    || '统一邮箱';
  const secondaryLabel = selectedAccount
    ? selectedAccount.email
    : allAccountsSecondaryLabel;

  function openMenu(x: number, y: number) {
    setMenu({ x, y });
  }

  function openMenuFromTrigger() {
    const trigger = triggerRef.current;
    trigger?.focus({ preventScroll: true });
    const bounds = trigger?.getBoundingClientRect();
    if (!bounds) return;
    openMenu(bounds.left, bounds.bottom + 6);
  }

  const items: ContextMenuItem[] = [
    {
      id: 'account-scope-all',
      label: '统一邮箱',
      detail: allAccountsSecondaryLabel,
      checked: accountScope === 'all',
      selectionRole: 'radio' as const,
      onSelect: () => onChange('all'),
    },
    ...accounts.map((account, index) => {
      const provider = providerLabel(account.provider);
      const displayName = account.display_name.trim();
      const hasDistinctDisplayName = Boolean(displayName && displayName !== account.email);
      const isProviderInName = hasDistinctDisplayName && displayName.toLowerCase().includes(provider.toLowerCase());

      const detailParts: string[] = [];
      if (hasDistinctDisplayName) {
        detailParts.push(account.email);
        if (!isProviderInName && provider && provider !== '邮箱账号') {
          detailParts.push(provider);
        }
      } else if (provider && provider !== '邮箱账号') {
        detailParts.push(provider);
      }
      if (account.is_default) {
        detailParts.push('默认发件');
      }

      return {
        id: `account-scope-${account.id}`,
        label: displayName || account.email,
        detail: detailParts.length > 0 ? detailParts.join(' · ') : undefined,
        checked: accountScope === account.id,
        selectionRole: 'radio' as const,
        separatorBefore: index === 0,
        onSelect: () => onChange(String(account.id)),
      };
    }),
  ];
  if (selectedAccount) {
    items.push({
      id: 'set-default-account',
      label: selectedAccount.is_default ? '默认发件账号' : '设为默认发件账号',
      detail: undefined,
      icon: <Star size={16} />,
      disabled: selectedAccount.is_default,
      separatorBefore: true,
      onSelect: () => onSetDefault(selectedAccount.id),
    });
  }
  items.push({
    id: 'add-account',
    label: '添加邮箱',
    icon: <Plus size={16} />,
    separatorBefore: true,
    onSelect: onAddAccount,
  });
  items.push({
    id: 'manage-accounts',
    label: '账号管理',
    icon: <Settings size={16} />,
    onSelect: onManageAccounts ?? onAddAccount,
  });

  return (
    <section
      className={`account-switcher${variant === 'identity' ? ' account-switcher--identity' : ''} ${className}`.trim()}
      data-account-scope={String(accountScope)}
      aria-label="账号范围"
    >
      <Button variant="inherit" size="auto"
        ref={triggerRef}
        type="button"
        className="account-switcher-trigger"
        title={`${primaryLabel} · ${secondaryLabel}`}
        aria-label={`${primaryLabel}，${secondaryLabel}`}
        aria-haspopup="menu"
        aria-expanded={Boolean(menu)}
        disabled={disabled}
        onPointerDown={(event) => {
 // 开关交给 onClick 统一处理，但保留按钮的标准聚焦行为。
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (menu) {
            setMenu(null);
            return;
          }
          openMenuFromTrigger();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          triggerRef.current?.focus({ preventScroll: true });
          openMenu(event.clientX, event.clientY);
        }}
 >
        {variant === 'identity' && <span className="account-switcher-mark" aria-hidden="true">
          {selectedAccount ? Array.from(primaryLabel)[0]?.toLocaleUpperCase()
            : <Layers3 size={18} />}
        </span>}
        <span className="account-switcher-copy">
          <strong title={primaryLabel}>{primaryLabel}</strong>
          <span title={selectedAccount ? selectedAccount.email : (variant === 'identity' && !selectedAccount ? accountCountLabel : secondaryLabel)}>
            {variant === 'identity' && !selectedAccount ? accountCountLabel : secondaryLabel}
          </span>
        </span>
        {variant === 'identity'
          ? <ChevronsUpDown className="account-switcher-chevron" size={18} aria-hidden="true" />
          : <ChevronDown className="account-switcher-chevron" size={18} aria-hidden="true" />}
      </Button>

      <ContextMenu menu={menu && !disabled ? {
        targetKey: `accounts:${accountScope}`,
        x: menu.x, y: menu.y, items, className: 'account-switcher-menu',
        closeIgnoreRef: triggerRef, ariaLabel: '账号范围选择', onClose: () => setMenu(null),
      } : null} />
    </section>
  );
}
