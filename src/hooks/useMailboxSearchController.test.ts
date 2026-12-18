import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { FormEvent } from 'react';
import useMailboxSearchController, { type MailboxSearchLoaders } from './useMailboxSearchController';
import {
  listSortStorageKey,
  loadListSort,
  messagePageSize,
  savedSearchesStorageKey,
} from '../app/appConfig';
import type {
  Account,
  Folder,
  ImapMailboxState,
  MessageSummary,
  SavedSearch,
} from '../app/types';

vi.mock('../tauriBridge', () => ({
  getCurrentWindow: () => ({
    setBadgeCount: async () => undefined,
    setBadgeLabel: async () => undefined,
    onDragDropEvent: async () => () => undefined,
  }),
  invoke: vi.fn(),
}));

const account: Account = {
  id: 7,
  email: 'demo@better-email.local',
  display_name: 'Demo',
  provider: 'custom',
  imap_host: 'imap.example.com',
  smtp_host: 'smtp.example.com',
  incoming_protocol: 'imap',
  auth_type: 'plain',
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
};

const folders: Folder[] = [
  { id: 101, account_id: 7, name: '收件箱', role: 'inbox', unread_count: 2, is_virtual: false },
];

const incompleteMailbox: ImapMailboxState = {
  id: 1,
  account_id: 7,
  account_email: 'demo@better-email.local',
  remote_name: 'INBOX',
  delimiter: '/',
  attributes: '\\HasNoChildren',
  local_role: 'inbox',
  local_folder_id: 101,
  local_folder_name: '收件箱',
  uid_validity: '1',
  highest_uid: 100,
  lowest_uid: 1,
  history_complete: false,
  history_last_sync_at: '',
  last_seen_at: '',
  last_sync_at: '',
};

function createLoaders() {
  const loadMessagesWithVisibleFallback = vi.fn<MailboxSearchLoaders['loadMessagesWithVisibleFallback']>(async (...args) => {
    void args;
    return [];
  });
  const loadMessages = vi.fn(async (): Promise<MessageSummary[]> => []);
  const loadThreads = vi.fn(async () => []);
  const invalidateThreads = vi.fn();
  Object.assign(loadThreads, { invalidate: invalidateThreads });
  const loadMeta = vi.fn(async () => ({ folderId: 101, folders }));
  const syncImapHistoryPage = vi.fn(async () => ({
    id: 1,
    started_at: '',
    finished_at: '',
    status: 'ok',
    scanned_folders: 1,
    imported_messages: 2,
    new_messages: 2,
    new_message_ids: [],
    message: '同步完成',
  }));
  const loadersRef: { current: MailboxSearchLoaders | null } = {
    current: {
      loadMessagesWithVisibleFallback,
      loadMessages,
      loadThreads,
      loadMeta,
      syncImapHistoryPage,
    },
  };
  return {
    loadMessagesWithVisibleFallback,
    loadMessages,
    loadThreads,
    invalidateThreads,
    loadMeta,
    syncImapHistoryPage,
    loadersRef,
  };
}

function renderController({
  accountScope = 'all',
  folderId = 101,
  imapMailboxes = [],
  messages = [],
  mailboxRefreshRefValue = 1,
}: {
  accountScope?: Account['id'] | 'all';
  folderId?: number | null;
  imapMailboxes?: ImapMailboxState[];
  messages?: MessageSummary[];
  mailboxRefreshRefValue?: number;
} = {}) {
  const loaders = createLoaders();
  const setStatus = vi.fn();
  const setActiveThread = vi.fn();
  const setThreadMessages = vi.fn();
  // 稳定引用：搜索控制器会自增 mailboxRefreshRef，若在 render 回调内联创建，
  // 每次重渲染都会重置为初值，掩盖刷新 token 语义。
  const mailboxRefreshRef: { current: number } = { current: mailboxRefreshRefValue };
  const utils = renderHook(() => useMailboxSearchController({
    account,
    accountScope,
    folderId,
    folders,
    imapMailboxes,
    messages,
    mailboxRefreshRef,
    loadersRef: loaders.loadersRef,
    setActiveThread,
    setThreadMessages,
    setStatus,
  }));
  return {
    ...utils,
    ...loaders,
    mailboxRefreshRef,
    setStatus,
    setActiveThread,
    setThreadMessages,
  };
}

