import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ContactSyncLoadingDialog from './ContactSyncLoadingDialog';

afterEach(cleanup);

describe('ContactSyncLoadingDialog', () => {
  it('uses the same loading copy for an active contact scan', () => {
    render(<ContactSyncLoadingDialog open />);

    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('true');
    expect(screen.getByText('正在同步最近联系人')).not.toBeNull();
    expect(screen.getByText('正在从所有邮件中扫描联系人，保存姓名、邮箱和别名')).not.toBeNull();
  });

  it('does not render while scanning is inactive', () => {
    render(<ContactSyncLoadingDialog open={false} />);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('triggers onDismiss when the background button is clicked', () => {
    const onDismiss = vi.fn();
    const view = render(<ContactSyncLoadingDialog open onDismiss={onDismiss} />);

    fireEvent.click(screen.getByRole('button', { name: '在后台继续' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    view.rerender(<ContactSyncLoadingDialog open onDismiss={onDismiss} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    view.rerender(<ContactSyncLoadingDialog open={false} onDismiss={onDismiss} />);
    view.rerender(<ContactSyncLoadingDialog open onDismiss={onDismiss} />);
    expect(screen.getByRole('dialog')).toBeDefined();
  });

  it('triggers onDismiss when Escape key is pressed', () => {
    const onDismiss = vi.fn();
    render(<ContactSyncLoadingDialog open onDismiss={onDismiss} />);

    fireEvent.keyDown(screen.getByRole('button', { name: '在后台继续' }), { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('moves focus into the loading dialog and restores the background on completion', () => {
    const view = render(<><button>写信</button><ContactSyncLoadingDialog open={false} /></>);
    const background = screen.getByRole('button', { name: '写信' });
    background.focus();
    view.rerender(<><button>写信</button><ContactSyncLoadingDialog open /></>);
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    expect(background.hasAttribute('inert')).toBe(true);
    expect(fireEvent.keyDown(dialog, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(dialog);
    view.rerender(<><button>写信</button><ContactSyncLoadingDialog open={false} /></>);
    expect(document.activeElement).toBe(background);
    expect(background.hasAttribute('inert')).toBe(false);
  });
});
