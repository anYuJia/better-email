import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Account, AccountCreateInput, AccountScope } from '../../../app/types';
import type { SettingsAccountValues } from '../accountScopeTypes';
import AccountSettingsPage from './AccountSettingsPage';

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 1,
    email: 'work@example.com',
    display_name: '工作邮箱',
    provider: 'qq',
    imap_host: 'imap.qq.com:993',
    smtp_host: 'smtp.qq.com:587',
    incoming_protocol: 'imap',
    auth_type: 'password',
    sync_mode: '1min',
    remote_images_allowed: false,
    signature: '',
    cross_account_risk_warning: true,
    block_external_mailboxes: false,
    intercept_https_links: true,
    auto_download_attachments: false,
    warn_external_senders: false,
    onboarding_completed: true,
    is_default: true,
    ...overrides,
  };
}

const emptyNewAccount: AccountCreateInput = {
  email: '',
  display_name: '',
  provider: 'custom',
  imap_host: '',
  smtp_host: '',
  incoming_protocol: 'imap',
  auth_type: 'password',
  sync_mode: 'manual',
  remote_images_allowed: false,
  signature: '',
  cross_account_risk_warning: true,
  block_external_mailboxes: false,
  intercept_https_links: true,
  auto_download_attachments: false,
  warn_external_senders: false,
};

const accounts = [
  makeAccount(),
  makeAccount({
    id: 2,
    email: 'personal@example.com',
    display_name: '个人邮箱',
    provider: 'icloud',
    is_default: false,
  }),
];

const accountValues: SettingsAccountValues = {
  sync_mode: '1min',
  remote_images_allowed: false,
  warn_external_senders: false,
  cross_account_risk_warning: true,
  block_external_mailboxes: false,
  intercept_https_links: true,
  auto_download_attachments: false,
};

function renderPage({
  accountForm = accounts[0],
  accountScope = accounts[0].id,
  accountSwitchDisabled = false,
  onAccountFormChange = vi.fn(),
  onRemoveAccount = async () => undefined,
}: {
  accountForm?: Account | null;
  accountScope?: AccountScope;
  accountSwitchDisabled?: boolean;
  onAccountFormChange?: (account: Account) => void;
  onRemoveAccount?: (deleteSecret: boolean) => Promise<void>;
} = {}) {
  const result = render(
    <AccountSettingsPage
      accounts={accounts}
      accountScope={accountScope}
      accountForm={accountForm}
      accountValues={accountValues}
      accountCount={accounts.length}
      accountSwitchDisabled={accountSwitchDisabled}
      newAccountForm={emptyNewAccount}
      onAccountFormChange={onAccountFormChange}
      onAccountValueChange={vi.fn()}
      onNewAccountFormChange={() => undefined}
      onApplyNewAccountPreset={() => undefined}
      onCreateNewAccount={async () => undefined}
      onRemoveAccount={onRemoveAccount}
      onSaveAccountSettings={async () => undefined}
      onNavigate={() => undefined}
    />,
  );
  return { ...result, onAccountFormChange };
}

