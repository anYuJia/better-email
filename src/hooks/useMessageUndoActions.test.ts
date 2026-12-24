import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { snapshotMessageSummaries } from '../app/messageActionState';
import type { UndoMessageSnapshot, UndoMessageStep } from '../app/types';
import { IPC } from '../ipc/commands';
import { invoke } from '../tauriBridge';
import useMessageUndoActions from './useMessageUndoActions';
import useUndoQueue from './useUndoQueue';

vi.mock('../tauriBridge', () => ({ invoke: vi.fn() }));

function snapshot(id: number, ...steps: UndoMessageStep[]): UndoMessageSnapshot {
  return { id, subject: String(id), account_id: 1, folder_role: 'inbox', steps };
}

function setup() {
  const callbacks = {
    onReadStateChange: vi.fn(), refreshAll: vi.fn(async () => {}),
    loadMeta: vi.fn(), loadMessages: vi.fn(), setSelectedMessageIds: vi.fn(),
    setSelectedId: vi.fn(), setStatus: vi.fn(), visibleFolderIdForRole: () => 1,
  };
  const hook = renderHook(() => {
    const queue = useUndoQueue();
    const actions = useMessageUndoActions({
      ...callbacks, ...queue, folders: [], folderId: 1, messages: [],
      snapshotMessages: snapshotMessageSummaries, accountScope: 1,
      mailboxRefreshRef: { current: 3 }, actionEpochRef: { current: 0 },
    });
    return { ...actions, ...queue };
  });
  return { ...hook, ...callbacks };
}

describe('message action undo', () => {
  beforeEach(() => { vi.mocked(invoke).mockReset().mockResolvedValue(undefined); });

  it('retries only unfinished writes, without opening the affected message or overwriting other fields', async () => {
    const { result, onReadStateChange, setSelectedId } = setup();
    act(() => result.current.queueUndoAction('稍后处理', [
      snapshot(1, { kind: 'unsnooze' }, { kind: 'read', value: false }),
      snapshot(2, { kind: 'star', value: true }),
    ]));
    vi.mocked(invoke).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'));
    await act(() => result.current.restoreUndoAction());
    expect(result.current.undoAction?.snapshots[0].steps).toEqual([{ kind: 'read', value: false }]);
    await act(() => result.current.restoreUndoAction());
    expect(vi.mocked(invoke).mock.calls).toEqual([
      [IPC.UnsnoozeMessage, { messageId: 1 }], [IPC.SetMessageRead, { messageId: 1, isRead: false }],
      [IPC.SetMessageRead, { messageId: 1, isRead: false }], [IPC.SetMessageStarred, { messageId: 2, isStarred: true }],
    ]);
    expect(onReadStateChange).toHaveBeenCalledWith([1], false);
    expect(setSelectedId).not.toHaveBeenCalled();
    expect(result.current.undoAction).toBeNull();
  });

  it('does not execute one undo twice or replace a newer action after a delayed failure', async () => {
    const { result } = setup();
    let reject!: (reason: Error) => void;
    vi.mocked(invoke).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    act(() => result.current.queueUndoAction('星标', [snapshot(1, { kind: 'star', value: false })]));
    let pending!: Promise<void>;
    act(() => { pending = result.current.restoreUndoAction(); });
    await act(() => result.current.restoreUndoAction());
    act(() => result.current.queueUndoAction('标签', [snapshot(2, { kind: 'label', id: 3, present: false })]));
    await act(async () => { reject(new Error('offline')); await pending; });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(result.current.undoAction?.title).toBe('标签');
    await act(() => result.current.restoreUndoAction());
    expect(invoke).toHaveBeenLastCalledWith('remove_label_from_message', { messageId: 2, labelId: 3 });
  });

  it('restores data in the background after switching accounts without pulling the user back', async () => {
    let accountScope: number | 'all' = 1;
    let folderId: number | null = 101;
    const mailboxRefreshRef = { current: 5 };
    const actionEpochRef = { current: 0 };
    const callbacks = {
      onReadStateChange: vi.fn(), refreshAll: vi.fn(async () => {}),
      loadMeta: vi.fn(), loadMessages: vi.fn(), setSelectedMessageIds: vi.fn(),
      setSelectedId: vi.fn(), setStatus: vi.fn(), visibleFolderIdForRole: () => 101,
    };
    const { result, rerender } = renderHook(() => {
      const queue = useUndoQueue();
      const actions = useMessageUndoActions({
        ...callbacks, ...queue, folders: [], messages: [],
        snapshotMessages: snapshotMessageSummaries,
        accountScope, folderId, mailboxRefreshRef, actionEpochRef,
      });
      return { ...actions, ...queue };
    });
    act(() => result.current.queueUndoAction(
      '归档',
      [snapshot(1, { kind: 'folder', role: 'inbox' })],
      undefined,
      { accountScope: 1, folderId: 101, refreshId: 5 },
    ));
    // 用户切到另一账号/文件夹，导航世代递增。
    accountScope = 2;
    folderId = 202;
    mailboxRefreshRef.current = 6;
    rerender();
    await act(() => result.current.restoreUndoAction());
    expect(vi.mocked(invoke)).toHaveBeenCalledWith(IPC.MoveMessageToRole, { messageId: 1, role: 'inbox' });
    expect(callbacks.loadMeta).not.toHaveBeenCalled();
    expect(callbacks.loadMessages).not.toHaveBeenCalled();
    expect(callbacks.setSelectedMessageIds).not.toHaveBeenCalled();
    expect(callbacks.setSelectedId).not.toHaveBeenCalled();
    expect(callbacks.refreshAll).toHaveBeenCalledTimes(1);
    expect(callbacks.setStatus).toHaveBeenCalledWith('已撤销：归档');
    expect(actionEpochRef.current).toBe(1);
  });
});
