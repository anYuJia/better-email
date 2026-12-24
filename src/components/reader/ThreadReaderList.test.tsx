import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FolderRole, MessageSummary, ThreadSummary } from '../../app/types';
import ThreadReaderList from './ThreadReaderList';

afterEach(cleanup);

function message(id: number, folderRole: FolderRole, overrides: Partial<MessageSummary> = {}): MessageSummary {
  return {
    id,
    account_id: 1,
    account_email: 'demo@example.com',
    folder_id: 1,
    folder_role: folderRole,
    sender_name: 'Sender',
    sender_email: 'sender@example.com',
    recipients: 'demo@example.com',
    cc: '',
    bcc: '',
    subject: 'Thread subject',
    snippet: 'Snippet',
    security_warnings: [],
    received_at: '2026-08-31T10:00:00+08:00',
    is_read: false,
    is_starred: false,
    has_attachments: false,
    snoozed_until: '',
    labels: [],
    attachment_count: 0,
    remote_mailbox: 'INBOX',
    remote_uid: id,
    ...overrides,
  };
}

const thread: ThreadSummary = {
  thread_key: 'thread',
  subject: 'Thread subject',
  message_count: 1,
  unread_count: 1,
  latest_at: '2026-08-31T10:00:00+08:00',
  participants: 'Sender',
  is_muted: false,
};

function renderThread(threadMessages: MessageSummary[], overrides: Partial<ComponentProps<typeof ThreadReaderList>> = {}) {
  return render(
    <ThreadReaderList
      activeThread={{ ...thread, message_count: threadMessages.length }}
      threadMessages={threadMessages}
      activeThreadSelected={null}
      selectedId={threadMessages[0]?.id ?? null}
      folders={[]}
      labels={[]}
      onSelectMessage={vi.fn()}
      onRunThreadAction={vi.fn()}
      onRequestSnooze={vi.fn()}
      onComposeFromMessage={vi.fn()}
      onMoveThreadToFolder={vi.fn()}
      onToggleThreadLabel={vi.fn()}
      onToggleThreadMute={vi.fn()}
      {...overrides}
    />,
  );
}

describe('ThreadReaderList action consistency', () => {
  it('uses the same state-aware actions as the thread context menu', () => {
    renderThread([message(1, 'inbox')]);
    const responseGroup = screen.getByRole('group', { name: '回复操作' });
    expect(within(responseGroup).getAllByRole('button').map((button) => button.textContent?.trim())).toEqual([
      '回复',
    ]);
    fireEvent.click(screen.getByTitle('更多会话操作'));

    expect(screen.getByRole('menuitem', { name: '标为已读' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: '标为未读' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: '稍后处理' })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: '标为垃圾邮件' })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: '移到废纸篓' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: '添加星标' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '归档' })).toBeNull();
    expect((screen.getByRole('menuitem', { name: '转发最新邮件' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/批量/)).toBeNull();
  });

  it('replies to the newest member when background sync brings a newer summary than the loaded detail', () => {
    const previous = { ...message(1, 'inbox'), body: 'Old body', sanitized_html: '' };
    const latest = message(2, 'inbox', { subject: '最新回复' });
    const onComposeFromMessage = vi.fn();
    renderThread([previous, latest], { activeThreadSelected: previous, onComposeFromMessage });
    fireEvent.click(screen.getByTitle('回复最新邮件'));
    expect(onComposeFromMessage).toHaveBeenCalledWith(latest, 'reply');
  });

  it('includes every member in actions while showing long conversations in chronological batches', () => {
    const messages = Array.from({ length: 205 }, (_, index) => message(index + 1, 'inbox'));
    const { container } = renderThread(messages);
    const visible = () => Array.from(container.querySelectorAll<HTMLElement>('.thread-message'), (row) => Number(row.dataset.messageId));
    expect(visible()).toEqual(messages.slice(-80).map((item) => item.id));
    expect(screen.getByTitle('归档 · 205 封邮件')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: '显示更早的 80 封邮件' }));
    expect(visible()[0]).toBe(46);
    expect((document.activeElement as HTMLElement).dataset.messageId).toBe('46');
    fireEvent.click(screen.getByRole('button', { name: '显示更早的 45 封邮件' }));
    expect(visible()).toEqual(messages.map((item) => item.id));
  });

  it('restores an expanded history window after returning from a recent member', () => {
    const messages = Array.from({ length: 205 }, (_, index) => message(index + 1, 'inbox'));
    const onVisibleCountChange = vi.fn();
    const { container } = renderThread(messages, {
      restoreMemberId: 200,
      restoreVisibleCount: 160,
      onVisibleCountChange,
    });
    const visible = Array.from(container.querySelectorAll<HTMLElement>('.thread-message'), (row) => Number(row.dataset.messageId));
    expect(visible).toHaveLength(160);
    expect(visible[0]).toBe(46);
    expect(onVisibleCountChange).toHaveBeenCalledWith(160);
  });

  it('uses restore and permanent delete for a thread message in trash', () => {
    renderThread([message(1, 'trash', { is_read: true })]);
    fireEvent.click(screen.getByTitle('更多会话操作'));

    expect(screen.getByRole('menuitem', { name: '恢复到收件箱' })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: '永久删除' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: '移到废纸篓' })).toBeNull();
    expect((screen.getByRole('button', { name: '归档会话中的收件邮件' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
