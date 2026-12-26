import type {
  FolderRole,
  Label,
  MessageSummary,
  UndoMessageSnapshot,
} from '../app/types';
import { invoke } from '../tauriBridge';
import { IPC } from '../ipc/commands';
import { errorText } from '../app/errorText';

export type MessageActionContext = 'bulk' | 'thread';

export function uniqueMessages(items: MessageSummary[]) {
  return [...new Map(items.map((message) => [message.id, message])).values()];
}

export function threadMovableMessages(items: MessageSummary[]) {
  return items.filter(
    (message) => !['drafts', 'outbox', 'sent'].includes(message.folder_role),
  );
}

export async function reportAfterMessageRefresh(
  refresh: Promise<void>,
  success: string,
  setStatus: (message: string) => void,
  isCurrent?: () => boolean,
) {
  try {
    await refresh;
    if (!isCurrent || isCurrent()) setStatus(success);
  } catch (error) {
    if (!isCurrent || isCurrent()) {
      setStatus(`${success}，列表刷新失败：${errorText(error)}`);
    }
  }
}

type MessageBatchOptions = {
  snapshots: UndoMessageSnapshot[];
  title: string;
  success: string;
  apply: (id: number) => Promise<unknown>;
  onApplied: (ids: number[], complete: boolean) => void;
  queueUndoAction: (title: string, snapshots: UndoMessageSnapshot[], detail: string) => void;
  refreshAll: () => Promise<void>;
  setStatus: (message: string) => void;
  isCurrent?: () => boolean;
};

// Mail providers can accept the first writes and reject the next. Preserve
// the exact successful prefix before refreshing or reporting a partial result.
export async function runMessageBatch({
  snapshots, title, success, apply, onApplied, queueUndoAction, refreshAll, setStatus, isCurrent,
}: MessageBatchOptions) {
  const completed: UndoMessageSnapshot[] = [];
  let status = success;
  for (const snapshot of snapshots) {
    try {
      await apply(snapshot.id);
      completed.push(snapshot);
    } catch (error) {
      status = `${title}已完成 ${completed.length}/${snapshots.length} 封：${errorText(error)}`;
      break;
    }
  }
  if (completed.length && (!isCurrent || isCurrent())) {
    onApplied(completed.map((item) => item.id), completed.length === snapshots.length);
    queueUndoAction(title, completed, `${completed.length} 封邮件`);
    await reportAfterMessageRefresh(refreshAll(), status, setStatus, isCurrent);
  } else if (completed.length === 0) {
    setStatus(status);
  }
}

export async function moveMessagesToRole(messages: MessageSummary[], role: FolderRole) {
  for (const message of messages) {
    await invoke(IPC.MoveMessageToRole, { messageId: message.id, role });
  }
}

export async function setMessagesRead(messages: MessageSummary[], isRead: boolean) {
  for (const message of messages) {
    await invoke(IPC.SetMessageRead, { messageId: message.id, isRead });
  }
}

export async function setMessagesStarred(messages: MessageSummary[], isStarred: boolean) {
  for (const message of messages) {
    await invoke(IPC.SetMessageStarred, { messageId: message.id, isStarred });
  }
}

export async function toggleMessagesLabel(
  messages: MessageSummary[],
  label: Label,
  shouldRemove: boolean,
) {
  for (const message of messages) {
    const hasLabel = message.labels.includes(label.name);
    if (shouldRemove ? hasLabel : !hasLabel) {
      await invoke(
        shouldRemove ? 'remove_label_from_message' : 'apply_label_to_message',
        {
          messageId: message.id,
          labelId: label.id,
        },
      );
    }
  }
}

export function crossAccountBlockReason(messages: MessageSummary[]): string | null {
  const accountCount = new Set(messages.map((message) => message.account_id)).size;
  return accountCount > 1 ? '不同账号的邮件不能移动到同一文件夹' : null;
}
