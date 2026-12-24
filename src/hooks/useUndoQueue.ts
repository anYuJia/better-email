import React from 'react';
import type { UndoAction, UndoMessageSnapshot } from '../app/types';

export default function useUndoQueue(timeoutMs = 7000) {
  const [undoAction, setUndoAction] = React.useState<UndoAction | null>(null);
  const currentActionRef = React.useRef<UndoAction | null>(null);
  const consumedRef = React.useRef<UndoAction | null>(null);
  const timerRef = React.useRef<number | null>(null);

  const clearTimer = React.useCallback(() => {
    if (timerRef.current === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const clearUndoAction = React.useCallback(() => {
    clearTimer();
    currentActionRef.current = null;
    consumedRef.current = null;
    setUndoAction(null);
  }, [clearTimer]);

  const queueUndoAction = React.useCallback((
    title: string,
    snapshots: UndoMessageSnapshot[],
    detail?: string,
    context?: UndoAction['context'],
  ) => {
    if (snapshots.length === 0) return;
    clearTimer();
    consumedRef.current = null;
    const action = {
      id: `${Date.now()}-${snapshots.map((item) => item.id).join('-')}`,
      title,
      detail: detail ?? (snapshots.length === 1 ? snapshots[0].subject : `${snapshots.length} 封邮件`),
      snapshots,
      context,
    };
    currentActionRef.current = action;
    setUndoAction(action);
    timerRef.current = window.setTimeout(clearUndoAction, timeoutMs);
  }, [clearTimer, clearUndoAction, timeoutMs]);

  const consumeUndoAction = React.useCallback(() => {
    const action = currentActionRef.current;
    if (!action) return null;
    currentActionRef.current = null;
    consumedRef.current = action;
    clearTimer();
    setUndoAction(null);
    return action;
  }, [clearTimer]);

  const retryUndoAction = React.useCallback((previous: UndoAction, remaining: UndoMessageSnapshot[]) => {
    if (consumedRef.current !== previous) return false;
    queueUndoAction(
      previous.title,
      remaining,
      remaining.length > 1 ? `剩余 ${remaining.length} 封邮件` : undefined,
      previous.context,
    );
    return true;
  }, [queueUndoAction]);

  React.useEffect(() => clearTimer, [clearTimer]);

  return {
    undoAction,
    clearUndoAction,
    consumeUndoAction,
    retryUndoAction,
    queueUndoAction,
  };
}
