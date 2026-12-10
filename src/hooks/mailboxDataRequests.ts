import type {
  AccountScope,
  FilterMode,
  Folder,
  ImapMailboxState,
  ListSort,
  SearchScope,
} from '../app/types';
import { flowInfo, flowWarn } from '../app/logger';

export type MailboxRequestArgs = {
  accountId: number | null;
  folderId: number | null;
  query: string | null;
  filter: FilterMode;
  sort: ListSort;
  limit: number;
  offset?: number;
};

export type MailboxRequests = {
  messages: MailboxRequestArgs;
  threads: MailboxRequestArgs;
};

export type MailboxCountRequestArgs = Pick<MailboxRequestArgs, 'accountId' | 'folderId' | 'query' | 'filter'>;

export function mailboxFlowLog(event: string, details: Record<string, unknown> = {}) {
  flowInfo('mailbox-flow', event, details);
}

export function mailboxFlowWarn(event: string, details: Record<string, unknown> = {}) {
  flowWarn('mailbox-flow', event, details);
}

export function accountScopeForMailboxSearch(
  scope: AccountScope,
  currentAccountId: number | null,
  searchScope: SearchScope,
  query: string,
): AccountScope {
  if (!query.trim()) return scope;
  if (searchScope === 'all') return 'all';
  if (searchScope === 'account') return currentAccountId ?? 'all';
  return scope;
}

export function buildMailboxRequests(
  scope: AccountScope,
  currentAccountId: number | null,
  folderId: number,
  searchScope: SearchScope,
  query: string,
  filter: FilterMode,
  sort: ListSort,
  limit: number,
  offset = 0,
): MailboxRequests {
  const trimmedQuery = query.trim();
  const effectiveSearchScope = trimmedQuery ? searchScope : 'folder';
  const scopedAccount = accountScopeForMailboxSearch(scope, currentAccountId, effectiveSearchScope, trimmedQuery);
  const accountId = scopedAccount === 'all' ? null : scopedAccount;
  const scopedFolderId = effectiveSearchScope === 'folder' ? folderId : null;
  const common = {
    accountId,
    folderId: scopedFolderId,
    query: trimmedQuery || null,
    filter,
    sort,
  };
  const page = offset > 0 ? { offset } : {};
  return {
    messages: {
      ...common,
      limit: limit + 1,
      ...page,
    },
    threads: {
      ...common,
      limit: 80,
    },
  };
}

/** Builds the unpaged scope shared by the exact result-count query. */
export function buildMailboxCountRequest(
  scope: AccountScope,
  currentAccountId: number | null,
  folderId: number,
  searchScope: SearchScope,
  query: string,
  filter: FilterMode,
): MailboxCountRequestArgs {
  const { sort: _sort, limit: _limit, offset: _offset, ...countRequest } = buildMailboxRequests(
    scope,
    currentAccountId,
    folderId,
    searchScope,
    query,
    filter,
    'newest',
    1,
  ).messages;
  return countRequest;
}

export function checkHistoryIncomplete(
  folderId: number | null,
  accountScope: AccountScope,
  currentAccountId: number | null,
  folders: Folder[],
  imapMailboxes: ImapMailboxState[]
): boolean {
  if (!imapMailboxes || imapMailboxes.length === 0) return false;
  const folder = folders.find((f) => f.id === folderId);
  const targetAccountId = accountScope === 'all' ? null : currentAccountId;
  const scopeMailboxes = targetAccountId
    ? imapMailboxes.filter((m) => m.account_id === targetAccountId)
    : imapMailboxes;

  if (folder) {
    if (folder.is_virtual) {
      return scopeMailboxes.some((m) => m.local_role === folder.role && !m.history_complete);
    } else {
      return scopeMailboxes.some((m) => m.local_folder_id === folder.id && !m.history_complete);
    }
  }
  return scopeMailboxes.some((m) => !m.history_complete);
}
