import { useEffect, useLayoutEffect, useRef, useState, useId } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Trash2,
  X,
} from './icons';
import useModalAccessibility from '../hooks/useModalAccessibility';
import { Button } from './ui/button';
import { errorText } from '../app/errorText';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  subtitle?: string;
  summaryText?: string;
  danger?: boolean;
  confirmText?: string;
  cancelText?: string;
  pendingText?: string;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  description,
  subtitle = '请仔细核对以下信息',
  summaryText,
  danger = true,
  confirmText = '确认',
  cancelText = '取消',
  pendingText = '执行中…',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const generation = useRef(0);

  const titleId = useId();
  const descId = useId();

  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

 // A reused dialog must not expose the previous attempt's transient state.
  useEffect(() => {
    generation.current += 1;
    pendingRef.current = false;
    setPending(false);
    setError(null);
    return () => { generation.current += 1; };
  }, [open]);

  useModalAccessibility({
    open,
    dialogRef,
    backdropRef,
    initialFocusRef: cancelRef,
    onEscape: handleCancelClick,
    escapeDisabled: pending || busy,
  });

  useLayoutEffect(() => {
    if (!open || !error || pending || busy) return;
    const active = document.activeElement;
    if (active === dialogRef.current || active === document.body) {
      confirmRef.current?.focus({ preventScroll: true });
    }
  }, [open, error, pending, busy]);

  if (!open) return null;

  async function handleConfirm() {
    if (pendingRef.current || busy) return;
    pendingRef.current = true;
    const attempt = generation.current;
    dialogRef.current?.focus({ preventScroll: true });
    setPending(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      if (attempt !== generation.current) return;
      pendingRef.current = false;
      setError(errorText(err));
      setPending(false); // Enable retry
    }
  }

  function handleCancelClick() {
    if (pendingRef.current || busy) return;
    onCancel();
  }

  return createPortal(
    <div
      ref={backdropRef}
      className="dialog-backdrop"
      onClick={(event) => {
        if (!pendingRef.current && !busy && event.target === event.currentTarget) {
          onCancel();
        }
      }}
 >
      <section
        ref={dialogRef}
        className="dialog-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        aria-busy={pending || busy || undefined}
        tabIndex={-1}
 >
        <header>
          <span
            className={`dialog-card-mark ${danger ? 'dialog-card-mark-danger' : 'dialog-card-mark-info'}`}
            aria-hidden="true"
 >
            {danger ? <Trash2 size={18} /> : <AlertTriangle size={18} />}
          </span>
          <span className="dialog-card-heading">
            <strong id={titleId}>{title}</strong>
            <small>{subtitle}</small>
          </span>
          <Button
            className="dialog-card-close h-auto w-auto"
            variant="ghost"
            type="button"
            title="关闭"
            aria-label="关闭确认"
            disabled={pending || busy}
            onClick={handleCancelClick}
          >
            <X size={18} />
          </Button>
        </header>
        {summaryText && (
          <div className="dialog-card-summary">
            {summaryText}
          </div>
        )}
        <p id={descId} className="confirm-dialog-description">
          {description}
        </p>

        {error && (
          <div className="confirm-dialog-error" role="alert">
            错误: {error}
          </div>
        )}

        <footer>
          <Button
            ref={cancelRef}
            className="dialog-button dialog-button-secondary h-auto"
            variant="outline"
            type="button"
            disabled={pending || busy}
            onClick={handleCancelClick}
          >
            {cancelText}
          </Button>
          <Button
            ref={confirmRef}
            className={`dialog-button ${danger ? 'dialog-button-danger' : 'dialog-button-primary'} h-auto`}
            variant={danger ? 'destructive' : 'default'}
            type="button"
            disabled={pending || busy}
            onClick={handleConfirm}
          >
            {pending ? pendingText : confirmText}
          </Button>
        </footer>
      </section>
    </div>,
    document.body
  );
}
