import { searchScopeOptions } from './uiConfig';
import type { SearchScope } from './types';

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