describe('useMailboxSearchController', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it('starts with a clean mailbox search state', () => {
    const { result } = renderController();
    expect(result.current.queryDraft).toBe('');
    expect(result.current.appliedQuery).toBe('');
    expect(result.current.searchScope).toBe('folder');
    expect(result.current.filter).toBe('all');
    expect(result.current.listMode).toBe('messages');
    expect(result.current.listSort).toBe(loadListSort());
    expect(result.current.savedSearches).toEqual([]);
    expect(result.current.messageLimit).toBe(messagePageSize);
    expect(result.current.hasMoreMessages).toBe(false);
    expect(result.current.loadMoreStatus).toBeNull();
  });

  it('restores list sort and saved searches from storage', () => {
    window.localStorage.setItem(listSortStorageKey, 'sender');
    window.localStorage.setItem(savedSearchesStorageKey, JSON.stringify([
      { id: 's1', name: '发票', query: 'invoice', filter: 'all', scope: 'all' },
    ]));
    const { result } = renderController();
    expect(result.current.listSort).toBe('sender');
    expect(result.current.savedSearches).toEqual([
      { id: 's1', name: '发票', query: 'invoice', filter: 'all', scope: 'all' },
    ]);
  });

  it('persists list sort and saved searches changes', () => {
    const { result } = renderController();
    act(() => result.current.setListSort('oldest'));
    expect(window.localStorage.getItem(listSortStorageKey)).toBe('oldest');
    act(() => result.current.setSavedSearches([{
      id: 's1', name: '发票', query: 'invoice', filter: 'all', scope: 'all',
    } as SavedSearch]));
    expect(JSON.parse(window.localStorage.getItem(savedSearchesStorageKey) ?? '[]')).toEqual([
      { id: 's1', name: '发票', query: 'invoice', filter: 'all', scope: 'all' },
    ]);
  });

  it('runSearch applies the draft once and submits it in the current scope', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus } = renderController();
    const event = { preventDefault: vi.fn() } as unknown as FormEvent;
    act(() => result.current.handleQueryChange('invoice'));
    expect(result.current.queryDraft).toBe('invoice');
    expect(result.current.appliedQuery).toBe('');
    expect(loadMessagesWithVisibleFallback).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.runSearch(event);
    });
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(result.current.appliedQuery).toBe('invoice');
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledTimes(1);
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledWith(
      101, 'invoice', 'all', 'all', 2, folders, messagePageSize, 'folder', false,
    );
    expect(setStatus).toHaveBeenCalledWith('已搜索：invoice');
  });

  it('changeSearchScope reloads with the new scope and resets the list view', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus, setActiveThread, setThreadMessages } = renderController();
    await act(async () => {
      await result.current.changeSearchScope('account');
    });
    expect(result.current.searchScope).toBe('account');
    expect(result.current.listMode).toBe('messages');
    expect(setActiveThread).toHaveBeenCalledWith(null);
    expect(setThreadMessages).toHaveBeenCalledWith([]);
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledWith(
      101, '', 'all', 'all', 2, folders, messagePageSize, 'account', false,
    );
    expect(setStatus).toHaveBeenCalledWith('搜索范围已切换为：demo@better-email.local');
  });

  it('does not announce an older search scope after a newer result is ready', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus } = renderController();
    let finishOld!: (messages: MessageSummary[]) => void;
    loadMessagesWithVisibleFallback.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
    let old!: Promise<void>;
    act(() => { old = result.current.changeSearchScope('account'); });
    await act(async () => { await result.current.changeSearchScope('all'); });
    await act(async () => { finishOld([]); await old; });
    expect(result.current.searchScope).toBe('all');
    expect(setStatus.mock.calls).toEqual([['搜索范围已切换为：全部已同步邮箱']]);
  });

  it('ignores an old scope failure after a newer search succeeds', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus } = renderController();
    let failOld!: (error: Error) => void;
    loadMessagesWithVisibleFallback.mockImplementationOnce(() => new Promise((_, reject) => { failOld = reject; }));
    act(() => { result.current.handleSearchScopeChange('account'); });
    await act(async () => { await result.current.changeSearchScope('all'); });
    await act(async () => { failOld(new Error('旧请求失败')); });
    expect(setStatus.mock.calls).toEqual([['搜索范围已切换为：全部已同步邮箱']]);
  });

  it('does not restore focus or show a status from a stale search shortcut', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus, mailboxRefreshRef } = renderController();
    const focus = vi.fn();
    const setSelectionRange = vi.fn();
    result.current.searchInputRef.current = { focus, setSelectionRange } as unknown as HTMLInputElement;
    let resolve!: (messages: MessageSummary[]) => void;
    loadMessagesWithVisibleFallback.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    let pending!: Promise<void>;
    act(() => { pending = result.current.applySearchShortcut('from:'); });
    // Navigating to another folder advances the same generation used by the list.
    mailboxRefreshRef.current += 1;
    await act(async () => { resolve([]); await pending; });
    expect(focus).not.toHaveBeenCalled();
    expect(setSelectionRange).not.toHaveBeenCalled();
    expect(setStatus).not.toHaveBeenCalled();
  });

  it('still exposes an error from the active search', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus } = renderController();
    loadMessagesWithVisibleFallback.mockRejectedValueOnce(new Error('收件箱读取失败'));
    await act(async () => { result.current.handleSearchScopeChange('account'); });
    expect(setStatus).toHaveBeenCalledWith('Error: 收件箱读取失败');
  });

  it('applySearchShortcut appends a colon shortcut and focuses the input', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus } = renderController();
    act(() => result.current.setQuery('安全'));
    const fakeInput = { focus: vi.fn(), setSelectionRange: vi.fn() } as unknown as HTMLInputElement;
    act(() => {
      result.current.searchInputRef.current = fakeInput;
    });
    await act(async () => {
      await result.current.applySearchShortcut('from:');
    });
    expect(result.current.queryDraft).toBe('安全 from:');
    expect(result.current.appliedQuery).toBe('安全 from:');
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledWith(
      101, '安全 from:', 'all', 'all', 2, folders, messagePageSize, 'folder', false,
    );
    expect(fakeInput.focus).toHaveBeenCalled();
    expect(fakeInput.setSelectionRange).toHaveBeenCalledWith('安全 from:'.length, '安全 from:'.length);
    expect(setStatus).toHaveBeenCalledWith('已插入搜索条件：from:');
  });

  it('applySearchShortcut replaces the query for a plain shortcut', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus } = renderController();
    await act(async () => {
      await result.current.applySearchShortcut('invoice');
    });
    expect(result.current.queryDraft).toBe('invoice');
    expect(result.current.appliedQuery).toBe('invoice');
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledWith(
      101, 'invoice', 'all', 'all', 2, folders, messagePageSize, 'folder', false,
    );
    expect(setStatus).toHaveBeenCalledWith('已搜索：invoice');
  });

  it('clearSearchAndFilter resets query filter and scope before reloading', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus } = renderController();
    const searchInput = { focus: vi.fn() } as unknown as HTMLInputElement;
    act(() => {
      result.current.setQuery('invoice');
      result.current.setFilter('unread');
      result.current.setSearchScope('all');
      result.current.setListMode('threads');
      result.current.searchInputRef.current = searchInput;
    });
    await act(async () => {
      result.current.handleClearSearchAndFilter();
    });
    expect(result.current.queryDraft).toBe('');
    expect(result.current.appliedQuery).toBe('');
    expect(result.current.filter).toBe('all');
    expect(result.current.searchScope).toBe('folder');
    expect(result.current.listMode).toBe('threads');
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledWith(
      101, '', 'all', 'all', 3, folders, messagePageSize, 'folder', true,
    );
    expect(searchInput.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(setStatus).toHaveBeenCalledWith('已清空搜索和筛选');
  });

  it('clears just the search and keeps the current filter and conversation mode', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus } = renderController();
    act(() => {
      result.current.setQuery('invoice');
      result.current.setFilter('starred');
      result.current.setListMode('threads');
    });
    await act(async () => {
      result.current.handleClearSearch();
    });
    expect(result.current.appliedQuery).toBe('');
    expect(result.current.filter).toBe('starred');
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledWith(
      101, '', 'starred', 'all', 3, folders, messagePageSize, 'folder', true,
    );
    expect(setStatus).toHaveBeenCalledWith('已清空搜索，保留当前筛选');
  });

  it('loadMoreMessages grows the limit and reports the visible count', async () => {
    const { result, loadMessagesWithVisibleFallback, setStatus } = renderController();
    loadMessagesWithVisibleFallback.mockResolvedValue([{ id: 1 } as MessageSummary]);
    await act(async () => {
      await result.current.loadMoreMessages();
    });
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledWith(
      101, '', 'all', 'all', 1, folders, messagePageSize, 'folder', false, undefined, 0,
    );
    expect(setStatus).toHaveBeenCalledWith('已加载 1 封邮件');
    expect(result.current.loadMoreStatus).toBeNull();
  });

  it('loadAllMessages requests the complete local result set for bulk selection', async () => {
    const { result, loadMessagesWithVisibleFallback } = renderController();
    loadMessagesWithVisibleFallback.mockResolvedValue([
      { id: 1 } as MessageSummary,
      { id: 2 } as MessageSummary,
    ]);

    await act(async () => {
      await result.current.loadAllMessages();
    });

    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledWith(
      101, '', 'all', 'all', 1, folders, 199, 'folder', false, undefined, 0, true,
    );
    expect(result.current.loadMoreStatus).toBeNull();
  });

  it('loadAllMessages collects every stable page without relying on React rerenders', async () => {
    const { result, loadMessagesWithVisibleFallback } = renderController();
    const allMessages = Array.from({ length: 500 }, (_, id) => ({ id } as MessageSummary));
    loadMessagesWithVisibleFallback.mockImplementation(async (...args: unknown[]) => {
      const offset = Number(args[10] ?? 0);
      return allMessages.slice(offset, offset + 199);
    });

    let loaded: MessageSummary[] = [];
    await act(async () => {
      loaded = await result.current.loadAllMessages();
    });

    expect(loaded).toHaveLength(500);
    expect(new Set(loaded.map((message) => message.id)).size).toBe(500);
    expect(loadMessagesWithVisibleFallback.mock.calls.map((call) => call[10])).toEqual([
      0, 199, 398, 500,
    ]);
  });

  it('shares one complete paging request for concurrent full selections', async () => {
    const { result, loadMessagesWithVisibleFallback } = renderController();
    let resolveFirst: ((value: MessageSummary[]) => void) | null = null;
    loadMessagesWithVisibleFallback.mockImplementation((...args: unknown[]) => {
      const offset = Number(args[10] ?? 0);
      if (offset === 0 && !resolveFirst) {
        return new Promise((resolve) => { resolveFirst = resolve; });
      }
      return Promise.resolve(offset === 0
        ? [{ id: 1 } as MessageSummary]
        : []);
    });

    let first: Promise<MessageSummary[]> | null = null;
    let second: Promise<MessageSummary[]> | null = null;
    act(() => {
      first = result.current.loadAllMessages();
      second = result.current.loadAllMessages();
    });
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveFirst?.([{ id: 1 } as MessageSummary]);
      await Promise.all([first!, second!]);
    });
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledTimes(2);
    expect(await first!).toEqual([{ id: 1 }]);
    expect(await second!).toEqual([{ id: 1 }]);
  });

  it('loads all pages independently while normal load-more is busy', async () => {
    const { result, loadMessagesWithVisibleFallback } = renderController();
    let resolveLoadMore: ((value: MessageSummary[]) => void) | null = null;
    let invocation = 0;
    loadMessagesWithVisibleFallback.mockImplementation((...args: unknown[]) => {
      invocation += 1;
      if (invocation === 1) {
        return new Promise((resolve) => { resolveLoadMore = resolve; });
      }
      const offset = Number(args[10] ?? 0);
      return Promise.resolve(offset === 0
        ? Array.from({ length: 199 }, (_, id) => ({ id } as MessageSummary))
        : offset === 199
          ? [{ id: 199 } as MessageSummary]
          : []);
    });

    let loadMore: Promise<MessageSummary[]> | null = null;
    let loadAll: Promise<MessageSummary[]> | null = null;
    act(() => {
      loadMore = result.current.loadMoreMessages();
      loadAll = result.current.loadAllMessages();
    });
    let all: MessageSummary[] = [];
    await act(async () => {
      all = await loadAll!;
    });
    expect(all).toHaveLength(200);
    expect(loadMessagesWithVisibleFallback.mock.calls.map((call) => call[10])).toEqual([0, 0, 199, 200]);
    await act(async () => {
      resolveLoadMore?.([]);
      await loadMore;
    });
  });

  it('loadMoreMessages ignores concurrent invocations', async () => {
    const { result, loadMessagesWithVisibleFallback } = renderController();
    let resolveFirst: ((value: MessageSummary[]) => void) | null = null;
    loadMessagesWithVisibleFallback.mockImplementation(() => new Promise((resolve) => {
      resolveFirst = resolve;
    }));
    let first: Promise<MessageSummary[]> | null = null;
    act(() => {
      first = result.current.loadMoreMessages();
    });
    await act(async () => {
      await result.current.loadMoreMessages();
    });
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveFirst?.([{ id: 1 } as MessageSummary]);
      await first;
    });
    expect(loadMessagesWithVisibleFallback).toHaveBeenCalledTimes(1);
  });

  it('loadMoreMessages pulls server history when the local cache is exhausted', async () => {
    const { result, loadMessagesWithVisibleFallback, syncImapHistoryPage, loadMeta, setStatus } = renderController({
      imapMailboxes: [incompleteMailbox],
      messages: [{ id: 1 } as MessageSummary, { id: 2 } as MessageSummary],
    });
    loadMessagesWithVisibleFallback.mockResolvedValueOnce([{ id: 1 } as MessageSummary]);
    loadMessagesWithVisibleFallback.mockResolvedValueOnce([{ id: 3 } as MessageSummary]);
    await act(async () => {
      await result.current.loadMoreMessages();
    });
    expect(syncImapHistoryPage).toHaveBeenCalledWith(7);
    expect(loadMeta).toHaveBeenCalledWith(101, 'all', { mode: 'mailbox' });
    expect(loadMessagesWithVisibleFallback).toHaveBeenLastCalledWith(
      101, '', 'all', 'all', 1, folders, messagePageSize, 'folder', false, undefined, 2,
    );
    expect(setStatus).toHaveBeenCalledWith('同步完成 · 已显示 1 封邮件');
  });

  it('runSavedSearch applies the saved query filter and scope', async () => {
    const { result, loadMessages, setStatus } = renderController();
    const savedSearch: SavedSearch = { id: 's1', name: '发票', query: 'invoice', filter: 'starred', scope: 'all' };
    await act(async () => {
      await result.current.runSavedSearch(savedSearch);
    });
    expect(result.current.queryDraft).toBe('invoice');
    expect(result.current.appliedQuery).toBe('invoice');
    expect(result.current.filter).toBe('starred');
    expect(result.current.searchScope).toBe('all');
    expect(result.current.listMode).toBe('messages');
    expect(loadMessages).toHaveBeenCalledWith(
      101, 'invoice', 'starred', 'all', 2, messagePageSize, 'all', false,
    );
    expect(setStatus).toHaveBeenCalledWith('已运行保存搜索：发票');
  });

  it('saveCurrentSearch rejects an empty query', () => {
    const { result, setStatus } = renderController();
    act(() => result.current.saveCurrentSearch('', 'all', 'folder'));
    expect(setStatus).toHaveBeenCalledWith('请输入搜索条件后再保存');
    expect(result.current.savedSearches).toEqual([]);
  });

  it('saveCurrentSearch dedupes by name and by identical query filter and scope', () => {
    const { result, setStatus } = renderController();
    act(() => {
      result.current.setQuery('invoice');
      result.current.setFilter('starred');
      result.current.setSearchScope('all');
      result.current.setSavedSearchName('发票');
    });
    act(() => result.current.saveCurrentSearch('invoice', 'starred', 'all'));
    act(() => {
      result.current.setSavedSearchName('发票');
      result.current.saveCurrentSearch('invoice', 'starred', 'all');
    });
    act(() => {
      result.current.setSavedSearchName('');
      result.current.saveCurrentSearch('invoice', 'starred', 'all');
    });
    expect(result.current.savedSearches).toHaveLength(1);
    expect(result.current.savedSearches[0]).toMatchObject({
      name: 'invoice', query: 'invoice', filter: 'starred', scope: 'all',
    });
    expect(result.current.savedSearches[0].id).toBeTypeOf('string');
    expect(result.current.savedSearchName).toBe('');
    expect(setStatus).toHaveBeenLastCalledWith('已保存搜索：invoice');
  });

  it('deleteSavedSearch removes the saved search by id', () => {
    const { result } = renderController();
    act(() => {
      result.current.setSavedSearches([
        { id: 's1', name: '发票', query: 'invoice', filter: 'all', scope: 'all' },
        { id: 's2', name: '行程', query: 'travel', filter: 'all', scope: 'account' },
      ]);
    });
    act(() => result.current.deleteSavedSearch({ id: 's1', name: '发票', query: 'invoice', filter: 'all', scope: 'all' }));
    expect(result.current.savedSearches.map((item) => item.id)).toEqual(['s2']);
  });

  it('handleQueryChange only updates the draft and never invokes a loader', () => {
    const { result, loadMessagesWithVisibleFallback } = renderController();
    act(() => {
      result.current.setQuery('existing');
    });
    loadMessagesWithVisibleFallback.mockClear();
    act(() => {
      result.current.handleQueryChange('i');
      result.current.handleQueryChange('in');
      result.current.handleQueryChange('invoice');
    });
    expect(result.current.queryDraft).toBe('invoice');
    expect(result.current.appliedQuery).toBe('existing');
    expect(loadMessagesWithVisibleFallback).not.toHaveBeenCalled();
  });

  it('clearing the input by typing keeps the current applied search until explicit clear', () => {
    const { result, loadMessagesWithVisibleFallback } = renderController();
    act(() => result.current.setQuery('invoice'));
    act(() => result.current.handleQueryChange(''));
    expect(result.current.queryDraft).toBe('');
    expect(result.current.appliedQuery).toBe('invoice');
    expect(loadMessagesWithVisibleFallback).not.toHaveBeenCalled();
  });

  it('handleShowMessages resets to the message list and clears the open thread', () => {
    const { result, setActiveThread, setThreadMessages } = renderController();
    act(() => result.current.setListMode('threads'));
    act(() => result.current.handleShowMessages());
    expect(result.current.listMode).toBe('messages');
    expect(setActiveThread).toHaveBeenCalledWith(null);
    expect(setThreadMessages).toHaveBeenCalledWith([]);
  });

  it('invalidates a pending thread toggle when switching back to messages', async () => {
    let resolveThread!: (threads: never[]) => void;
    const { result, loadThreads, invalidateThreads } = renderController();
    const pending = new Promise<never[]>((resolve) => { resolveThread = resolve; });
    loadThreads.mockReturnValue(pending);

    act(() => result.current.handleShowThreads());
    expect(result.current.listMode).toBe('threads');

    act(() => result.current.handleShowMessages());
    expect(result.current.listMode).toBe('messages');
    expect(invalidateThreads).toHaveBeenCalledTimes(1);

    resolveThread([]);
    await act(async () => { await pending; });
    expect(result.current.listMode).toBe('messages');
  });

  it('handleShowThreads loads threads in the current scope', async () => {
    const { result, loadThreads } = renderController();
    await act(async () => {
      await result.current.handleShowThreads();
    });
    expect(result.current.listMode).toBe('threads');
    expect(loadThreads).toHaveBeenCalledWith(101, '', 'all', 'all', 1, 'folder');
  });

  it('resetSearch clears query filter scope and list mode', () => {
    const { result } = renderController();
    act(() => {
      result.current.setQuery('invoice');
      result.current.setFilter('unread');
      result.current.setSearchScope('all');
      result.current.setListMode('threads');
    });
    act(() => result.current.resetSearch());
    expect(result.current.queryDraft).toBe('');
    expect(result.current.appliedQuery).toBe('');
    expect(result.current.filter).toBe('all');
    expect(result.current.searchScope).toBe('folder');
    expect(result.current.listMode).toBe('messages');
  });
});
