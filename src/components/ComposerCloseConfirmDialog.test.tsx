import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ComposerCloseConfirmDialog from './ComposerCloseConfirmDialog';
import useModalAccessibility from '../hooks/useModalAccessibility';
import type { ComposerSaveResult } from '../app/types';
import { publishComposerStash } from '../app/composerStash';
import { emptyDraft } from '../app/appConfig';

afterEach(() => {
  cleanup();
  publishComposerStash(null);
});

type HarnessProps = {
  onClose?: () => void;
  onDiscard?: () => void;
  onSaveDraft?: () => Promise<ComposerSaveResult | void>;
  closeOnDiscard?: boolean;
};

function Harness({
  onClose = () => undefined,
  onDiscard = () => undefined,
  onSaveDraft = async () => undefined,
  closeOnDiscard = false,
}: HarnessProps) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button id="close-confirm-trigger" type="button" onClick={() => setOpen(true)}>打开关闭确认</button>
      <button id="background-action" type="button">背景操作</button>
      {open && (
        <ComposerCloseConfirmDialog
          setOpen={setOpen}
          onClose={() => {
            setOpen(false);
            onClose();
          }}
          onDiscard={() => {
            if (closeOnDiscard) {
              document.getElementById('background-action')?.removeAttribute('inert');
              setOpen(false);
            }
            onDiscard();
          }}
          onSaveDraft={onSaveDraft}
        />
      )}
    </div>
  );
}

