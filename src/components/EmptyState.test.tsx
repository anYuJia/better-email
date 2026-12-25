import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import EmptyState from './EmptyState';

afterEach(cleanup);

describe('EmptyState', () => {
  it('renders one decorative mark, a title, one detail line and optional actions', () => {
    const { container } = render(
      <EmptyState
        className="empty-state mailbox-empty-state"
        icon={<span data-testid="icon">i</span>}
        title="暂无邮件"
        detail="新邮件会显示在这里。"
        actions={<button type="button">刷新邮箱</button>}
      />,
    );
    const root = container.querySelector('.ui-empty-state') as HTMLElement;
    expect(root.className).toContain('empty-state mailbox-empty-state');
    expect(root.getAttribute('role')).toBeNull();
    const mark = container.querySelector('.empty-state-mark') as HTMLElement;
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.textContent).toBe('i');
    expect(root.querySelector('strong')?.textContent).toBe('暂无邮件');
    expect(root.querySelector(':scope > span')?.textContent).toBe('新邮件会显示在这里。');
    expect(screen.getByRole('button', { name: '刷新邮箱' })).toBeDefined();
    expect(container.querySelector('.empty-state-actions')).not.toBeNull();
  });

  it('announces reader states with a status role when asked', () => {
    render(<EmptyState className="empty-reader-quiet" role="status" live="polite" title="未选择邮件" detail="从列表中选择一封邮件即可在这里阅读。" />);
    const root = screen.getByRole('status');
    expect(root.getAttribute('aria-live')).toBe('polite');
    expect(root.textContent).toContain('未选择邮件');
  });

  it('supports an alert role and omits the mark when no icon is given', () => {
    render(<EmptyState className="body-text reader-empty-body" role="alert" title="无法加载这封邮件" detail="请重试。" />);
    const root = screen.getByRole('alert');
    expect(root.className).toBe('ui-empty-state body-text reader-empty-body');
    expect(root.querySelector('.empty-state-mark')).toBeNull();
    expect(root.querySelector('.empty-state-actions')).toBeNull();
  });
});
