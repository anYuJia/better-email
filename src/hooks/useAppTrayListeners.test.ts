import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Folder } from '../app/types';
import { emptyDraft } from '../app/composerConfig';
import { IPC } from '../ipc/commands';
import useAppTrayListeners, { type UseAppTrayListenersOptions } from './useAppTrayListeners';

const { handlers, unlisten, logError } = vi.hoisted(() => ({
  handlers: new Map<string, (event?: unknown) => void>(),
  unlisten: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('../tauriBridge', () => ({
  COMPOSER_CLOSED_EVENT: 'composer-closed',
  COMPOSER_CONTACTS_SETTINGS_EVENT: 'composer-contacts-settings',
  SETTINGS_CLOSED_EVENT: 'settings-closed',
  invoke: vi.fn(),
  listen: vi.fn(async (event: string, handler: (payload?: unknown) => void) => {
    handlers.set(event, handler);
    return unlisten;
  }),
}));

vi.mock('../app/logger', () => ({ logError }));

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function makeOptions(overrides: Partial<UseAppTrayListenersOptions> = {}): UseAppTrayListenersOptions {
  return {
    standaloneSettingsWindow: false,
    isModalGateActive: false,
    setRichComposer: vi.fn(),
    openComposer: vi.fn(),
    setStatus: vi.fn(),
    refreshAll: vi.fn(async () => undefined),
    openMobileSettingsSection: vi.fn(),
    accountScope: 1,
    setAccountScope: vi.fn(),
    mailboxRefreshRef: { current: 0 },
    loadMeta: vi.fn(async () => ({ folderId: 5, folders: [] })),
    loadMessages: vi.fn(async () => []),
    appliedQuery: '',
    filter: 'all',
    enqueueManualSync: vi.fn(async () => undefined),
    folders: [{ id: 5, name: '收件箱', role: 'inbox' } as Folder],
    resetSearch: vi.fn(),
    setFilter: vi.fn(),
    setFolderId: vi.fn(),
    setActiveThread: vi.fn(),
    setThreadMessages: vi.fn(),
    setSelectedId: vi.fn(),
    setSelectedMessageIds: vi.fn(),
    openMobileSettings: vi.fn(),
    ...overrides,
  };
}

function fire(event: string) {
  const handler = handlers.get(event);
  if (!handler) throw new Error(`no listener registered for ${event}`);
  return handler();
}

describe('useAppTrayListeners', () => {
  beforeEach(() => {
    handlers.clear();
    unlisten.mockClear();
    logError.mockClear();
  });

  it('registers every tray listener and unsubscribes on unmount', async () => {
    const { unmount } = renderHook(() => useAppTrayListeners(makeOptions()));
    await flush();
    expect([...handlers.keys()].sort()).toEqual([
      'composer-closed',
      'composer-contacts-settings',
      'settings-closed',
      'tray://compose',
      'tray://open-unread',
      'tray://settings',
      'tray://sync',
    ]);
    unmount();
    expect(unlisten).toHaveBeenCalledTimes(7);
  });

  it('skips registration in the standalone settings window', async () => {
    renderHook(() => useAppTrayListeners(makeOptions({ standaloneSettingsWindow: true })));
    await flush();
    expect(handlers.size).toBe(0);
  });

  it('opens a new rich composer from the tray and respects the modal gate', async () => {
    const options = makeOptions();
    renderHook(() => useAppTrayListeners(options));
    await flush();

    fire('tray://compose');
    expect(options.setRichComposer).toHaveBeenCalledWith(true);
    expect(options.openComposer).toHaveBeenCalledWith(emptyDraft);
    expect(options.setStatus).toHaveBeenCalledWith('已打开新邮件');

    const blocked = makeOptions({ isModalGateActive: true });
    handlers.clear();
    renderHook(() => useAppTrayListeners(blocked));
    await flush();
    fire('tray://compose');
    expect(blocked.openComposer).not.toHaveBeenCalled();
    expect(blocked.setStatus).not.toHaveBeenCalled();
  });

  it('refreshes the mailbox and re-resolves the scope after settings close', async () => {
    const { invoke } = await import('../tauriBridge');
    const accounts = [{ id: 2, is_default: true }, { id: 1, is_default: false }];
    vi.mocked(invoke).mockResolvedValueOnce(accounts as never);
    const options = makeOptions({ accountScope: 9, appliedQuery: '发票', filter: 'unread', mailboxRefreshRef: { current: 4 } });
    renderHook(() => useAppTrayListeners(options));
    await flush();

    fire('settings-closed');
    await flush();

    expect(invoke).toHaveBeenCalledWith(IPC.ListAccounts);
    expect(options.setAccountScope).toHaveBeenCalledWith(2);
    expect(options.mailboxRefreshRef.current).toBe(5);
    expect(options.loadMeta).toHaveBeenCalledWith(null, 2, { mode: 'full' });
    expect(options.loadMessages).toHaveBeenCalledWith(5, '发票', 'unread', 2, 5);
    expect(options.setStatus).toHaveBeenCalledWith('设置已更新');
  });

  it('reports a main-view refresh failure after settings close', async () => {
    const { invoke } = await import('../tauriBridge');
    vi.mocked(invoke).mockResolvedValueOnce([{ id: 1, is_default: true }] as never);
    const options = makeOptions({
      accountScope: 1,
      loadMeta: vi.fn(async () => { throw new Error('boom'); }),
    });
    renderHook(() => useAppTrayListeners(options));
    await flush();

    fire('settings-closed');
    await flush();

    expect(options.setStatus).toHaveBeenCalledWith('设置已保存，但主界面刷新失败：Error: boom');
  });

  it('routes tray open-unread through the unified inbox navigation', async () => {
    const options = makeOptions();
    renderHook(() => useAppTrayListeners(options));
    await flush();

    fire('tray://open-unread');
    expect(options.setFilter).toHaveBeenCalledWith('unread');
    expect(options.setFolderId).toHaveBeenCalledWith(5);
    expect(options.setActiveThread).toHaveBeenCalledWith(null);
    expect(options.setThreadMessages).toHaveBeenCalledWith([]);
    expect(options.setSelectedId).toHaveBeenCalledWith(null);
    expect(options.setSelectedMessageIds).toHaveBeenCalledWith([]);
    expect(options.resetSearch).toHaveBeenCalled();
  });

  it('enqueues a manual sync and surfaces sync failures in the status bar', async () => {
    const options = makeOptions({
      enqueueManualSync: vi.fn(async () => { throw new Error('offline'); }),
    });
    renderHook(() => useAppTrayListeners(options));
    await flush();

    fire('tray://sync');
    await flush();
    expect(options.enqueueManualSync).toHaveBeenCalled();
    expect(options.setStatus).toHaveBeenCalledWith('Error: offline');
  });

  it('opens the contacts settings section and the mobile settings entry', async () => {
    const options = makeOptions();
    renderHook(() => useAppTrayListeners(options));
    await flush();

    fire('composer-contacts-settings');
    expect(options.openMobileSettingsSection).toHaveBeenCalledWith('contacts');

    fire('tray://settings');
    expect(options.openMobileSettings).toHaveBeenCalled();
  });

  it('refreshes the mailbox when the native composer closes', async () => {
    const options = makeOptions();
    renderHook(() => useAppTrayListeners(options));
    await flush();

    fire('composer-closed');
    await flush();
    expect(options.refreshAll).toHaveBeenCalled();
  });
});
