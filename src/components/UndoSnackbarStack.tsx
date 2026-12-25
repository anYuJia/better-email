import { Button } from './ui/button';
import {
  RotateCcw,
  X,
} from './icons';
import type { UndoAction } from '../app/types';
import type { SendUndoDelaySeconds } from '../app/appConfig';

export type PendingSendUndo = {
  outboxId: number;
  subject: string;
  expiresAt: string;
  delaySeconds: SendUndoDelaySeconds;
};

type UndoSnackbarStackProps = {
  undoAction: UndoAction | null;
  onUndoAction: () => void;
  onDismissAction: () => void;
};

export default function UndoSnackbarStack({
  undoAction,
  onUndoAction,
  onDismissAction,
}: UndoSnackbarStackProps) {
  if (!undoAction) return null;

  return (
    <div className="snackbar-stack">
      {undoAction && (
        <section className="undo-snackbar" role="status" aria-live="polite" aria-atomic="true">
          <span className="undo-snackbar-icon" aria-hidden="true">
            <RotateCcw size={18} />
          </span>
          <div className="undo-snackbar-copy">
            <strong>{undoAction.title}</strong>
            <span>{undoAction.detail}</span>
          </div>
          <Button
            type="button"
            variant="default"
            className="undo-snackbar-action h-auto"
            aria-label={`撤销${undoAction.title}`}
            onClick={onUndoAction}
          >
            撤销
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="undo-close h-auto w-auto"
            aria-label="关闭撤销提示"
            onClick={onDismissAction}
          >
            <X size={16} />
          </Button>
        </section>
      )}
    </div>
  );
}
