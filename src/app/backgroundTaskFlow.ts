import { flowInfo, flowWarn } from './logger';
import { diagnosticInfo, diagnosticWarn } from './logger';
import type { OutboxItem } from './types';
import { invoke } from '../tauriBridge';
import { syncIntervalMs } from '../mailUtils';

const scheduledOutboxStatuses = new Set(['queued', 'scheduled', 'retry', 'sent_remote_pending']);

export function syncModeStatus(syncMode: string) {
  const intervalMs = syncIntervalMs(syncMode);
  if (!intervalMs) return '自动获取新邮件已关闭';
  const minutes = Math.round(intervalMs / 60_000);
  return `自动获取新邮件已启用：每 ${minutes} 分钟`;
}

export function outboxFlowLog(event: string, details: Record<string, unknown> = {}) {
  flowInfo('outbox-flow', event, details);
}

export function outboxFlowWarn(event: string, details: Record<string, unknown> = {}) {
  flowWarn('outbox-flow', event, details);
}

export function fetchTimerLog(event: string, details: Record<string, unknown> = {}) {
  diagnosticInfo('[better-email][fetch-timer]', event, details);
}

export function fetchTimerWarn(event: string, details: Record<string, unknown> = {}) {
  diagnosticWarn('[better-email][fetch-timer]', event, details);
}

export type OutboxInvoke = <T>(command: string) => Promise<T>;

export async function runDueOutboxSmtp(invokeCommand: OutboxInvoke = invoke): Promise<OutboxItem[]> {
  await invokeCommand<OutboxItem[]>('release_due_outbox_items');
  return invokeCommand<OutboxItem[]>('flush_outbox_smtp');
}

export function nextOutboxWakeItem(items: OutboxItem[]): OutboxItem | null {
  let nextItem: OutboxItem | null = null;
  let nextTimestamp = Number.POSITIVE_INFINITY;

  for (const item of items) {
    if (!scheduledOutboxStatuses.has(item.status)) continue;
    const timestamp = item.next_attempt_at ? Date.parse(item.next_attempt_at) : 0;
    if (!Number.isFinite(timestamp) || timestamp >= nextTimestamp) continue;
    nextItem = item;
    nextTimestamp = timestamp;
  }

  return nextItem;
}

export function outboxFlushMessage(items: OutboxItem[]): string {
  let uncertain = 0;
  let sending = 0;
  let failed = 0;
  let blocked = 0;
  let pendingRetry = 0;
  let archivePending = 0;

  for (const item of items) {
    if (item.status === 'send_unknown') {
      uncertain += 1;
    } else if (item.status === 'sending') {
      sending += 1;
    } else if (item.status === 'retry') {
      failed += 1;
      if (item.next_attempt_at) pendingRetry += 1;
    } else if (item.status === 'failed') {
      blocked += 1;
    } else if ((item.status === 'sent_remote_pending' || item.status === 'archiving')) {
      archivePending += 1;
    }
  }

  if (uncertain > 0) {
    return `${uncertain} 封邮件的发送结果未确认，已停止自动重发，请先核对已发送文件夹或向收件人确认`;
  }
  if (sending > 0) {
    return `仍有 ${sending} 封邮件正在发送，请勿重复提交`;
  }
  if (blocked > 0) {
    return `发件暂停，${blocked} 封邮件需要检查账号、收件人或附件`;
  }
  if (failed > 0) {
    return `邮件发送结束，${failed} 封暂未成功${pendingRetry > 0 ? '，已安排下次重试' : ''}`;
  }
  if (archivePending > 0) {
    return `邮件已发送，${archivePending} 封的已发送副本待重试保存`;
  }
  return '发件箱已处理完成';
}

export function outboxStatusCounts(items: OutboxItem[]): Record<string, number> {
  return items.reduce<Record<string, number>>((counts, item) => {
    counts[item.status] = (counts[item.status] ?? 0) + 1;
    return counts;
  }, {});
}
