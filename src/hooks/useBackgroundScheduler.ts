import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { Account, OutboxItem, CredentialStatus } from '../app/types';
import type { PendingSendUndo } from '../components/UndoSnackbarStack';
import { syncIntervalMs } from '../mailUtils';
import {
  fetchTimerLog,
  fetchTimerWarn,
  nextOutboxWakeItem,
  outboxFlowLog,
  syncModeStatus,
} from '../app/backgroundTaskFlow';
import { syncRetryDelayMs } from '../app/syncRetryPolicy';
import { isPermissionGranted, invoke } from '../tauriBridge';
import { IPC } from '../ipc/commands';
import { errorText } from '../app/errorText';

type BackgroundSchedulerOptions = {
  enabled?: boolean;
  account: Account | null;
  outbox: OutboxItem[];
  setOutbox: Dispatch<SetStateAction<OutboxItem[]>>;
  setPendingSendUndo: Dispatch<SetStateAction<PendingSendUndo | null>>;
  setNotificationStatus: Dispatch<SetStateAction<string>>;
  setBackgroundSyncStatus: Dispatch<SetStateAction<string>>;
  setStatus: Dispatch<SetStateAction<string>>;
  enqueueBackgroundTask: (kind: 'sync' | 'outbox-smtp', source: 'manual' | 'timer') => Promise<unknown>;
  onSnoozeReleased?: () => void;
};

