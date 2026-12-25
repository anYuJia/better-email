import { Button } from './ui/button';
import {
  Mail,
  X,
} from './icons';
import { useId, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import useModalAccessibility from '../hooks/useModalAccessibility';
import { registerMobileOverlay } from '../app/mobileOverlayHistory';
import { useComposerStash } from '../app/composerStash';
import type { ComposerSaveResult } from '../app/types';

type ComposerCloseConfirmDialogProps = {
  onClose: () => void;
  onDiscard: () => void;
  onSaveDraft: () => Promise<ComposerSaveResult | void>;
  setOpen: Dispatch<SetStateAction<boolean>>;
};

function formatStashClock(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(date);
}

export default function ComposerCloseConfirmDialog({
  onClose,
  onDiscard,
  onSaveDraft,
  setOpen,
}: ComposerCloseConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const continueButtonRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stash = useComposerStash();
  const stashSavedLabel = stash?.state === 'saved'
    ? `已在本机暂存${stash.savedAt ? ` · ${formatStashClock(stash.savedAt)}` : ''}`
    : '';
  // Distinguish the local stash (recovery point) from the drafts folder so
  // neither label can be mistaken for the other.
  const stashNote = stash?.state === 'saving' ? '正在本机暂存…'
    : stash?.state === 'error' ? '本机暂存失败'
      : stashSavedLabel || '尚未在本机暂存';
  const saveStateLine = stash
    ? `尚未保存到草稿箱 · ${stashNote}`
    : '尚未保存到草稿箱，也尚未在本机暂存';

  function handleClose() {
    if (!pending) onClose();
  }

  async function handleSaveDraft() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const result = await onSaveDraft();
      if (result && result.status !== 'saved') {
        setError(result.message);
        return;
      }
      setOpen(false);
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : String(saveError);
      setError(`保存到草稿箱失败：${message || '未知错误'}`);
    } finally {
      setPending(false);
    }
  }

  useModalAccessibility({
    dialogRef,
    backdropRef,
    initialFocusRef: continueButtonRef,
    onEscape: handleClose,
    escapeDisabled: pending,
  });

  // Back dismisses this confirmation first, before the composer layer below it.
  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    return registerMobileOverlay(dialog, () => handleCloseRef.current());
  }, []);

  return (
    <div
      ref={backdropRef}
      className="dialog-backdrop composer-close-dialog-backdrop"
      onClick={(event) => {
        if (!pending && event.target === event.currentTarget) {
          onClose();
        }
      }}
 >
      <section
        ref={dialogRef}
        className="dialog-card composer-close-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={pending || undefined}
        tabIndex={-1}
 >
        <header>
          <span className="dialog-card-mark dialog-card-mark-info" aria-hidden="true">
            <Mail size={18} />
          </span>
          <span className="dialog-card-heading">
            <strong id={titleId}>保存这封邮件？</strong>
            <small>{saveStateLine}</small>
          </span>
          <Button variant="inherit" size="auto"
            className="dialog-card-close"
            type="button"
            title="关闭"
            aria-label="关闭确认"
            disabled={pending}
            onClick={handleClose}
 >
            <X size={18} />
          </Button>
        </header>
        <p id={descriptionId} className="composer-close-dialog-description">
          保存到草稿箱后可在草稿箱里继续编辑。本机暂存只用于意外关闭后的恢复，不能代替草稿。
        </p>
        {error && (
          <div className="confirm-dialog-error" role="alert">
            {error}
          </div>
        )}
        <footer className="composer-close-dialog-actions">
          <Button variant="inherit" size="auto"
            ref={continueButtonRef}
            className="dialog-button dialog-button-secondary"
            type="button"
            disabled={pending}
            onClick={handleClose}
 >
            继续编辑
          </Button>
          <Button variant="inherit" size="auto"
            className="dialog-button dialog-button-danger-secondary"
            type="button"
            disabled={pending}
            onClick={onDiscard}
 >
            舍弃并关闭
          </Button>
          <Button variant="inherit" size="auto"
            className="dialog-button dialog-button-primary"
            type="button"
            disabled={pending}
            onClick={() => { void handleSaveDraft(); }}
 >
            {pending ? '正在保存到草稿箱…' : '保存到草稿箱并关闭'}
          </Button>
        </footer>
      </section>
    </div>
  );
}
