import type { ReactNode } from 'react';
import './empty-state.css';

type EmptyStateProps = {
  /** Decorative icon rendered inside the round mark. */
  icon?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  /** Recovery actions; laid out as one wrapping row under the detail line. */
  actions?: ReactNode;
  /** Pane-owned layout modifier (mailbox-empty-state, reader-empty-body, …). */
  className?: string;
  /** Reader states pass role="status"/"alert" so the placeholder is announced
   * when it replaces mail; panes that already own a live region omit it. */
  role?: 'status' | 'alert';
  live?: 'polite' | 'off';
};

/**
 * One empty / no-result / error placeholder for the mailbox list, conversation
 * list, reader body and the unselected reader pane. Layout, padding and
 * typography live in empty-state.css; panes only pick a modifier class.
 */
export default function EmptyState({
  icon,
  title,
  detail,
  actions,
  className,
  role,
  live,
}: EmptyStateProps) {
  return (
    <div
      className={`ui-empty-state${className ? ` ${className}` : ''}`}
      role={role}
      aria-live={live}
    >
      {icon && <div className="empty-state-mark" aria-hidden="true">{icon}</div>}
      <strong>{title}</strong>
      {detail && <span>{detail}</span>}
      {actions && <div className="empty-state-actions">{actions}</div>}
    </div>
  );
}
