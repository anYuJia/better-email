import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Account } from '../../../app/types';
import ProviderSettingsPage from './ProviderSettingsPage';

const account = {
  id: 1,
  email: 'demo@gmail.com',
  display_name: 'Demo',
  provider: 'gmail',
  imap_host: 'imap.gmail.com:993',
  smtp_host: 'smtp.gmail.com:587',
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
} as Account;

afterEach(cleanup);

describe('ProviderSettingsPage advanced form layout', () => {
  it('keeps the standard provider form balanced: paired receiving fields, full-width SMTP field', () => {
    const { container } = render(
      <ProviderSettingsPage accountForm={account} onAccountFormChange={vi.fn()} onApplyProviderPreset={vi.fn()} />,
    );
    // Base UI Select renders human labels from the item registry, never raw ids.
    expect(screen.getByRole('combobox', { name: '服务商' }).textContent).toContain('Gmail');
    fireEvent.click(screen.getByRole('button', { name: /高级服务器设置/ }));
    expect(screen.getByRole('combobox', { name: '收信协议' }).textContent).toContain('IMAP');
    const smtpInput = screen.getByDisplayValue('smtp.gmail.com:587');
    const smtpField = smtpInput.closest('.st-field');
    expect(smtpField?.classList.contains('st-field-wide')).toBe(true);
    expect(smtpField?.parentElement?.querySelectorAll(':scope > .st-field-wide')).toHaveLength(1);
    expect(container.querySelector('.settings-provider-server-advanced .st-field-grid')).not.toBeNull();
  });

  it('applies a provider preset from the Base UI select list', async () => {
    const onApply = vi.fn();
    render(
      <ProviderSettingsPage accountForm={account} onAccountFormChange={vi.fn()} onApplyProviderPreset={onApply} />,
    );
    fireEvent.click(screen.getByRole('combobox', { name: '服务商' }));
    const outlook = await screen.findByRole('option', { name: 'Outlook' });
    fireEvent.pointerEnter(outlook, { pointerType: 'mouse' });
    fireEvent.pointerDown(outlook, { pointerType: 'mouse' });
    fireEvent.mouseUp(outlook);
    fireEvent.click(outlook);
    await waitFor(() => expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'outlook', provider: 'outlook' }),
    ));
  });
});
