import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import {
  syncStatusLabel,
  type NotificationPolicy,
} from '../mailUtils';
import {
  invoke,
} from '../tauriBridge';
import {
  fetchTimerLog,
  fetchTimerWarn,
} from '../app/backgroundTaskFlow';
import { formatInvokeError } from '../app/accountConnectionFlows';
import type {
  Account,
  AccountScope,
  BackgroundTask,
  BackgroundTaskKind,
  FilterMode,
  Folder,
  MessageSummary,
  OutboxItem,
  SearchScope,
  SyncRun,
  SyncSchedulePlan,
} from '../app/types';
import type { PendingSendUndo } from '../components/UndoSnackbarStack';
import useBackgroundScheduler from './useBackgroundScheduler';
import useNewMailNotifier from './useNewMailNotifier';
import useOutboxFlush from './useOutboxFlush';
import type { MailboxRefreshRequest } from './useAppMetaLoader';
import { IPC } from '../ipc/commands';
import { waitForBackgroundTask } from '../app/waitForBackgroundTask';
import { errorText } from '../app/errorText';

type LoadMetaResult = {
  folderId: number | null;
  folders: Folder[];
};

type UseBackgroundTaskCoordinatorOptions = {
  automaticProcessingEnabled?: boolean;
  account: Account | null;
  accountScope: AccountScope;
  mailboxRefreshRef: MutableRefObject<number>;
  folderId: number | null;
  query: string;
  filter: FilterMode;
  messages: MessageSummary[];
  outbox: OutboxItem[];
  notificationPolicy: NotificationPolicy;
  setOutbox: Dispatch<SetStateAction<OutboxItem[]>>;
  setBackgroundTasks: Dispatch<SetStateAction<BackgroundTask[]>>;
  setBackgroundSyncStatus: Dispatch<SetStateAction<string>>;
  setSyncSchedulePlan: Dispatch<SetStateAction<SyncSchedulePlan | null>>;
  setSyncRuns?: Dispatch<SetStateAction<SyncRun[]>>;
  setLastNewMailNotice: Dispatch<SetStateAction<string | null>>;
  setNotificationStatus: Dispatch<SetStateAction<string>>;
  setPendingSendUndo: Dispatch<SetStateAction<PendingSendUndo | null>>;
  setStatus: Dispatch<SetStateAction<string>>;
  showToast: (text: string, tone?: 'success' | 'error' | 'info') => void;
  loadMeta: (
    nextFolderId?: number | null,
    nextScope?: AccountScope,
    options?: {
      mode?: 'full' | 'mailbox';
      mailboxRequest?: MailboxRefreshRequest;
    },
  ) => Promise<LoadMetaResult>;
  loadMessages: (
    nextFolderId?: number | null,
    nextQuery?: string,
    nextFilter?: FilterMode,
    nextScope?: AccountScope,
    refreshId?: number,
    nextLimit?: number,
    nextSearchScope?: SearchScope,
    nextIncludeThreads?: boolean,
    mailboxRequest?: MailboxRefreshRequest,
  ) => Promise<MessageSummary[]>;
  releaseDueSnoozedMessages: () => Promise<{ released_count: number }>;
};

type CurrentCoordinatorState = Pick<
  UseBackgroundTaskCoordinatorOptions,
  | 'accountScope'
  | 'folderId'
  | 'query'
  | 'filter'
  | 'messages'
  | 'notificationPolicy'
  | 'loadMeta'
  | 'loadMessages'
  | 'releaseDueSnoozedMessages'
>;

function completedSyncMessage(run: SyncRun, summary: string): string {
  if (run.status.endsWith('_failed') || run.status.endsWith('_partial')) {
    throw new Error(run.message || '部分邮件未能同步');
  }
  return summary;
}

/** 进度轮询间隔：消费 Rust 写入的文件夹/批次级进度。 */
const PROGRESS_POLL_INTERVAL_MS = 1500;
/** 渐进式界面刷新节流：只做轻量当前列表刷新，元数据留到最终完成。 */
const PROGRESS_REFRESH_MIN_INTERVAL_MS = 4500;

