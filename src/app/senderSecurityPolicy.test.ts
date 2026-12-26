import { describe, expect, it } from 'vitest';
import { isExternalSender, resolveSenderSecurityFlags } from './senderSecurityPolicy';
import type { Account } from './types';

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 1,
    email: 'ada@example.com',
    display_name: 'Ada',
    provider: 'Custom',
    imap_host: 'imap.example.com:993',
    smtp_host: 'smtp.example.com:587',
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
    onboarding_completed: true,
    is_default: true,
    ...overrides,
  };
}

describe('isExternalSender', () => {
  it('treats a different domain (case/whitespace insensitive) as external', () => {
    expect(isExternalSender('ada@Example.com', '  OTHER.org ')).toBe(true);
    expect(isExternalSender('ada@example.com', ' EXAMPLE.COM ')).toBe(false);
  });

  it('does not flag missing or empty domains', () => {
    expect(isExternalSender(undefined, 'other.org')).toBe(false);
    expect(isExternalSender('not-an-email', 'other.org')).toBe(false);
    expect(isExternalSender('ada@example.com', '')).toBe(false);
  });
});

describe('resolveSenderSecurityFlags', () => {
  it('warns about remote images only when the sender is untrusted', () => {
    const warnings = ['邮件包含远程图片'];
    expect(resolveSenderSecurityFlags({
      account: makeAccount(), senderDomain: 'example.com', senderTrusted: false, securityWarnings: warnings,
    }).hasRemoteImageWarning).toBe(true);
    expect(resolveSenderSecurityFlags({
      account: makeAccount(), senderDomain: 'example.com', senderTrusted: true, securityWarnings: warnings,
    }).hasRemoteImageWarning).toBe(false);
    expect(resolveSenderSecurityFlags({
      account: makeAccount(), senderDomain: 'example.com', senderTrusted: false, securityWarnings: ['其他提示'],
    }).hasRemoteImageWarning).toBe(false);
  });

  it('blocks external senders before warning about them', () => {
    const account = makeAccount({ block_external_mailboxes: true, warn_external_senders: true });
    const blocked = resolveSenderSecurityFlags({
      account, senderDomain: 'other.org', senderTrusted: false, securityWarnings: [],
    });
    expect(blocked.senderIsExternal).toBe(true);
    expect(blocked.externalBlocked).toBe(true);
    expect(blocked.warnExternalSender).toBe(false);
  });

  it('warns about external senders when not blocked, and stays quiet for own domain', () => {
    const account = makeAccount({ block_external_mailboxes: false, warn_external_senders: true });
    const warned = resolveSenderSecurityFlags({
      account, senderDomain: 'other.org', senderTrusted: false, securityWarnings: [],
    });
    expect(warned.externalBlocked).toBe(false);
    expect(warned.warnExternalSender).toBe(true);
    const own = resolveSenderSecurityFlags({
      account, senderDomain: 'example.com', senderTrusted: false, securityWarnings: [],
    });
    expect(own.senderIsExternal).toBe(false);
    expect(own.warnExternalSender).toBe(false);
  });

  it('defaults HTTPS interception to on unless the account disables it', () => {
    expect(resolveSenderSecurityFlags({
      account: makeAccount(), senderDomain: 'example.com', senderTrusted: false, securityWarnings: [],
    }).interceptsHttps).toBe(true);
    expect(resolveSenderSecurityFlags({
      account: makeAccount({ intercept_https_links: false }), senderDomain: 'example.com', senderTrusted: false, securityWarnings: [],
    }).interceptsHttps).toBe(false);
    expect(resolveSenderSecurityFlags({
      account: null, senderDomain: 'example.com', senderTrusted: false, securityWarnings: [],
    }).interceptsHttps).toBe(true);
  });
});