function openDialog() {
  const trigger = screen.getByRole('button', { name: '打开关闭确认' });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

function NestedModalHarness() {
  const [open, setOpen] = useState(true);
  const outerBackdropRef = useRef<HTMLDivElement>(null);
  const outerDialogRef = useRef<HTMLElement>(null);
  useModalAccessibility({
    dialogRef: outerDialogRef,
    backdropRef: outerBackdropRef,
  });
  return (
    <div>
      <div ref={outerBackdropRef} className="composer-backdrop">
        <section ref={outerDialogRef} role="dialog" aria-modal="true" aria-label="写信窗口">
          <button type="button">关闭写信窗口</button>
        </section>
      </div>
      {open && (
        <ComposerCloseConfirmDialog
          setOpen={setOpen}
          onClose={() => setOpen(false)}
          onDiscard={() => setOpen(false)}
          onSaveDraft={async () => undefined}
        />
      )}
    </div>
  );
}

describe('ComposerCloseConfirmDialog modal accessibility', () => {
  it('distinguishes the recovery snapshot from a saved draft', () => {
    render(<Harness />);
    openDialog();

    expect(screen.getByText('尚未保存到草稿箱，也尚未在本机暂存')).not.toBeNull();
    expect(screen.getByText('保存这封邮件？')).not.toBeNull();
    expect(screen.getByText(/本机暂存只用于意外关闭后的恢复/)).not.toBeNull();
    expect(screen.getByRole('button', { name: '舍弃并关闭' })).not.toBeNull();
    expect(screen.getByRole('button', { name: '保存到草稿箱并关闭' })).not.toBeNull();
  });

  it('names the local stash separately from the drafts folder', () => {
    publishComposerStash({
      draft: { ...emptyDraft, subject: '暂存内容' },
      isRichComposer: false,
      saved_at: '2026-08-23T13:17:00.000Z',
      save_state: 'saved',
    });
    render(<Harness />);
    openDialog();
    expect(screen.getByText(/^尚未保存到草稿箱 · 已在本机暂存/)).not.toBeNull();
  });

  it('reports a failed local stash without implying the content was lost', () => {
    publishComposerStash({
      draft: { ...emptyDraft, subject: '暂存失败的内容' },
      isRichComposer: false,
      saved_at: '',
      save_state: 'error',
      save_error: '本地空间不足',
    });
    render(<Harness />);
    openDialog();
    expect(screen.getByText('尚未保存到草稿箱 · 本机暂存失败')).not.toBeNull();
  });

  it('focuses the safe action, isolates the background, and restores focus on close', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);

    const trigger = openDialog();
    const continueButton = screen.getByRole('button', { name: '继续编辑' });
    const backgroundButton = document.getElementById('background-action') as HTMLButtonElement;

    expect(document.activeElement).toBe(continueButton);
    expect(trigger.hasAttribute('inert')).toBe(true);
    expect(trigger.getAttribute('aria-hidden')).toBe('true');
    expect(backgroundButton.hasAttribute('inert')).toBe(true);

    fireEvent.click(continueButton);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.hasAttribute('inert')).toBe(false);
    expect(trigger.hasAttribute('aria-hidden')).toBe(false);
  });

  it('cycles Tab in both directions and brings escaped focus back inside', () => {
    render(<Harness />);
    openDialog();

    const closeButton = screen.getByRole('button', { name: '关闭确认' });
    const saveButton = screen.getByRole('button', { name: '保存到草稿箱并关闭' });
    const backgroundButton = document.getElementById('background-action') as HTMLButtonElement;

    saveButton.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);

    closeButton.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(saveButton);

    backgroundButton.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);
  });

  it('keeps the top confirmation interactive above the composer modal', () => {
    const { container } = render(<NestedModalHarness />);
    const confirmationBackdrop = container.querySelector<HTMLElement>('.dialog-backdrop')!;
    const composerBackdrop = container.querySelector<HTMLElement>('.composer-backdrop')!;
    const closeButton = screen.getByRole('button', { name: '关闭确认' });
    const saveButton = screen.getByRole('button', { name: '保存到草稿箱并关闭' });

    expect(confirmationBackdrop.hasAttribute('inert')).toBe(false);
    expect(confirmationBackdrop.getAttribute('aria-hidden')).toBeNull();
    expect(composerBackdrop.hasAttribute('inert')).toBe(true);
    expect(composerBackdrop.getAttribute('aria-hidden')).toBe('true');

    saveButton.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);
  });

  it('closes on Escape and restores focus to the trigger', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const trigger = openDialog();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('does not resurrect inert owned by an underlying modal that closes in the same commit', () => {
    render(<Harness closeOnDiscard />);
    const backgroundButton = screen.getByRole('button', { name: '背景操作' });
    backgroundButton.setAttribute('inert', '');
    openDialog();

    fireEvent.click(screen.getByRole('button', { name: '舍弃并关闭' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(backgroundButton.hasAttribute('inert')).toBe(false);
    expect(backgroundButton.hasAttribute('aria-hidden')).toBe(false);
  });

  it('announces save failures and enables retry', async () => {
    const onSaveDraft = vi.fn().mockRejectedValue(new Error('磁盘暂时不可写'));
    render(<Harness onSaveDraft={onSaveDraft} />);
    openDialog();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存到草稿箱并关闭' }));
    });

    expect(screen.getByRole('alert').textContent).toBe('保存到草稿箱失败：磁盘暂时不可写');
    expect(screen.getByRole('button', { name: '保存到草稿箱并关闭' }).hasAttribute('disabled')).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存到草稿箱并关闭' }));
    });
    expect(onSaveDraft).toHaveBeenCalledTimes(2);
  });

  it.each(['blocked', 'empty'] as const)('retains the confirmation after a %s save and closes only after success', async (status) => {
    const message = status === 'blocked' ? '附件仍在准备，请稍后重试' : '草稿为空，未保存';
    const onSaveDraft = vi.fn().mockResolvedValueOnce({ status, message }).mockResolvedValueOnce({ status: 'saved' });
    render(<Harness onSaveDraft={onSaveDraft} />);
    openDialog();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存到草稿箱并关闭' })); });
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(screen.getByRole('button', { name: '继续编辑' }).hasAttribute('disabled')).toBe(false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存到草稿箱并关闭' })); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
