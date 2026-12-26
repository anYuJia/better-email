import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Account } from '../../../app/types';
import AccountManageDialog from './AccountManageDialog';

const account: Account = {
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
};

async function pick(name: string, optionName: string) {
  fireEvent.click(screen.getByRole('combobox', { name }));
  const option = await screen.findByRole('option', { name: optionName });
  fireEvent.pointerEnter(option, { pointerType: 'mouse' });
  fireEvent.pointerDown(option, { pointerType: 'mouse' });
  fireEvent.mouseUp(option);
  fireEvent.click(option);
}

describe('AccountManageDialog', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('edits sync frequency, sign-in method and protocol through the shared select', async () => {
    const onAccountChange = vi.fn();
    const onProtocolChange = vi.fn();
    render(
      <AccountManageDialog
        mode="config"
        account={account}
        accountCount={1}
        onClose={vi.fn()}
        onAccountChange={onAccountChange}
        onProtocolChange={onProtocolChange}
        onRemoveAccount={vi.fn(async () => undefined)}
        onSaveAccountSettings={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.getByRole('combobox', { name: '检查新邮件频率' }).textContent).toContain('每 1 分钟');
    await pick('检查新邮件频率', '每 15 分钟');
    expect(onAccountChange).toHaveBeenCalledWith(expect.objectContaining({ sync_mode: '15min' }));

    await pick('认证方式', 'OAuth2 Token');
    expect(onAccountChange).toHaveBeenCalledWith(expect.objectContaining({ auth_type: 'oauth2' }));

    await pick('收信协议', 'POP3');
    expect(onProtocolChange).toHaveBeenCalledWith('pop3');
    expect(document.querySelectorAll('select')).toHaveLength(0);
  });
});
