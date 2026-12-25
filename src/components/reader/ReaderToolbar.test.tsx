import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { Message } from '../../app/types';
import ReaderToolbar from './ReaderToolbar';

afterEach(cleanup);

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 1,
    account_id: 1,
    account_email: 'me@example.com',
    folder_id: 1,
    folder_role: 'inbox',
    sender_name: 'Ada',
    sender_email: 'ada@example.com',
    recipients: 'me@example.com',
    cc: '',
    bcc: '',
    subject: '设计评审',
    snippet: '请查看设计稿。',
    body: '请查看设计稿。',
    sanitized_html: '',
    security_warnings: [],
    received_at: '2026-08-25T09:00:00+08:00',
    is_read: true,
    is_starred: false,
    has_attachments: false,
    snoozed_until: '',
    labels: [],
    attachment_count: 0,
    remote_mailbox: 'INBOX',
    remote_uid: 1,
    message_id_header: '',
    in_reply_to_header: '',
    references_header: '',
    ...overrides,
  };
}

function renderToolbar(
  selected = message(),
  overrides: Partial<ComponentProps<typeof ReaderToolbar>> = {},
) {
  return render(
    <ReaderToolbar
      selected={selected}
      folders={[]}
      selectedSenderTrusted
      selectedSenderDomain=""
      selectedExternalBlocked={false}
      onTrustRemoteImages={vi.fn()}
      onBlockSender={vi.fn()}
      needsTranslation={false}
      translationActive={false}
      translationCompleted={false}
      translationLoading={false}
      onTranslateMessage={vi.fn()}
      onToggleTranslation={vi.fn()}
      onToggleStar={vi.fn()}
      onEditDraft={vi.fn()}
      onComposeFromMessage={vi.fn()}
      onRestoreFromTrash={vi.fn()}
      onMoveArchive={vi.fn()}
      onToggleRead={vi.fn()}
      onMoveTrash={vi.fn()}
      onUnsnooze={vi.fn()}
      onSnooze={vi.fn()}
      onExportMessage={vi.fn()}
      onFetchBody={vi.fn()}
      onMarkNotSpam={vi.fn()}
      onMarkAsSpam={vi.fn()}
      onPermanentlyDelete={vi.fn()}
      onEmptyTrash={vi.fn()}
      onMoveToFolder={vi.fn()}
      {...overrides}
    />,
  );
}

