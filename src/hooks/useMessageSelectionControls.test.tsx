import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { MessageSummary } from '../app/types';
import { localDateKey } from '../mailUtils';
import useMessageSelectionControls from './useMessageSelectionControls';

function message(id: number, receivedAt: string): MessageSummary {
  return {
    id,
    account_id: 1,
    account_email: 'me@example.com',
    folder_id: 1,
    folder_role: 'inbox',
    sender_name: `Sender ${id}`,
    sender_email: `sender${id}@example.com`,
    recipients: 'me@example.com',
    cc: '',
    bcc: '',
    subject: `Message ${id}`,
    snippet: '',
    security_warnings: [],
    received_at: receivedAt,
    is_read: true,
    is_starred: false,
    has_attachments: false,
    snoozed_until: '',
    labels: [],
    attachment_count: 0,
    remote_mailbox: 'INBOX',
    remote_uid: id,
  };
}

function localDay(offset: number) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset, 12).toISOString();
}

describe('useMessageSelectionControls', () => {
  it.each(['all', 'group', 'date'] as const)('keeps selection exited when a pending %s query completes', async kind => {
    const visible = [message(1, localDay(0))];
    let finish!: (items: MessageSummary[]) => void;
    const pending = new Promise<MessageSummary[]>(resolve => { finish = resolve; });
    const { result } = renderHook(() => {
      const [selected, setSelected] = useState<number[]>([]);
      return { selected, ...useMessageSelectionControls(visible, setSelected, vi.fn(), () => pending, { current: 1 }, selected) };
    });
    let work!: Promise<unknown>;
    act(() => {
      work = kind === 'all' ? result.current.toggleAllMessages(true)
        : kind === 'group' ? result.current.toggleGroup('all', [1], true)
        : result.current.selectDateRange({ startDate: localDateKey(localDay(0))!, endDate: localDateKey(localDay(0))!, startTime: '00:00', endTime: '23:59' });
    });
    act(() => result.current.clearSelection());
    await act(async () => { finish(visible); await work; });
    expect(result.current.selected).toEqual([]);
    expect(result.current.groupSyncBusy).toBe(false);
    expect(result.current.isAllMessagesSelected).toBe(false);
  });
  it('uses the newly rendered state for visible selected rows without losing off-page rows', async () => {
    const visible = message(1, localDay(0));
    const offPage = message(2, localDay(0));
    const { result, rerender } = renderHook(({ items }: { items: MessageSummary[] }) => {
      const [selected, setSelected] = useState<number[]>([]);
      return useMessageSelectionControls(items, setSelected, vi.fn(), async () => [visible, offPage], undefined, selected);
    }, { initialProps: { items: [visible] } });

    await act(async () => { await result.current.toggleAllMessages(true); });
    rerender({ items: [{ ...visible, is_read: false, is_starred: true, labels: ['工作'] }] });
    expect(result.current.selectedMessages.map(({ id }) => id)).toEqual([1, 2]);
    expect(result.current.selectedMessages[0]).toMatchObject({ is_read: false, is_starred: true, labels: ['工作'] });
    expect(result.current.selectedMessages[1]).toBe(offPage);
  });

  it.each(['all', 'group', 'date'] as const)('keeps a manual deselection when a pending %s query returns', async (kind) => {
    const day = localDateKey(localDay(0))!;
    const visible = [message(1, localDay(0)), message(2, localDay(0))];
    let finish!: (items: MessageSummary[]) => void;
    const pending = new Promise<MessageSummary[]>(resolve => { finish = resolve; });
    const { result } = renderHook(() => {
      const [selected, setSelected] = useState<number[]>([1, 2]);
      return { selected, ...useMessageSelectionControls(visible, setSelected, vi.fn(), () => pending, undefined, selected) };
    });
    let work!: Promise<unknown>;
    act(() => {
      work = kind === 'all' ? result.current.toggleAllMessages(true)
        : kind === 'group' ? result.current.toggleGroup('all', [1, 2], true)
        : result.current.selectDateRange({ startDate: day, endDate: day, startTime: '00:00:00', endTime: '24:00:00' });
    });

    act(() => result.current.toggleMessageSelection(1, false));
    await act(async () => { finish(visible); await work; });
    expect(result.current.selected).toEqual([2]);
    expect(result.current.groupSyncBusy).toBe(false);
    expect(result.current.isAllMessagesSelected).toBe(false);
  });

  it('selects and cancels a complete date group, including unloaded messages', async () => {
    const visible = [message(1, localDay(0)), message(3, localDay(1))];
    const hiddenToday = message(2, localDay(0));
    const allMessages = [...visible, hiddenToday];
    const setStatus = vi.fn();
    const refreshRef = { current: 1 };
    const loadAllMessages = vi.fn(async () => allMessages);
    const { result } = renderHook(() => {
      const [selected, setSelected] = useState<number[]>([3]);
      return {
        selected,
        ...useMessageSelectionControls(visible, setSelected, setStatus, loadAllMessages, refreshRef, selected),
      };
    });

    await act(async () => { await result.current.toggleGroup('today', [1], true); });
    expect(result.current.selected).toEqual([3, 1, 2]);
    expect(result.current.selectedMessages.map((item) => item.id)).toEqual([3, 1, 2]);
    await act(async () => { await result.current.toggleGroup('today', [1], false); });
    expect(result.current.selected).toEqual([3]);
    expect(loadAllMessages).toHaveBeenCalledTimes(2);
  });

  it('keeps every full-result summary for bulk actions after selecting all', async () => {
    const visible = [message(1, localDay(0))];
    const allMessages = Array.from({ length: 450 }, (_, index) => (
      message(index + 1, localDay(index % 4))
    ));
    const loadAllMessages = vi.fn(async () => allMessages);
    const { result } = renderHook(() => {
      const [selected, setSelected] = useState<number[]>([]);
      return {
        selected,
        ...useMessageSelectionControls(
          visible,
          setSelected,
          vi.fn(),
          loadAllMessages,
          undefined,
          selected,
        ),
      };
    });

    await act(async () => { await result.current.toggleAllMessages(true); });
    expect(result.current.selected).toHaveLength(450);
    expect(result.current.selectedMessages.map((item) => item.id)).toEqual(
      allMessages.map((item) => item.id),
    );
    expect(result.current.isAllMessagesSelected).toBe(true);
  });

  it('replaces selection with an inclusive local date range', async () => {
    const visible = [message(1, localDay(0)), message(2, localDay(1)), message(3, localDay(2))];
    const setStatus = vi.fn();
    const refreshRef = { current: 1 };
    const start = localDateKey(visible[2].received_at)!;
    const end = localDateKey(visible[1].received_at)!;
    const { result } = renderHook(() => {
      const [selected, setSelected] = useState<number[]>([99]);
      return {
        selected,
        ...useMessageSelectionControls(visible, setSelected, setStatus, undefined, refreshRef, selected),
      };
    });

    await act(async () => {
      await result.current.selectDateRange({
        startDate: start,
        startTime: '00:00:00',
        endDate: end,
        endTime: '24:00:00',
      });
    });
    expect(result.current.selected).toEqual([2, 3]);
  });

  it('filters the complete result, including matches on later pages', async () => {
    const visible = [message(1, localDay(0))];
    const pageTwo = [message(2, localDay(2))];
    const pageThree = [message(3, localDay(3))];
    const loadAllMessages = vi.fn(async () => [...visible, ...pageTwo, ...pageThree]);
    const setStatus = vi.fn();
    const { result } = renderHook(() => {
      const [selected, setSelected] = useState<number[]>([]);
      return {
        selected,
        ...useMessageSelectionControls(visible, setSelected, setStatus, loadAllMessages, undefined, selected),
      };
    });

    await act(async () => {
      await result.current.selectDateRange({
        startDate: localDateKey(pageThree[0].received_at)!,
        startTime: '00:00:00',
        endDate: localDateKey(pageTwo[0].received_at)!,
        endTime: '24:00:00',
      });
    });

    expect(result.current.selected).toEqual([2, 3]);
    expect(setStatus).toHaveBeenLastCalledWith(expect.stringContaining('已按日期范围选择 2 封邮件'));
  });

  it('ignores a group result after mailbox refresh generation changes', async () => {
    const visible = [message(1, localDay(0))];
    const refreshRef = { current: 7 };
    let resolveAll!: (messages: MessageSummary[]) => void;
    const loadAllMessages = vi.fn(() => new Promise<MessageSummary[]>((resolve) => { resolveAll = resolve; }));
    const { result } = renderHook(() => {
      const [selected, setSelected] = useState<number[]>([]);
      return {
        selected,
        ...useMessageSelectionControls(visible, setSelected, vi.fn(), loadAllMessages, refreshRef, selected),
      };
    });

    let pending: Promise<void> | undefined;
    act(() => { pending = result.current.toggleGroup('today', [1], true); });
    refreshRef.current = 8;
    await act(async () => {
      resolveAll([message(1, localDay(0)), message(2, localDay(0))]);
      await pending;
    });
    expect(result.current.selected).toEqual([]);
  });

  it('does not fall back to visible rows when a complete group is empty', async () => {
    const visible = [message(1, localDay(0))];
    const setStatus = vi.fn();
    const { result } = renderHook(() => {
      const [selected, setSelected] = useState<number[]>([]);
      return {
        selected,
        ...useMessageSelectionControls(
          visible,
          setSelected,
          setStatus,
          vi.fn(async () => visible),
          undefined,
          selected,
        ),
      };
    });

    await act(async () => { await result.current.toggleGroup('yesterday', [1], true); });
    expect(result.current.selected).toEqual([]);
  });
});
