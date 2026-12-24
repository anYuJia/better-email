import { searchScopeOptions } from './uiConfig';
import type { AccountScope, SearchScope } from './types';

export function describeSearchScope(scope: SearchScope, accountEmail?: string | null) {
  const email = accountEmail?.trim();
  const effectiveScope = scope === 'account' && accountEmail !== undefined && !email ? 'all' : scope;
  const option = searchScopeOptions.find(({ id }) => id === effectiveScope) ?? searchScopeOptions[0];
  const label = effectiveScope === 'account' && email ? email
    : effectiveScope === 'all' && accountEmail !== undefined ? '全部已同步邮箱' : option.label;
  const options = accountEmail !== undefined && !email
    ? searchScopeOptions.filter(({ id }) => id !== 'account') : searchScopeOptions;
  return { effectiveScope, label, options };
}

export function describeMailboxSearchView(
  scope: SearchScope, email: string | null, accountScope: AccountScope, query: string, folderName?: string,
) {
  const currentViewLabel = folderName ?? '邮件';
  const { effectiveScope, label } = describeSearchScope(scope, email);
  const hasQuery = Boolean(query.trim());
  const searchingAllAccounts = hasQuery && effectiveScope === 'all';
  const searchResultScope = !hasQuery ? undefined : effectiveScope !== 'folder' ? label
    : `${accountScope === 'all' ? '统一邮箱' : email ?? '当前账号'} · ${currentViewLabel}`;
  return { currentViewLabel, searchResultScope, searchingAllAccounts, showAccountSource: accountScope === 'all' || searchingAllAccounts };
}