export default function useBackgroundTaskCoordinator({
  automaticProcessingEnabled = true,
  account,
  accountScope,
  mailboxRefreshRef,
  folderId,
  query,
  filter,
  messages,
  outbox,
  notificationPolicy,
  setOutbox,
  setBackgroundTasks,
  setBackgroundSyncStatus,
  setSyncSchedulePlan,
  setSyncRuns,
  setLastNewMailNotice,
  setNotificationStatus,
  setPendingSendUndo,
  setStatus,
  showToast,
  loadMeta,
  loadMessages,
  releaseDueSnoozedMessages,
}: UseBackgroundTaskCoordinatorOptions) {
  const manualRefreshes = useRef(new Map<AccountScope, Promise<void>>());
  const backgroundSyncRef = useRef(false);
  const backgroundTaskWorkerRef = useRef(false);
  const currentRef = useRef<CurrentCoordinatorState>({
    accountScope,
    folderId,
    query,
    filter,
    messages,
    notificationPolicy,
    loadMeta,
    loadMessages,
    releaseDueSnoozedMessages,
  });
  currentRef.current = {
    accountScope,
    folderId,
    query,
    filter,
    messages,
    notificationPolicy,
    loadMeta,
    loadMessages,
    releaseDueSnoozedMessages,
  };

  const createMailboxRefreshRequest = useCallback((): MailboxRefreshRequest => {
    const current = currentRef.current;
    return {
      id: mailboxRefreshRef.current,
      scope: current.accountScope,
    };
  }, [mailboxRefreshRef]);

  const isMailboxRefreshCurrent = useCallback((mailboxRequest: MailboxRefreshRequest): boolean => {
    return (
      mailboxRequest.id === mailboxRefreshRef.current
      && mailboxRequest.scope === currentRef.current.accountScope
    );
  }, [mailboxRefreshRef]);

  const isAccountSyncRefreshCurrent = useCallback((
    task: BackgroundTask,
    mailboxRequest: MailboxRefreshRequest,
  ): boolean => {
    if (!isMailboxRefreshCurrent(mailboxRequest)) return false;
    const currentScope = currentRef.current.accountScope;
    return currentScope === 'all' || task.account_id === currentScope;
  }, [isMailboxRefreshCurrent]);

  const getCurrentMessages = useCallback(() => currentRef.current.messages, []);

  const refreshMailboxContext = useCallback(async () => {
    const current = currentRef.current;
    const mailboxRequest = createMailboxRefreshRequest();
    const meta = await current.loadMeta(current.folderId, current.accountScope, {
      mode: 'mailbox',
      mailboxRequest,
    });
    if (!isMailboxRefreshCurrent(mailboxRequest)) return;
    await current.loadMessages(
      meta.folderId,
      current.query,
      current.filter,
      current.accountScope,
      mailboxRequest.id,
      undefined,
      undefined,
      undefined,
      mailboxRequest,
    );
  }, [createMailboxRefreshRequest, isMailboxRefreshCurrent]);

  const { notifyNewMail } = useNewMailNotifier({
    notificationPolicy,
    getCurrentMessages,
    setLastNewMailNotice,
    setNotificationStatus,
  });
  const {
    flushOutboxDryRun,
    flushOutboxSmtp,
    sendDueOutboxItems,
  } = useOutboxFlush({
    setOutbox,
    setStatus,
    refreshMailboxContext,
  });

  const refreshBackgroundTasks = useCallback(async () => {
    const tasks = await invoke<BackgroundTask[]>(IPC.ListBackgroundTasks);
    setBackgroundTasks(tasks);
    return tasks;
  }, [setBackgroundTasks]);

  const runBackgroundSync = useCallback(async (
    reason: 'manual' | 'timer',
    taskId?: number,
  ): Promise<string> => {
    if (backgroundSyncRef.current) {
      fetchTimerLog('sync skipped: already running', { reason });
      return '同步任务已在运行';
    }
    backgroundSyncRef.current = true;
    const current = currentRef.current;
    const mailboxRequest = createMailboxRefreshRequest();
    const syncAccountId = current.accountScope === 'all' ? null : current.accountScope;
    const startedAt = performance.now();
    let pollTimer: number | undefined;
    if (taskId) {
      let polling = false;
      pollTimer = window.setInterval(async () => {
        if (polling) return;
        polling = true;
        try {
          const latest = await invoke<BackgroundTask>(IPC.GetBackgroundTask, { taskId });
          setBackgroundTasks((currentTasks) => (
            currentTasks.some((item) => item.id === latest.id)
              ? currentTasks.map((item) => (item.id === latest.id ? latest : item))
              : currentTasks
          ));
          if (latest.status !== 'running') {
            window.clearInterval(pollTimer);
            return;
          }
          if (latest.message) {
            setBackgroundSyncStatus(`${latest.message}…`);
          }
        } catch {
          window.clearInterval(pollTimer);
        } finally {
          polling = false;
        }
      }, PROGRESS_POLL_INTERVAL_MS)
    }
    fetchTimerLog('sync start', {
      reason,
      accountId: syncAccountId,
      folderId: current.folderId,
      scope: current.accountScope,
      query: current.query.trim() || null,
      filter: current.filter,
    });
    setBackgroundSyncStatus(reason === 'timer' ? '后台同步中…' : '手动同步中…');
    try {
      const plan = await invoke<SyncSchedulePlan>(IPC.GetSyncSchedulePlan, { accountId: syncAccountId });
      fetchTimerLog('sync plan', {
        reason,
        accountId: syncAccountId,
        totalAccounts: plan.total_accounts,
        batchAccounts: plan.batch_accounts.map((item) => item.id),
        delayedAccounts: plan.delayed_accounts.map((item) => item.id),
      });
      if (isMailboxRefreshCurrent(mailboxRequest)) {
        setSyncSchedulePlan(plan);
        setBackgroundSyncStatus(
          plan.total_accounts > 1
            ? `同步中：本轮 ${plan.batch_accounts.length}/${plan.total_accounts} 个账号`
            : reason === 'timer'
              ? '后台同步中…'
              : '手动同步中…',
        );
      }
      const run = await invoke<SyncRun>(IPC.SyncImapHeaders, {
        accountId: syncAccountId,
        ...(taskId ? { taskId } : {}),
      });
      const released = await current.releaseDueSnoozedMessages();
      setSyncRuns?.((existing) => [run, ...existing].slice(0, 10));
      const summary =
        released.released_count > 0
          ? `${syncStatusLabel(run)}；已恢复 ${released.released_count} 封稍后邮件`
          : syncStatusLabel(run);
      if (!isMailboxRefreshCurrent(mailboxRequest)) {
        fetchTimerLog('sync refresh skipped (mailbox changed)', {
          reason,
          accountId: syncAccountId,
          requestScope: mailboxRequest.scope,
          currentScope: currentRef.current.accountScope,
          requestRefreshId: mailboxRequest.id,
          currentRefreshId: mailboxRefreshRef.current,
        });
        return completedSyncMessage(run, summary);
      }
      let meta: LoadMetaResult;
      try {
        meta = await current.loadMeta(current.folderId, current.accountScope, {
          mode: 'mailbox',
          mailboxRequest,
        });
      } catch (error) {
        if (!isMailboxRefreshCurrent(mailboxRequest)) {
          fetchTimerLog('sync metadata refresh error discarded after mailbox change', {
            reason,
            accountId: syncAccountId,
            error: String(error),
          });
          return completedSyncMessage(run, summary);
        }
        throw error;
      }
      if (!isMailboxRefreshCurrent(mailboxRequest)) return completedSyncMessage(run, summary);
      let latestMessages: MessageSummary[];
      try {
        latestMessages = await current.loadMessages(
          meta.folderId,
          current.query,
          current.filter,
          current.accountScope,
          mailboxRequest.id,
          undefined,
          undefined,
          undefined,
          mailboxRequest,
        );
      } catch (error) {
        if (!isMailboxRefreshCurrent(mailboxRequest)) {
          fetchTimerLog('sync message refresh error discarded after mailbox change', {
            reason,
            accountId: syncAccountId,
            error: String(error),
          });
          return completedSyncMessage(run, summary);
        }
        throw error;
      }
      if (!isMailboxRefreshCurrent(mailboxRequest)) return completedSyncMessage(run, summary);
      setBackgroundSyncStatus(summary);
      await notifyNewMail(run, latestMessages);
      fetchTimerLog('sync done', {
        reason,
        accountId: syncAccountId,
        status: run.status,
        scannedFolders: run.scanned_folders,
        importedMessages: run.imported_messages,
        releasedSnoozedMessages: released.released_count,
        visibleMessages: latestMessages.length,
        durationMs: Math.round(performance.now() - startedAt),
      });
      const result = completedSyncMessage(run, summary);
      if (reason === 'manual') {
        setStatus(released.released_count > 0 ? `${run.message} 已恢复 ${released.released_count} 封稍后邮件。` : run.message);
      }
      return result;
    } catch (error) {
      const message = errorText(error);
      fetchTimerWarn('sync failed', {
        reason,
        accountId: syncAccountId,
        error: message,
        durationMs: Math.round(performance.now() - startedAt),
      });
      if (isMailboxRefreshCurrent(mailboxRequest)) {
        setBackgroundSyncStatus(`后台同步暂停：${message}`);
      }
      throw error;
    } finally {
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
      backgroundSyncRef.current = false;
    }
  }, [
    createMailboxRefreshRequest,
    isMailboxRefreshCurrent,
    mailboxRefreshRef,
    notifyNewMail,
    setBackgroundTasks,
    setBackgroundSyncStatus,
    setStatus,
    setSyncRuns,
    setSyncSchedulePlan,
  ]);

  /**
   * 安全检查点之后的界面刷新：仅当任务绑定账号仍是当前账号（或当前为
   * 统一邮箱视图）时才把同步结果写入当前界面，避免 A 账号的任务覆盖 B 账号。
   */
  const applyAccountSyncRefresh = useCallback(async (task: BackgroundTask, fullRefresh = true): Promise<void> => {
    const current = currentRef.current;
    const mailboxRequest = createMailboxRefreshRequest();
    if (!isAccountSyncRefreshCurrent(task, mailboxRequest)) {
      fetchTimerLog('account sync refresh skipped (account switched)', {
        taskId: task.id,
        taskAccountId: task.account_id,
        currentScope: current.accountScope,
        mailboxRefreshId: mailboxRequest.id,
      });
      return;
    }

    let resolvedFolderId = current.folderId;
    if (fullRefresh) {
      let meta: LoadMetaResult;
      try {
        meta = await current.loadMeta(current.folderId, current.accountScope, {
          mode: 'mailbox',
          mailboxRequest,
        });
      } catch (error) {
        if (!isAccountSyncRefreshCurrent(task, mailboxRequest)) {
          fetchTimerLog('account sync refresh error discarded after account switch', {
            taskId: task.id,
            taskAccountId: task.account_id,
            error: String(error),
          });
          return;
        }
        throw error;
      }

      if (!isAccountSyncRefreshCurrent(task, mailboxRequest)) {
        fetchTimerLog('account sync refresh discarded after metadata load', {
          taskId: task.id,
          taskAccountId: task.account_id,
          currentScope: currentRef.current.accountScope,
          mailboxRefreshId: mailboxRequest.id,
          currentMailboxRefreshId: mailboxRefreshRef.current,
        });
        return;
      }
      resolvedFolderId = meta.folderId;
    }

    try {
      await current.loadMessages(
        resolvedFolderId,
        current.query,
        current.filter,
        current.accountScope,
        mailboxRequest.id,
        undefined,
        undefined,
        undefined,
        mailboxRequest,
      );
    } catch (error) {
      if (!isAccountSyncRefreshCurrent(task, mailboxRequest)) {
        fetchTimerLog('account sync message refresh error discarded after account switch', {
          taskId: task.id,
          taskAccountId: task.account_id,
          error: String(error),
        });
        return;
      }
      throw error;
    }
  }, [createMailboxRefreshRequest, isAccountSyncRefreshCurrent, mailboxRefreshRef]);

  /**
   * 账号绑定的同步任务：始终以明确的 account_id 同步并携带 task_id 取消令牌，
   * 绝不落到「未绑定账号」的旧任务模型（避免同步到其他账号）。
   * 执行期间轮询任务进度，按文件夹/批次逐步刷新界面。
   */
  const runAccountSyncTask = useCallback(async (task: BackgroundTask): Promise<string> => {
    const accountId = task.account_id;
    if (!accountId) return runBackgroundSync('manual', task.id);
    const startedAt = performance.now();
    fetchTimerLog('account sync start', {
      taskId: task.id,
      accountId,
      source: task.source,
    });
    setBackgroundSyncStatus(
      task.source === 'initial' ? '正在同步文件夹和邮件头…' : `${task.title}执行中…`,
    );

    // 进度轮询：消费 Rust 写入的文件夹/批次级进度，并渐进刷新当前可见界面。
    let lastProgress = -1;
    let lastRefreshAt = 0;
    let polling = false;
    let progressiveRefreshInFlight = false;
    const pollTimer = window.setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const latest = await invoke<BackgroundTask>(IPC.GetBackgroundTask, { taskId: task.id });
        setBackgroundTasks((current) => (
          current.some((item) => item.id === latest.id)
            ? current.map((item) => (item.id === latest.id ? latest : item))
            : current
        ));
        if (latest.status !== 'running') {
          window.clearInterval(pollTimer);
          return;
        }
        if (latest.progress !== lastProgress && latest.message) {
          lastProgress = latest.progress;
          setBackgroundSyncStatus(
            task.source === 'initial' ? `${latest.message}…` : `${latest.message}…`,
          );
          const now = performance.now();
          if (
            now - lastRefreshAt > PROGRESS_REFRESH_MIN_INTERVAL_MS
            && !progressiveRefreshInFlight
            && (typeof document === 'undefined' || document.visibilityState !== 'hidden')
          ) {
            lastRefreshAt = now;
            progressiveRefreshInFlight = true;
            // 进度阶段只刷新当前列表；完整 metadata 在完成后的最终刷新统一提交。
            void applyAccountSyncRefresh(task, false)
              .catch((error) => {
                fetchTimerWarn('progressive refresh failed', {
                  taskId: task.id,
                  accountId: task.account_id,
                  error: String(error),
                });
              })
              .finally(() => {
                progressiveRefreshInFlight = false;
              });
          }
        }
      } catch {
        window.clearInterval(pollTimer);
      } finally {
        polling = false;
      }
    }, PROGRESS_POLL_INTERVAL_MS);

    try {
      const run = await invoke<SyncRun>(IPC.SyncImapHeaders, { accountId, taskId: task.id });
      setSyncRuns?.((existing) => [run, ...existing].slice(0, 10));
      fetchTimerLog('account sync done', {
        taskId: task.id,
        accountId,
        status: run.status,
        scannedFolders: run.scanned_folders,
        importedMessages: run.imported_messages,
        durationMs: Math.round(performance.now() - startedAt),
      });
      // 完成后最终刷新一次界面（绑定账号仍是当前账号时生效）。
      await applyAccountSyncRefresh(task);
      return completedSyncMessage(run, syncStatusLabel(run));
    } finally {
      window.clearInterval(pollTimer);
    }
  }, [applyAccountSyncRefresh, runBackgroundSync, setBackgroundSyncStatus, setBackgroundTasks, setSyncRuns]);

  const runOutboxSmtpTask = useCallback(async (task: BackgroundTask, execute: () => Promise<string>): Promise<string> => {
    setBackgroundSyncStatus(
      task.source === 'initial'
        ? `${task.title}执行中…`
        : task.source === 'timer'
          ? '正在处理定时发送队列…'
          : `${task.title}执行中…`,
    );

    let lastProgress = -1;
    let lastMessage = '';
    let polling = false;
    const pollTimer = window.setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const latest = await invoke<BackgroundTask>(IPC.GetBackgroundTask, { taskId: task.id });
        setBackgroundTasks((current) => (
          current.some((item) => item.id === latest.id)
            ? current.map((item) => (item.id === latest.id ? latest : item))
            : current
        ));
        if (latest.status !== 'running') {
          window.clearInterval(pollTimer);
          return;
        }
        if ((latest.progress !== lastProgress || latest.message !== lastMessage) && latest.message) {
          lastProgress = latest.progress;
          lastMessage = latest.message;
          setBackgroundSyncStatus(`${latest.message}…`);
        }
      } catch {
        window.clearInterval(pollTimer);
      } finally {
        polling = false;
      }
    }, PROGRESS_POLL_INTERVAL_MS);

    try {
      return await execute();
    } finally {
      window.clearInterval(pollTimer);
    }
  }, [setBackgroundSyncStatus, setBackgroundTasks]);

  /**
   * 所有带 account_id 的同步任务都必须按该账号执行（不能只对
   * source === 'initial' 特判）；只有未绑定账号的同步才走全局路径。
   */
  const executeBackgroundTask = useCallback(async (task: BackgroundTask): Promise<string> => {
    if (task.kind === 'sync') {
      if (task.account_id != null) {
        return runAccountSyncTask(task);
      }
      return runBackgroundSync(task.source === 'timer' ? 'timer' : 'manual', task.id);
    }
    if (task.kind === 'outbox-smtp' && task.source === 'timer') {
      return runOutboxSmtpTask(task, async () => {
        const dueIds = new Set(outbox.filter(item => ['queued', 'scheduled', 'retry'].includes(item.status)
          && (!item.next_attempt_at || Date.parse(item.next_attempt_at) <= Date.now())).map(item => item.id));
        const result = await sendDueOutboxItems(task.id);
        const affected = result.items.filter(item => dueIds.has(item.id));
        if (affected.some(item => item.status === 'send_unknown')) {
          showToast('发送结果待确认，请在发件箱核对后再操作', 'error');
        } else if (affected.some(item => ['retry', 'failed'].includes(item.status))) {
          showToast('部分邮件发送未完成，请在发件箱查看原因', 'error');
        }
        if (affected.some(item => ['sent_remote_pending', 'archiving'].includes(item.status))) {
          showToast('邮件已发送，已发送副本待保存', 'info');
        } else if (affected.some(item => item.status === 'sent')) {
          showToast('邮件已发送');
        }
        return result.message;
      });
    }
    if (task.kind === 'outbox-smtp') {
      return runOutboxSmtpTask(task, async () => flushOutboxSmtp(task.id));
    }
    return flushOutboxDryRun();
  }, [flushOutboxDryRun, flushOutboxSmtp, outbox, runAccountSyncTask, runBackgroundSync, runOutboxSmtpTask, sendDueOutboxItems, showToast]);

  const drainBackgroundTaskQueue = useCallback(async () => {
    if (backgroundTaskWorkerRef.current) return;
    backgroundTaskWorkerRef.current = true;
    try {
      while (true) {
        const nextTask = await invoke<BackgroundTask | null>(IPC.NextBackgroundTask);
        if (!nextTask) break;

        // 原子领取：已取消的 queued 任务在此处失败，保持 cancelled 并继续。
        let runningTask: BackgroundTask;
        try {
          runningTask = await invoke<BackgroundTask>(IPC.MarkBackgroundTaskRunning, { taskId: nextTask.id });
        } catch {
          await refreshBackgroundTasks();
          continue;
        }
        if (runningTask.status !== 'running') {
          await refreshBackgroundTasks();
          continue;
        }
        await refreshBackgroundTasks();
        setBackgroundSyncStatus(`${runningTask.title}执行中…`);
        try {
          const message = await executeBackgroundTask(runningTask);
          // 安全检查点：执行期间被请求取消则放弃本次结果。
          const cancelled = await invoke<boolean>(IPC.ConsumeBackgroundTaskCancel, {
            taskId: runningTask.id,
          });
          if (cancelled) {
            await refreshBackgroundTasks();
            setBackgroundSyncStatus(`${runningTask.title}已取消`);
            continue;
          }
          if (runningTask.kind === 'sync' && runningTask.account_id != null) {
            // 同步成功但界面刷新失败：不得默默标记 done，保留失败可重试状态。
            await applyAccountSyncRefresh(runningTask);
          }
          await invoke<BackgroundTask>(IPC.CompleteBackgroundTask, {
            taskId: runningTask.id,
            message,
          });
          await refreshBackgroundTasks();
          setBackgroundSyncStatus(message);
        } catch (error) {
          const message = formatInvokeError(error);
          // 失败也可能是执行期间请求取消（Rust 安全点中止）：优先落为已取消。
          const cancelled = await invoke<boolean>(IPC.ConsumeBackgroundTaskCancel, {
            taskId: runningTask.id,
          }).catch(() => false);
          if (cancelled) {
            await refreshBackgroundTasks();
            setBackgroundSyncStatus(`${runningTask.title}已取消`);
            continue;
          }
          const failed = await invoke<BackgroundTask>(IPC.FailBackgroundTask, {
            taskId: runningTask.id,
            message,
          }).catch(() => null);
          if (!failed) {
            await refreshBackgroundTasks();
            continue;
          }
          await refreshBackgroundTasks();
          setBackgroundSyncStatus(
            runningTask.kind === 'sync'
              ? `${runningTask.title}失败：${message}，可重试`
              : `${runningTask.title}失败：${message}`,
          );
          // The mailbox refresh caller owns its persistent retry notice.
          const mailboxWillReport = runningTask.kind === 'sync' && manualRefreshes.current.has(runningTask.account_id ?? 'all');
          if (runningTask.source === 'manual' && !mailboxWillReport) setStatus(message);
        }
      }
    } finally {
      backgroundTaskWorkerRef.current = false;
    }
  }, [
    applyAccountSyncRefresh,
    executeBackgroundTask,
    refreshBackgroundTasks,
    setBackgroundSyncStatus,
    setStatus,
  ]);

  // 应用重启恢复：drain 残留的排队任务（运行中任务已在 Rust 迁移时标为失败）。
  useEffect(() => {
    if (!automaticProcessingEnabled) return;
    void drainBackgroundTaskQueue();
  }, [automaticProcessingEnabled, drainBackgroundTaskQueue]);

  const enqueueBackgroundTask = useCallback(async (
    kind: BackgroundTaskKind,
    source: 'manual' | 'timer' = 'manual',
  ) => {
    fetchTimerLog('enqueue start', { kind, source });
    const task = await invoke<BackgroundTask>(IPC.EnqueueBackgroundTask, { input: { kind, source } });
    const tasks = await refreshBackgroundTasks();
    const isReusedActiveTask = task.status !== 'queued';
    fetchTimerLog('enqueue done', {
      kind: task.kind,
      source: task.source,
      taskId: task.id,
      taskStatus: task.status,
      queuedTasks: tasks.filter((item) => item.status === 'queued').length,
    });
    setBackgroundSyncStatus(
      isReusedActiveTask
        ? `${task.title}正在后台进行`
        : task.kind === 'sync' ? `${task.title} 已入队，将在后台分批同步` : `${task.title}已入队，将在后台处理`,
    );
    if (tasks.some((item) => item.status === 'queued')) void drainBackgroundTaskQueue();
    return task;
  }, [drainBackgroundTaskQueue, refreshBackgroundTasks, setBackgroundSyncStatus]);

  const enqueueAccountSyncTask = useCallback(async (
    accountId: number,
    source: 'manual' | 'initial',
  ) => {
    const task = await invoke<BackgroundTask>(IPC.EnqueueAccountBackgroundTask, {
      input: { kind: 'sync', source, account_id: accountId },
    });
    const tasks = await refreshBackgroundTasks();
    setBackgroundSyncStatus(
      task.status === 'queued'
        ? `${task.title}已入队，将在后台分批同步`
        : `${task.title}正在后台分批同步`,
    );
    if (tasks.some((item) => item.status === 'queued')) {
      void drainBackgroundTaskQueue();
    }
    return task;
  }, [drainBackgroundTaskQueue, refreshBackgroundTasks, setBackgroundSyncStatus]);

  const enqueueManualSync = useCallback(async () => {
    const selectedScope = currentRef.current.accountScope;
    if (selectedScope === 'all') {
      return enqueueBackgroundTask('sync', 'manual');
    }
    return enqueueAccountSyncTask(selectedScope, 'manual');
  }, [enqueueAccountSyncTask, enqueueBackgroundTask]);

  const refreshWaiters = useRef(new Set<AbortController>());
  useEffect(() => () => {
    refreshWaiters.current.forEach((controller) => controller.abort());
    refreshWaiters.current.clear();
  }, []);

  const enqueueManualSyncAndWait = useCallback((): Promise<void> => {
    const scope = currentRef.current.accountScope;
    const existing = manualRefreshes.current.get(scope);
    if (existing) return existing;
    const controller = new AbortController();
    refreshWaiters.current.add(controller);
    const completion = (async () => {
      const task = await enqueueManualSync();
      await waitForBackgroundTask(task.id, { signal: controller.signal });
    })().finally(() => {
      refreshWaiters.current.delete(controller);
      if (manualRefreshes.current.get(scope) === completion) manualRefreshes.current.delete(scope);
    });
    manualRefreshes.current.set(scope, completion);
    return completion;
  }, [enqueueManualSync]);

  /**
   * 登录完成后的首次同步入口：绑定明确 account_id，
   * 同步与首次引导并行执行，不阻塞进入应用。
   */
  const enqueueAccountInitialSync = useCallback(async (accountId: number) => {
    fetchTimerLog('enqueue account initial sync start', { accountId });
    return enqueueAccountSyncTask(accountId, 'initial');
  }, [enqueueAccountSyncTask]);

  const retryBackgroundTask = useCallback(async (taskId: number) => {
    const task = await invoke<BackgroundTask>(IPC.RetryBackgroundTask, { taskId });
    await refreshBackgroundTasks();
    setBackgroundSyncStatus(`${task.title}已重新排队，正在重试`);
    void drainBackgroundTaskQueue();
    return task;
  }, [drainBackgroundTaskQueue, refreshBackgroundTasks, setBackgroundSyncStatus]);

  const cancelBackgroundTask = useCallback(async (taskId: number) => {
    const task = await invoke<BackgroundTask>(IPC.CancelBackgroundTask, { taskId });
    await refreshBackgroundTasks();
    // 排队中的任务立即取消；运行中的任务进入「正在取消」状态，绝不谎称已取消。
    setBackgroundSyncStatus(
      task.status === 'cancelled' || task.cancel_requested
        ? task.status === 'cancelled'
          ? `${task.title}已取消`
          : `${task.title}正在取消…`
        : `${task.title}已取消`,
    );
    return task;
  }, [refreshBackgroundTasks, setBackgroundSyncStatus]);


  const handleSnoozeReleased = useCallback(() => {
    void loadMeta(folderId, accountScope, { mode: 'mailbox' });
  }, [accountScope, folderId, loadMeta]);

  useBackgroundScheduler({
    enabled: automaticProcessingEnabled,
    account,
    outbox,
    setOutbox,
    setPendingSendUndo,
    setNotificationStatus,
    setBackgroundSyncStatus,
    setStatus,
    enqueueBackgroundTask,
    onSnoozeReleased: handleSnoozeReleased,
  });

  return {
    enqueueBackgroundTask,
    enqueueManualSync,
    enqueueManualSyncAndWait,
    enqueueAccountInitialSync,
    retryBackgroundTask,
    cancelBackgroundTask,
  };
}
