import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import ConfirmDialog from './ConfirmDialog';

describe('ConfirmDialog Component robust behaviors', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders correctly and focuses cancel default safe button when opened', async () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    const { unmount } = render(
      <ConfirmDialog
        open={true}
        title="永久删除邮件吗"
        description="该操作不可逆。"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    expect(screen.getByRole('dialog')).toBeDefined();

    // Focus recovery target simulation
    const cancelBtn = screen.getByRole('button', { name: '取消' });

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(document.activeElement).toBe(cancelBtn);
    unmount();
  });

  it('supports Tab cycle focus locking', () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    const { unmount } = render(
      <ConfirmDialog
        open={true}
        title="永久删除"
        description="该操作不可逆。"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const closeBtn = screen.getByRole('button', { name: '关闭确认' });
    const confirmBtn = screen.getByRole('button', { name: '确认' });

    // Forward Tab from the final action wraps to the first close action.
    confirmBtn.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);

    // Reverse Tab from the first action wraps back to the final action.
    closeBtn.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirmBtn);
    unmount();
  });

  it('makes the background inert and hidden from assistive technology while open', () => {
    const background = document.createElement('button');
    background.textContent = '背景操作';
    document.body.appendChild(background);
    background.focus();

    const { rerender, unmount } = render(
      <ConfirmDialog
        open
        title="永久删除"
        description="该操作不可逆。"
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />
    );

    expect(background.hasAttribute('inert')).toBe(true);
    expect(background.getAttribute('aria-hidden')).toBe('true');

    rerender(
      <ConfirmDialog
        open={false}
        title="永久删除"
        description="该操作不可逆。"
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />
    );

    expect(background.hasAttribute('inert')).toBe(false);
    expect(background.hasAttribute('aria-hidden')).toBe(false);
    expect(document.activeElement).toBe(background);
    background.remove();
    unmount();
  });

  it('supports Escape key callback trigger', () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    const { unmount } = render(
      <ConfirmDialog
        open={true}
        title="永久删除"
        description="该操作不可逆。"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('prevents closing or confirming while an external operation is busy', () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<ConfirmDialog open busy title="清理缓存" description="将清理缓存。" onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '确认' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(document.querySelector('.dialog-backdrop') as HTMLElement);
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('blocks button operations and backdrop close when pending', async () => {
    const onCancel = vi.fn();
    let resolveConfirm!: () => void;
    const confirmPromise = new Promise<void>((resolve) => {
      resolveConfirm = resolve;
    });
    const onConfirm = vi.fn(() => confirmPromise);

    const { unmount } = render(
      <ConfirmDialog
        open={true}
        title="永久删除"
        description="该操作不可逆。"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const confirmBtn = screen.getByRole('button', { name: '确认' });
    const cancelBtn = screen.getByRole('button', { name: '取消' });

    // Trigger confirm
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    // Click again - should not call onConfirm again because of pending state
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    expect(cancelBtn.hasAttribute('disabled')).toBe(true);
    expect(confirmBtn.hasAttribute('disabled')).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('dialog'));

    // Try background dismiss
    const backdrop = document.querySelector('.dialog-backdrop') as HTMLElement;
    fireEvent.click(backdrop);
    expect(onCancel).not.toHaveBeenCalled();

    // Try Escape key
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();

    await act(async () => {
      resolveConfirm();
    });
    unmount();
  });

  it('captures errors and displays them on confirm reject, allowing retry', async () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn().mockRejectedValue(new Error('网络连接超时，请重试'));

    const { unmount } = render(
      <ConfirmDialog
        open={true}
        title="永久删除"
        description="该操作不可逆。"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const confirmBtn = screen.getByRole('button', { name: '确认' });

    await act(async () => {
      fireEvent.click(confirmBtn);
    });

    expect(screen.getByRole('alert').textContent).toBe('错误: 网络连接超时，请重试');
    expect(confirmBtn.hasAttribute('disabled')).toBe(false); // Enabled for retry
    expect(document.activeElement).toBe(confirmBtn);

    // Retry confirm
    await act(async () => {
      fireEvent.click(confirmBtn);
    });
    expect(onConfirm).toHaveBeenCalledTimes(2);

    unmount();
  });

  it('restores focus to previous active element after closing', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    const { rerender, unmount } = render(
      <ConfirmDialog
        open={true}
        title="永久删除"
        description="该操作不可逆。"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    rerender(
      <ConfirmDialog
        open={false}
        title="永久删除"
        description="该操作不可逆。"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(document.activeElement).toBe(trigger);
    document.body.removeChild(trigger);
    unmount();
  });
});

describe('confirmation operation isolation', () => {
  afterEach(cleanup);
  it('rejects two confirmations issued in the same render turn', async () => {
    let resolve!: () => void;
    const onConfirm = vi.fn(() => new Promise<void>((accept) => { resolve = accept; }));
    render(<ConfirmDialog open title="删除" description="不可撤销" onConfirm={onConfirm} onCancel={vi.fn()} />);
    const button = screen.getByRole('button', { name: '确认' });
    act(() => { button.click(); button.click(); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => resolve());
  });
  it('does not expose an earlier operation error after close and reopen', async () => {
    let reject!: (reason: Error) => void;
    const onConfirm = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
    const props = { title: '删除', description: '不可撤销', onConfirm, onCancel: vi.fn() };
    const { rerender } = render(<ConfirmDialog {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    rerender(<ConfirmDialog {...props} open={false} />);
    rerender(<ConfirmDialog {...props} open />);
    await act(async () => reject(new Error('过期请求失败')));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: '确认' }).hasAttribute('disabled')).toBe(false);
  });
});
