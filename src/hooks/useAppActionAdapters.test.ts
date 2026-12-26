import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Folder, Label, MessageSummary, ThreadSummary } from '../app/types';
import type { BulkMessageAction, MessageContextAction } from '../components/MessageListPane';
import { invoke } from '../tauriBridge';
import { IPC } from '../ipc/commands';
import useAppActionAdapters, { type UseAppActionAdaptersOptions } from './useAppActionAdapters';

vi.mock('../tauriBridge', () => ({
  invoke: vi.fn(async () => undefined),
}));

function makeOptions(overrides: Partial<UseAppActionAdaptersOptions> = {}): UseAppActionAdaptersOptions {
  return {
    moveSelectedMessagesToFolder: vi.fn(async () => undefined),
    runBulkAction: vi.fn(async () => undefined),
    toggleBulkLabel: vi.fn(async () => undefined),
    runMessageAction: vi.fn(async () => undefined),
    moveMessageToFolder: vi.fn(async () => undefined),
    toggleMessageLabel: vi.fn(async () => undefined),
    runThreadAction: vi.fn(async () => undefined),
    moveThreadToFolder: vi.fn(async () => undefined),
    toggleThreadLabel: vi.fn(async () => undefined),
    toggleThreadMuted: vi.fn(async () => undefined),
    loadMoreMessages: vi.fn(async () => []),
    retryMailbox: vi.fn(async () => undefined),
    retryDeleteRefresh: vi.fn(),
    setStatus: vi.fn(),
    ...overrides,
  };
}

const folder = { id: 1, name: '归档' } as Folder;
const label = { id: 2, name: '工作' } as Label;
const message = { id: 3 } as MessageSummary;
const thread = { id: 4 } as unknown as ThreadSummary;

async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

describe('useAppActionAdapters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('forwards bulk, message and thread actions with their arguments', () => {
    const options = makeOptions();
    const { result } = renderHook(() => useAppActionAdapters(options));

    result.current.handleMoveBulkToFolder(folder);
    result.current.handleRunBulkAction('archive' as BulkMessageAction);
    result.current.handleToggleBulkLabel(label);
    result.current.handleRunMessageAction(message, 'star' as MessageContextAction);
    result.current.handleMoveMessageToFolder(message, folder);
    result.current.handleToggleMessageLabel(message, label);
    result.current.handleRunThreadAction(thread, [message], 'trash' as BulkMessageAction);
    result.current.handleMoveThreadToFolder(thread, [message], folder);
    result.current.handleToggleThreadLabel(thread, [message], label);
    result.current.handleToggleThreadMute(thread, [message]);

    expect(options.moveSelectedMessagesToFolder).toHaveBeenCalledWith(folder);
    expect(options.runBulkAction).toHaveBeenCalledWith('archive');
    expect(options.toggleBulkLabel).toHaveBeenCalledWith(label);
    expect(options.runMessageAction).toHaveBeenCalledWith(message, 'star');
    expect(options.moveMessageToFolder).toHaveBeenCalledWith(message, folder);
    expect(options.toggleMessageLabel).toHaveBeenCalledWith(message, label);
    expect(options.runThreadAction).toHaveBeenCalledWith(thread, [message], 'trash');
    expect(options.moveThreadToFolder).toHaveBeenCalledWith(thread, [message], folder);
    expect(options.toggleThreadLabel).toHaveBeenCalledWith(thread, [message], label);
    expect(options.toggleThreadMuted).toHaveBeenCalledWith(thread, [message]);
  });

  it('writes async action failures into the status bar', async () => {
    const options = makeOptions({
      moveSelectedMessagesToFolder: vi.fn(async () => { throw new Error('bulk failed'); }),
      toggleThreadMuted: vi.fn(async () => { throw new Error('mute failed'); }),
    });
    const { result } = renderHook(() => useAppActionAdapters(options));

    result.current.handleMoveBulkToFolder(folder);
    result.current.handleToggleThreadMute(thread, [message]);
    await flush();

    expect(options.setStatus).toHaveBeenCalledWith('Error: bulk failed');
    expect(options.setStatus).toHaveBeenCalledWith('Error: mute failed');
  });

  it('returns an empty page and reports the error when loading more fails', async () => {
    const options = makeOptions({
      loadMoreMessages: vi.fn(async () => { throw new Error('page failed'); }),
    });
    const { result } = renderHook(() => useAppActionAdapters(options));

    let page: unknown;
    await act(async () => { page = await result.current.handleLoadMore(); });
    expect(page).toEqual([]);
    expect(options.setStatus).toHaveBeenCalledWith('Error: page failed');
  });

  it('returns the loaded page when loading more succeeds', async () => {
    const options = makeOptions({ loadMoreMessages: vi.fn(async () => [message]) });
    const { result } = renderHook(() => useAppActionAdapters(options));
    let page: unknown;
    await act(async () => { page = await result.current.handleLoadMore(); });
    expect(page).toEqual([message]);
    expect(options.setStatus).not.toHaveBeenCalled();
  });

  it('opens external links through IPC and reports failures', async () => {
    const options = makeOptions();
    const { result } = renderHook(() => useAppActionAdapters(options));
    result.current.handleOpenHttpsLink('https://example.com');
    expect(invoke).toHaveBeenCalledWith(IPC.OpenUrl, { url: 'https://example.com' });

    vi.mocked(invoke).mockRejectedValueOnce(new Error('denied'));
    result.current.handleOpenHttpsLink('https://blocked.example');
    await flush();
    expect(options.setStatus).toHaveBeenCalledWith('Error: denied');
  });

  it('triggers mailbox and delete-refresh retries without surfacing rejections', async () => {
    const options = makeOptions({
      retryMailbox: vi.fn(async () => { throw new Error('ignored'); }),
    });
    const { result } = renderHook(() => useAppActionAdapters(options));
    result.current.handleRetryMailboxAction();
    result.current.handleRetryDeleteRefreshAction();
    await flush();
    expect(options.retryMailbox).toHaveBeenCalled();
    expect(options.retryDeleteRefresh).toHaveBeenCalled();
    expect(options.setStatus).not.toHaveBeenCalled();
  });
});