describe('AccountSettingsPage account-first layout', () => {
  afterEach(cleanup);

  it('makes the selected account the explicit owner of the visible settings', () => {
    const { container } = renderPage();
    const accountStack = container.querySelector('.settings-account-stack');
    const accountOverview = container.querySelector('[data-settings-section="account-overview"]');

    expect(accountStack).not.toBeNull();
    expect(container.querySelector('.settings-account-workspace')).toBeNull();
    expect(container.querySelector('[data-current-account-id="1"]')).not.toBeNull();
    expect(accountOverview).not.toBeNull();
    expect(within(accountOverview as HTMLElement).getByText('工作邮箱')).not.toBeNull();
    expect(
      within(accountOverview as HTMLElement).getByText(
        'work@example.com · QQ 邮箱 · 默认发件账号',
      ),
    ).not.toBeNull();
    expect(
      within(accountOverview as HTMLElement).getByRole('textbox', { name: /显示名/ }),
    ).not.toBeNull();
    expect(within(accountOverview as HTMLElement).getByText('跨邮箱发送提醒')).not.toBeNull();
    expect(within(accountOverview as HTMLElement).getByText('自动下载新邮件附件')).not.toBeNull();
  });

  it('does not duplicate the account selector inside the account page', () => {
    const { container } = renderPage();
    expect(container.querySelector('.settings-mobile-account-list')).toBeNull();
  });

  it('moves account removal into the selected account detail and disables it while dirty', () => {
    const { container } = renderPage({ accountSwitchDisabled: true });

    expect(container.querySelector('.settings-account-row-actions')).toBeNull();
    expect((screen.getByRole('button', { name: /移除账号/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps a pending removal open and lets the user retry with the original confirmation', async () => {
    let reject!: (reason: Error) => void;
    const remove = vi.fn().mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; }))
      .mockResolvedValue(undefined);
    renderPage({ onRemoveAccount: remove });
    fireEvent.click(screen.getByRole('button', { name: '移除账号' }));
    const dialog = screen.getByRole('dialog');
    const confirmation = within(dialog).getByRole<HTMLInputElement>('textbox', { name: /输入邮箱地址/ });
    fireEvent.change(confirmation, { target: { value: accounts[0].email } });
    fireEvent.click(within(dialog).getByRole('button', { name: '永久移除' }));
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: '关闭' }).disabled).toBe(true);
    fireEvent.keyDown(confirmation, { key: 'Escape' });
    fireEvent.click(dialog.parentElement!);
    expect(screen.getByRole('dialog')).toBe(dialog);
    await act(async () => reject(new Error('移除失败')));
    expect(within(dialog).getByRole('alert').textContent).toContain('移除失败');
    expect(confirmation.value).toBe(accounts[0].email);
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: '永久移除' })));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(remove).toHaveBeenCalledTimes(2);
  });
});
describe('AccountSettingsPage add-account keyboard path', () => {
  afterEach(cleanup);

  function AddAccountHarness({ onCreateNewAccount }: {
    onCreateNewAccount: (secret?: string, onProgress?: (stage: string) => void) => Promise<void>;
  }) {
    const [form, setForm] = useState<AccountCreateInput>(emptyNewAccount);
    return (
      <AccountSettingsPage
        accounts={[]}
        accountScope="all"
        accountForm={null}
        accountValues={accountValues}
        accountCount={0}
        newAccountForm={form}
        onAccountFormChange={vi.fn()}
        onAccountValueChange={vi.fn()}
        onNewAccountFormChange={setForm}
        onApplyNewAccountPreset={vi.fn()}
        onCreateNewAccount={onCreateNewAccount}
        onRemoveAccount={async () => undefined}
        onSaveAccountSettings={async () => undefined}
        onNavigate={vi.fn()}
      />
    );
  }

  it('validates and submits the add-account dialog from Enter', async () => {
    const onCreateNewAccount = vi.fn(async (_secret?: string, _onProgress?: (stage: string) => void) => undefined);
    render(<AddAccountHarness onCreateNewAccount={onCreateNewAccount} />);

    fireEvent.click(screen.getByRole('button', { name: /添加账号/ }));
    const emailInput = screen.getByRole('textbox', { name: '邮箱地址' });

    fireEvent.keyDown(emailInput, { key: 'Enter' });
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '请输入邮箱地址。');
    expect(onCreateNewAccount).not.toHaveBeenCalled();

    fireEvent.change(emailInput, { target: { value: 'new@qq.com' } });
    const secretInput = screen.getByPlaceholderText(/授权码|专用密码/);
    fireEvent.change(secretInput, { target: { value: 'app-password' } });
    fireEvent.keyDown(secretInput, { key: 'Enter' });
    fireEvent.keyDown(secretInput, { key: 'Enter' });

    await act(async () => undefined);
    expect(onCreateNewAccount).toHaveBeenCalledTimes(1);
    expect(onCreateNewAccount.mock.calls[0][0]).toBe('app-password');
  });
});