export default function useBackgroundScheduler({
  enabled = true,
  account,
  outbox,
  setOutbox,
  setPendingSendUndo,
  setNotificationStatus,
  setBackgroundSyncStatus,
  setStatus,
  enqueueBackgroundTask,
  onSnoozeReleased,
}: BackgroundSchedulerOptions) {
  const outboxScheduleTimerRef = useRef<number | null>(null);
  const syncScheduleTimerRef = useRef<number | null>(null);
  const enqueueBackgroundTaskRef = useRef(enqueueBackgroundTask);
  enqueueBackgroundTaskRef.current = enqueueBackgroundTask;
  const onSnoozeReleasedRef = useRef(onSnoozeReleased);
  onSnoozeReleasedRef.current = onSnoozeReleased;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const checkSnoozedMessages = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const result = await invoke<{ released_count: number }>(IPC.ReleaseDueSnoozedMessages, {
          now: new Date().toISOString(),
        });
        if (!cancelled && result && result.released_count > 0) {
          onSnoozeReleasedRef.current?.();
        }
      } catch {
        // Ignored in background polling
      }
    };

    void checkSnoozedMessages();
    const timer = window.setInterval(() => {
      void checkSnoozedMessages();
    }, 15_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    isPermissionGranted()
      .then((granted) => setNotificationStatus(granted ? '系统提醒已启用' : '系统提醒待授权'))
      .catch(() => setNotificationStatus('系统提醒不可用'));
  }, [enabled, setNotificationStatus]);

  useEffect(() => {
    if (!enabled) return;
    if (outboxScheduleTimerRef.current) {
      window.clearTimeout(outboxScheduleTimerRef.current);
      outboxScheduleTimerRef.current = null;
    }

    const nextScheduledItem = nextOutboxWakeItem(outbox);
    if (!nextScheduledItem) return;

    const maxTimerDelay = 2_147_000_000;
    const dueAt = Date.parse(nextScheduledItem.next_attempt_at);
    const timerDelay = Math.min(Math.max(dueAt - Date.now(), 0), maxTimerDelay);
    outboxScheduleTimerRef.current = window.setTimeout(() => {
      outboxScheduleTimerRef.current = null;
      if (dueAt > Date.now()) {
        setOutbox((current) => [...current]);
        return;
      }
      setPendingSendUndo((current) => (
        current?.outboxId === nextScheduledItem.id ? null : current
      ));
      outboxFlowLog('scheduled smtp timer fired', {
        outboxId: nextScheduledItem.id,
        messageId: nextScheduledItem.message_id,
        dueAt: nextScheduledItem.next_attempt_at,
      });
      enqueueBackgroundTaskRef.current('outbox-smtp', 'timer')
        .catch((error) => setStatus(errorText(error)));
    }, timerDelay);

    return () => {
      if (outboxScheduleTimerRef.current) {
        window.clearTimeout(outboxScheduleTimerRef.current);
        outboxScheduleTimerRef.current = null;
      }
    };
  }, [
    enabled,
    outbox,
    setOutbox,
    setPendingSendUndo,
    setStatus,
  ]);

  useEffect(() => {
    if (!enabled) return;
    const intervalMs = syncIntervalMs(account?.sync_mode ?? 'manual');
    if (syncScheduleTimerRef.current) {
      window.clearTimeout(syncScheduleTimerRef.current);
      syncScheduleTimerRef.current = null;
    }
    if (!intervalMs) {
      fetchTimerLog('disabled', {
        accountId: account?.id ?? null,
        email: account?.email ?? null,
        syncMode: account?.sync_mode ?? 'manual',
      });
      setBackgroundSyncStatus(syncModeStatus(account?.sync_mode ?? 'manual'));
      return;
    }

    let cancelled = false;
    let failureAttempt = 0;

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      if (syncScheduleTimerRef.current) {
        window.clearTimeout(syncScheduleTimerRef.current);
      }
      syncScheduleTimerRef.current = window.setTimeout(() => {
        syncScheduleTimerRef.current = null;
        void runScheduledSync();
      }, delayMs);
    };

    const runScheduledSync = async () => {
      if (cancelled) return;
      fetchTimerLog('timer fired', {
        accountId: account?.id ?? null,
        syncMode: account?.sync_mode ?? 'manual',
        failureAttempt,
      });
      try {
        const health = await invoke<CredentialStatus[]>(IPC.ListAccountCredentialStatuses);
        if (cancelled) return;
        if (!health.some((item) => item.exists)) {
          setBackgroundSyncStatus('后台同步已暂停：请在“登录与安全”修复本机凭据');
          scheduleNext(intervalMs);
          return;
        }
        await enqueueBackgroundTaskRef.current('sync', 'timer');
        failureAttempt = 0;
        if (!cancelled) scheduleNext(intervalMs);
      } catch (error) {
        if (cancelled) return;
        failureAttempt += 1;
        const retryDelayMs = syncRetryDelayMs(failureAttempt, intervalMs);
        fetchTimerWarn('enqueue failed; retry scheduled', {
          accountId: account?.id ?? null,
          error: error instanceof Error ? error.message : String(error),
          failureAttempt,
          retryDelayMs,
        });
        setBackgroundSyncStatus(`后台同步暂时失败，${Math.max(1, Math.round(retryDelayMs / 1000))} 秒后重试`);
        setStatus(errorText(error));
        if (!cancelled) scheduleNext(retryDelayMs);
      }
    };

    fetchTimerLog('enabled', {
      accountId: account?.id ?? null,
      email: account?.email ?? null,
      syncMode: account?.sync_mode ?? 'manual',
      intervalMs,
      nextRunAt: new Date(Date.now() + intervalMs).toISOString(),
    });
    setBackgroundSyncStatus(syncModeStatus(account?.sync_mode ?? 'manual'));
    scheduleNext(intervalMs);

    return () => {
      cancelled = true;
      if (syncScheduleTimerRef.current) {
        window.clearTimeout(syncScheduleTimerRef.current);
        syncScheduleTimerRef.current = null;
      }
      fetchTimerLog('cleared', {
        accountId: account?.id ?? null,
        syncMode: account?.sync_mode ?? 'manual',
      });
    };
  }, [
    account?.email,
    account?.id,
    account?.sync_mode,
    enabled,
    setBackgroundSyncStatus,
    setStatus,
  ]);

  return { outboxScheduleTimerRef, syncScheduleTimerRef };
}
