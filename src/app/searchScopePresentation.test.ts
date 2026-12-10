import { describe, expect, it } from 'vitest';
import { describeMailboxSearchView } from './searchScopePresentation';

describe('mailbox search scope presentation', () => {
  it('reports both the mailbox and folder for a folder search', () => {
    expect(describeMailboxSearchView('folder', 'work@example.com', 1, '合同', '收件箱')).toEqual({
      currentViewLabel: '收件箱', searchResultScope: 'work@example.com · 收件箱', searchingAllAccounts: false, showAccountSource: false,
    });
    expect(describeMailboxSearchView('folder', 'work@example.com', 'all', '合同', '收件箱').searchResultScope)
      .toBe('统一邮箱 · 收件箱');
  });

  it('distinguishes a missing active account from an inactive search', () => {
    expect(describeMailboxSearchView('account', null, 1, '合同').searchResultScope).toBe('全部已同步邮箱');
    expect(describeMailboxSearchView('account', null, 1, '合同').showAccountSource).toBe(true);
    expect(describeMailboxSearchView('all', 'work@example.com', 1, ' ').searchResultScope).toBeUndefined();
  });
});