describe('ReaderToolbar common actions', () => {
  it('keeps AI off the desktop toolbar and reachable inside More', () => {
    renderToolbar();
    expect(screen.queryByRole('button', { name: 'AI 邮件工具' })).toBeNull();

    fireEvent.click(screen.getByTitle('更多操作'));
    const ai = screen.getByRole('menuitem', { name: 'AI 邮件工具' });
    expect(ai.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.click(ai);
    expect(screen.getByRole('menuitem', { name: '总结邮件' })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: '生成回复' })).toBeDefined();
  });

  it('folds AI into the More menu on touch layouts', () => {
    vi.stubGlobal('innerWidth', 390);
    try {
      renderToolbar();
      expect(screen.queryByRole('button', { name: 'AI 邮件工具' })).toBeNull();
      // 回复／归档／稍后处理 stay on the touch toolbar; More carries the rest.
      expect(screen.getByRole('button', { name: '归档' })).toBeDefined();
      expect(screen.getByRole('button', { name: '稍后处理' })).toBeDefined();
      fireEvent.click(screen.getByTitle('更多操作'));
      expect(screen.queryByRole('menuitem', { name: '稍后处理' })).toBeNull();
      const ai = screen.getByRole('menuitem', { name: 'AI 工具' });
      expect(ai.getAttribute('aria-haspopup')).toBe('menu');
      fireEvent.click(ai);
      expect(screen.getByRole('menuitem', { name: '总结邮件' })).toBeDefined();
      expect(screen.getByRole('menuitem', { name: '生成回复' })).toBeDefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('groups copy and export into one named submenu on touch layouts', () => {
    vi.stubGlobal('innerWidth', 390);
    try {
      renderToolbar();
      fireEvent.click(screen.getByTitle('更多操作'));
      const copyExport = screen.getByRole('menuitem', { name: '复制与导出' });
      expect(copyExport.getAttribute('aria-haspopup')).toBe('menu');
      const branch = copyExport.closest('.context-menu-branch');
      expect(branch?.querySelector('[data-context-item="export-eml"]')).not.toBeNull();
      expect(branch?.querySelector('[data-context-item="copy-sender"]')).not.toBeNull();
      expect(branch?.querySelector('[data-context-item="copy-subject"]')).not.toBeNull();
      // Export is no longer a top-level command of the touch More menu.
      expect(document.querySelector('.context-menu-items > div > button[data-context-item="export-eml"]')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps reply, archive, snooze, and more visible with secondary actions in the menu', () => {
    renderToolbar();

    expect(screen.getByRole('button', { name: '回复' })).toBeDefined();
    expect(screen.queryByRole('button', { name: '添加星标' })).toBeNull();
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull();
    expect(screen.getByRole('button', { name: '归档' })).toBeDefined();
    expect(screen.getByRole('button', { name: '稍后处理' })).toBeDefined();
    expect(screen.getByTitle('更多操作')).toBeDefined();
    expect(screen.queryByRole('button', { name: '更多回复方式' })).toBeNull();
  });

  it('keeps reply-all and forward available in the more menu', () => {
    const onComposeFromMessage = vi.fn();
    renderToolbar(message(), { onComposeFromMessage });

    fireEvent.click(screen.getByTitle('更多操作'));
    expect(screen.getByRole('menuitem', { name: '回复全部' })).toBeDefined();
    fireEvent.click(screen.getByRole('menuitem', { name: '转发' }));
    expect(onComposeFromMessage).toHaveBeenCalledWith(
      expect.objectContaining({ subject: '设计评审' }),
      'forward',
    );
  });

  it('does not repeat primary toolbar actions in the more menu', () => {
    renderToolbar();

    fireEvent.click(screen.getByTitle('更多操作'));

    expect(screen.queryByRole('menuitem', { name: '回复' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: '添加星标' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: '归档' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '稍后处理' })).toBeNull();
  });

  it.each([true, false])('toggles completed translation without submitting it again (active: %s)', (translationActive) => {
    const onToggleTranslation = vi.fn();
    const onTranslateMessage = vi.fn();
    renderToolbar(message(), {
      needsTranslation: true, translationCompleted: true, translationActive,
      onToggleTranslation, onTranslateMessage,
    });
    fireEvent.click(screen.getByRole('button', { name: translationActive ? '显示原文' : '显示译文' }));
    expect(onToggleTranslation).toHaveBeenCalledOnce();
    expect(onTranslateMessage).not.toHaveBeenCalled();
  });

  it('switches the visible clock action to unsnooze for snoozed mail', () => {
    const onUnsnooze = vi.fn();
    renderToolbar(message({ folder_role: 'snoozed' }), { onUnsnooze });

    expect(screen.getByRole('button', { name: '取消稍后处理' })).toBeDefined();
    expect(screen.queryByRole('button', { name: '稍后处理' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '取消稍后处理' }));
    expect(onUnsnooze).toHaveBeenCalledOnce();
  });

  it('uses trash state actions instead of archive, snooze, spam, or ordinary delete', () => {
    const onRestoreFromTrash = vi.fn();
    const onReply = vi.fn();
    const onPermanentlyDelete = vi.fn();
    renderToolbar(message({ folder_role: 'trash' }), { onRestoreFromTrash, onReply, onPermanentlyDelete });

    const restore = screen.getByRole('button', { name: '恢复到收件箱' });
    expect(restore.classList.contains('primary-action')).toBe(true);
    fireEvent.click(restore);
    expect(onRestoreFromTrash).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: '回复' })).toBeNull();
    expect(screen.queryByRole('button', { name: '归档' })).toBeNull();
    expect(screen.queryByRole('button', { name: '稍后处理' })).toBeNull();
    fireEvent.click(screen.getByTitle('更多操作'));
    expect(screen.getByRole('menuitem', { name: '永久删除' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: '移到废纸篓' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '标为垃圾邮件' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: '回复' }));
    expect(onReply).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTitle('更多操作'));
    fireEvent.click(screen.getByRole('menuitem', { name: '永久删除' }));
    expect(onPermanentlyDelete).toHaveBeenCalledOnce();
  });

  it('keeps desktop metadata visible without a details disclosure', () => {
    renderToolbar(message(), { metadata: <div>2030-01-02 08:00</div> });
    expect(screen.queryByRole('button', { name: '详情' })).toBeNull();
    expect(screen.getByText('2030-01-02 08:00')).toBeDefined();
  });

  it('folds mobile metadata and recipients behind an accessible details disclosure', () => {
    vi.stubGlobal('innerWidth', 390);
    try {
      renderToolbar(
        message({ recipients: 'team@example.com', cc: 'lead@example.com' }),
        { metadata: <div>2030-01-02 08:00</div> },
      );
      const toggle = screen.getByRole('button', { name: '详情' });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      const region = document.getElementById(toggle.getAttribute('aria-controls')!);
      expect(region?.hidden).toBe(true);
      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(region?.hidden).toBe(false);
      expect(region?.textContent).toContain('2030-01-02 08:00');
      expect(region?.textContent).toContain('收件人：team@example.com');
      expect(region?.textContent).toContain('抄送：lead@example.com');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not expose message-state actions that do not apply to drafts or sent mail', () => {
    const view = renderToolbar(message({ folder_role: 'drafts' }));
    fireEvent.click(screen.getByTitle('更多操作'));
    expect(screen.queryByRole('menuitem', { name: '标为已读' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '标为垃圾邮件' })).toBeNull();

    view.rerender(
      <ReaderToolbar
        selected={message({ folder_role: 'sent' })}
        folders={[]}
        selectedSenderTrusted
        selectedSenderDomain=""
        selectedExternalBlocked={false}
        onTrustRemoteImages={vi.fn()}
        onBlockSender={vi.fn()}
        needsTranslation={false}
        translationActive={false}
        translationCompleted={false}
        translationLoading={false}
        onTranslateMessage={vi.fn()}
        onToggleTranslation={vi.fn()}
        onToggleStar={vi.fn()}
        onEditDraft={vi.fn()}
        onComposeFromMessage={vi.fn()}
        onRestoreFromTrash={vi.fn()}
        onMoveArchive={vi.fn()}
        onToggleRead={vi.fn()}
        onMoveTrash={vi.fn()}
        onUnsnooze={vi.fn()}
        onSnooze={vi.fn()}
        onExportMessage={vi.fn()}
        onFetchBody={vi.fn()}
        onMarkNotSpam={vi.fn()}
        onMarkAsSpam={vi.fn()}
        onPermanentlyDelete={vi.fn()}
        onEmptyTrash={vi.fn()}
        onMoveToFolder={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: '归档' })).toBeNull();
  });
});
