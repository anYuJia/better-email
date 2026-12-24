import { useEffect, useMemo, useRef, useState } from 'react';
import { registerMobileOverlay } from '../app/mobileOverlayHistory';
import { createPortal } from 'react-dom';
import {
  CalendarClock,
  CalendarDays,
  Clock3,
  Coffee,
  MoonStar,
  X,
} from 'lucide-react';
import {
  buildSnoozeOptions,
  parseFutureDateTimeLocal,
  toDateTimeLocalValue,
} from '../app/snooze';
import './snooze-picker.css';

type SnoozePickerProps = {
  targetCount: number;
  targetLabel: string;
  onConfirm: (snoozedUntil: string) => Promise<string | void> | void;
  onClose: () => void;
};

const presetIcons = {
  'later-today': MoonStar,
  tomorrow: Coffee,
  weekend: CalendarDays,
  'next-week': CalendarClock,
};

export default function SnoozePicker({
  targetCount,
  targetLabel,
  onConfirm,
  onClose,
}: SnoozePickerProps) {
  const now = useMemo(() => new Date(), []);
  const options = useMemo(() => buildSnoozeOptions(now), [now]);
  const [customValue, setCustomValue] = useState(toDateTimeLocalValue(options[1].date));
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const firstOptionRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const confirmButtonRef = useRef<HTMLElement | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const previouslyFocusedRef = useRef<Element | null>(null);

  // 聚焦与背景隔离必须在同一个 effect 中按相反顺序恢复：
  // 先解除 inert/aria-hidden，再把焦点还给触发元素。否则浏览器会
  // 拒绝聚焦仍处于 inert 背景中的按钮，最终焦点落到 body。
  useEffect(() => {
    previouslyFocusedRef.current = document.activeElement;
    firstOptionRef.current?.focus();
    const modal = modalRef.current;
    const container = modal?.parentElement;
    if (!modal || !container) return undefined;
    const siblings = Array.from(container.children).filter((element) => element !== modal);
    const previousBackgroundState = new Map<Element, {
      inert: boolean;
      ariaHidden: string | null;
    }>();
    for (const sibling of siblings) {
      previousBackgroundState.set(sibling, {
        inert: sibling.hasAttribute('inert'),
        ariaHidden: sibling.getAttribute('aria-hidden'),
      });
      sibling.setAttribute('inert', '');
      sibling.setAttribute('aria-hidden', 'true');
    }
    return () => {
      for (const sibling of siblings) {
        const previousState = previousBackgroundState.get(sibling);
        if (!previousState) continue;
        if (previousState.inert) sibling.setAttribute('inert', '');
        else sibling.removeAttribute('inert');
        if (previousState.ariaHidden === null) sibling.removeAttribute('aria-hidden');
        else sibling.setAttribute('aria-hidden', previousState.ariaHidden);
      }
      const previouslyFocused = previouslyFocusedRef.current;
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        try {
          previouslyFocused.focus({ preventScroll: true });
        } catch {
          // 忽略不可聚焦的恢复目标。
        }
      }
    };
  }, []);

  // 焦点循环：Tab/Shift+Tab 在对话框内循环，不逃逸到背景。
  useEffect(() => {
    const modalNode = modalRef.current;
    if (!modalNode) return;
    const modal: HTMLElement = modalNode;
    const focusableSelector =
      'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Tab') return;
      const focusable = Array.from(modal.querySelectorAll<HTMLElement>(focusableSelector))
        .filter((element) => !element.hasAttribute('disabled'));
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!modal.contains(active)) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (event.shiftKey) {
        if (active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    modal.addEventListener('keydown', handleKeyDown);
    return () => modal.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (!submitting) onClose();
      }
    }
    const releaseBack = modalRef.current
      ? registerMobileOverlay(modalRef.current, () => { if (!submitting) onClose(); })
      : undefined;
    // 顶层对话框必须在应用级 Escape 快捷键之前消费事件。
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      releaseBack?.();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose, submitting]);

  useEffect(() => {
    if (submitting) dialogRef.current?.focus({ preventScroll: true });
    else if (confirmButtonRef.current) {
      confirmButtonRef.current.focus({ preventScroll: true });
      confirmButtonRef.current = null;
    }
  }, [submitting]);

  async function confirm(date: Date) {
    confirmButtonRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError('');
    setSubmitting(true);
    try {
      const message = await onConfirm(date.toISOString());
      if (message) setError(message);
    } catch (cause) {
      setError(`稍后处理失败，请重试：${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmCustom() {
    const date = parseFutureDateTimeLocal(customValue);
    if (!date) {
      setError('请选择一个晚于当前时间的日期');
      return;
    }
    setError('');
    await confirm(date);
  }

  return createPortal(
    <div
      className="snooze-backdrop"
      ref={modalRef}
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <section ref={dialogRef} tabIndex={-1} className="snooze-dialog" role="dialog" aria-modal="true" aria-busy={submitting} aria-labelledby="snooze-title">
        <header>
          <span className="snooze-dialog-icon" aria-hidden="true">
            <Clock3 size={19} />
          </span>
          <span>
            <strong id="snooze-title">稍后处理</strong>
            <small>{targetCount > 1 ? `${targetCount} 封邮件` : targetLabel}</small>
          </span>
          <button type="button" aria-label="关闭稍后处理" title="关闭" onClick={onClose} disabled={submitting}>
            <X size={16} />
          </button>
        </header>

        <div className="snooze-preset-grid">
          {options.map((option, index) => {
            const Icon = presetIcons[option.id];
            return (
              <button
                ref={index === 0 ? firstOptionRef : undefined}
                type="button"
                key={option.id}
                data-snooze-preset={option.id}
                disabled={submitting}
                onClick={() => { void confirm(option.date); }}
              >
                <span aria-hidden="true"><Icon size={17} /></span>
                <strong>{option.label}</strong>
                <small>{option.detail}</small>
              </button>
            );
          })}
        </div>

        <div className="snooze-custom">
          <span>
            <strong>自定义时间</strong>
            <small>邮件会在所选时间自动回到收件箱</small>
          </span>
          <div>
            <input
              type="datetime-local"
              aria-label="自定义稍后处理时间"
              value={customValue}
              disabled={submitting}
              min={toDateTimeLocalValue(new Date(Math.floor(Date.now() / 60000) * 60000 + 60000))}
              onChange={(event) => {
                setCustomValue(event.target.value);
                setError('');
              }}
            />
            <button type="button" onClick={() => { void confirmCustom(); }} disabled={submitting}>
              确定
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
      </section>
    </div>,
    document.body,
  );
}
