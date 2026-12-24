import { describe, expect, it } from 'vitest';
import type { OutboxItem } from './types';
import {
  addVipSenderEntry,
  canCancelOutboxItem,
  getAccountNotificationMode,
  isListSort,
  isValidVipSenderEntry,
  outboxStatusLabel,
  outboxTimingLabel,
  removeVipSenderEntry,
  setAccountNotificationMode,
  toggleAccountNotificationList,
  vipSenderEntries,
} from './appConfig';

function archivePendingItem(): OutboxItem {
  return {
    id: 1,
    message_id: 9,
    recipients: 'friend@example.com',
    subject: 'Remote archive',
    status: 'sent_remote_pending',
    attempts: 1,
    last_error: 'SMTP 已发送；远端已发送留档失败',
    queued_at: '2026-07-10T10:00:00+08:00',
    next_attempt_at: '2026-07-10T10:05:00+08:00',
  };
}

describe('outbox remote archive state', () => {
  it('labels remote archive retries separately from SMTP failures', () => {
    expect(outboxStatusLabel('sent_remote_pending')).toBe('已发送 · 副本待重试');
    expect(outboxTimingLabel(archivePendingItem())).toContain('重试保存已发送副本');
  });

  it('does not allow cancelling after SMTP delivery succeeded', () => {
    expect(canCancelOutboxItem('sent_remote_pending')).toBe(false);
    expect(canCancelOutboxItem('queued')).toBe(true);
  });
});

describe('message list sorting', () => {
  it('accepts only the supported persisted sort modes', () => {
    expect(isListSort('newest')).toBe(true);
    expect(isListSort('oldest')).toBe(true);
    expect(isListSort('sender')).toBe(true);
    expect(isListSort('subject')).toBe(true);
    expect(isListSort('received_at desc')).toBe(false);
    expect(isListSort('')).toBe(false);
    expect(isListSort(null)).toBe(false);
  });
});

describe('account notification routing helpers', () => {
  it('sets one explicit notification mode per account', () => {
    const base = {
      quietHoursEnabled: false,
      quietStart: '22:00',
      quietEnd: '08:00',
      vipOnly: false,
      vipSenders: '',
      mutedAccounts: 'archive@example.com',
      priorityAccounts: 'work@example.com',
    };

    const muted = setAccountNotificationMode(base, 'WORK@example.com', 'muted');
    expect(getAccountNotificationMode(muted, 'work@example.com')).toBe('muted');
    expect(muted.priorityAccounts).toBe('');
    expect(muted.mutedAccounts.split('\n')).toEqual(['archive@example.com', 'work@example.com']);

    const priority = setAccountNotificationMode(muted, 'archive@example.com', 'priority');
    expect(getAccountNotificationMode(priority, 'archive@example.com')).toBe('priority');
    expect(priority.mutedAccounts).toBe('work@example.com');
    expect(priority.priorityAccounts).toBe('archive@example.com');

    const normal = setAccountNotificationMode(priority, 'work@example.com', 'normal');
    expect(getAccountNotificationMode(normal, 'work@example.com')).toBe('normal');
    expect(normal.mutedAccounts).toBe('');
  });

  it('keeps legacy toggle controls mutually exclusive', () => {
    const policy = {
      quietHoursEnabled: false,
      quietStart: '22:00',
      quietEnd: '08:00',
      vipOnly: false,
      vipSenders: '',
      mutedAccounts: '',
      priorityAccounts: 'work@example.com',
    };

    const next = toggleAccountNotificationList(policy, 'mutedAccounts', 'work@example.com');
    expect(getAccountNotificationMode(next, 'work@example.com')).toBe('muted');
    expect(next.priorityAccounts).toBe('');
  });
});

describe('VIP sender list helpers', () => {
  const vipList = 'ada@example.com\n@customer.com';

  it('parses email and domain entries', () => {
    expect(vipSenderEntries(vipList)).toEqual(['ada@example.com', '@customer.com']);
    expect(vipSenderEntries(' a@b.com ,B@c.com；\n')).toEqual(['a@b.com', 'b@c.com']);
    expect(vipSenderEntries('')).toEqual([]);
  });

  it('appends a new entry and keeps the storage format stable', () => {
    const next = addVipSenderEntry(vipList, 'Zhang@Example.com');
    expect(vipSenderEntries(next)).toEqual([
      'ada@example.com',
      '@customer.com',
      'zhang@example.com',
    ]);
    expect(next.split('\n')).toEqual(['ada@example.com', '@customer.com', 'zhang@example.com']);
  });

  it('does not duplicate existing entries', () => {
    expect(addVipSenderEntry(vipList, 'ADA@example.com')).toBe(vipList);
    expect(addVipSenderEntry(vipList, '')).toBe(vipList);
  });

  it('removes an entry by normalized value', () => {
    const next = removeVipSenderEntry(vipList, '@CUSTOMER.COM');
    expect(vipSenderEntries(next)).toEqual(['ada@example.com']);
  });

  it('accepts only email addresses or @domain entries', () => {
    expect(isValidVipSenderEntry('ada@example.com')).toBe(true);
    expect(isValidVipSenderEntry('@customer.com')).toBe(true);
    expect(isValidVipSenderEntry('@customer.com.cn')).toBe(true);
    expect(isValidVipSenderEntry('ada+tag@example.com')).toBe(true);
    expect(isValidVipSenderEntry('not-an-email')).toBe(false);
    expect(isValidVipSenderEntry('a b@example.com')).toBe(false);
    expect(isValidVipSenderEntry('@bad domain.com')).toBe(false);
    expect(isValidVipSenderEntry('')).toBe(false);
  });
});
