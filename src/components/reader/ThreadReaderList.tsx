import { Button } from '../ui/button';
import {
  Archive,
  File,
  Forward,
  MoreHorizontal,
  Reply,
  ReplyAll,
  Star,
  Volume2,
  VolumeX,
} from '../icons';
import {
  buildMessageCollectionActionState,
  collectionActionDetail,
  type MessageCollectionActionEntry,
} from '../../app/messageActionState';
import type { Folder, Label, Message, MessageSummary, ThreadSummary } from '../../app/types';
import { formatDate } from '../../mailUtils';
import {
  buildBulkMessageContextItems,
  type BulkMessageAction,
} from '../messageContextMenu';
import { ContextMenuContent, type ContextMenuItem } from '../ContextMenu';
import SenderIdentity from './SenderIdentity';
import ReaderAccountSource from './ReaderAccountSource';
import ReaderSubject from './ReaderSubject';
import { useDetailsMenu } from '../../hooks/useDetailsMenu';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

const THREAD_MEMBER_PAGE_SIZE = 80;

export type ComposeMode = 'reply' | 'replyAll' | 'forward';

type ThreadReaderListProps = {
  activeThread: ThreadSummary;
  threadMessages: MessageSummary[];
  activeThreadSelected: Message | null;
  selectedId: number | null;
  restoreMemberId?: number | null;
  /** 同一会话从成员视图返回时保留已展开的历史窗口。 */
  restoreVisibleCount?: number;
  onVisibleCountChange?: (count: number) => void;
  showAccountSource?: boolean;
  folders: Folder[];
  labels: Label[];
  onSelectMessage: (messageId: number) => void;
  onRunThreadAction: (action: BulkMessageAction) => void;
  onRequestSnooze: (messages: MessageSummary[]) => void;
  onComposeFromMessage: (message: MessageSummary, mode: ComposeMode) => void;
  onMoveThreadToFolder: (folder: Folder) => void;
  onToggleThreadLabel: (label: Label) => void;
  onToggleThreadMute: () => void;
};

function ThreadReaderList({
  activeThread,
  threadMessages,
  activeThreadSelected,
  selectedId,
  restoreMemberId,
  restoreVisibleCount,
  onVisibleCountChange,
  showAccountSource = false,
  folders,
  labels,
  onSelectMessage,
  onRunThreadAction,
  onRequestSnooze,
  onComposeFromMessage,
  onMoveThreadToFolder,
  onToggleThreadLabel,
  onToggleThreadMute,
}: ThreadReaderListProps) {
  const [visibleCount, setVisibleCount] = useState(() => {
    const index = restoreMemberId == null ? -1 : threadMessages.findIndex((message) => message.id === restoreMemberId);
    return Math.max(
      THREAD_MEMBER_PAGE_SIZE,
      restoreVisibleCount ?? 0,
      index < 0 ? 0 : threadMessages.length - index,
    );
  });
  useEffect(() => {
    onVisibleCountChange?.(visibleCount);
  }, [onVisibleCountChange, visibleCount]);
  const firstVisible = Math.max(0, threadMessages.length - visibleCount);
  const earlierCount = Math.min(THREAD_MEMBER_PAGE_SIZE, firstVisible);
  const stack = useRef<HTMLDivElement>(null);
  const revealId = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (revealId.current === null) return;
    stack.current?.querySelector<HTMLElement>(`[data-message-id="${revealId.current}"]`)?.focus();
    revealId.current = null;
  }, [visibleCount]);
  const threadStates = useMemo(() => {
    const actionState = buildMessageCollectionActionState(threadMessages, 'thread');
    const threadMovableMessages = threadMessages.filter(
      (message) => !['drafts', 'outbox', 'sent'].includes(message.folder_role),
    );

    return {
      actionState,
      threadMovableMessages,
    };
  }, [threadMessages]);

  const moreMenuRef = useRef<HTMLDetailsElement>(null);
  const moreMenu = useDetailsMenu(moreMenuRef, { floating: true });
  const entryByAction = new Map(threadStates.actionState.entries.map((item) => [item.action, item]));
  const starEntry = entryByAction.get(threadStates.actionState.allStarred ? 'unstar' : 'star');
  const archiveEntry = entryByAction.get('archive');
  const runEntry = (item: MessageCollectionActionEntry) => {
    if (item.action === 'snooze') onRequestSnooze(item.messages);
    else onRunThreadAction(item.action);
  };
  const contextItems = buildBulkMessageContextItems({
    selectedMessages: threadMessages,
    movableMessages: threadStates.threadMovableMessages,
    scope: 'thread',
    folders,
    labels,
    onRunBulkAction: onRunThreadAction,
    onRequestSnooze,
    onMoveBulkToFolder: onMoveThreadToFolder,
    onToggleBulkLabel: onToggleThreadLabel,
  }).filter((item) => !['thread-star-state', 'thread-archive'].includes(item.id));
  if (contextItems[0]) contextItems[0].separatorBefore = true;
  contextItems.splice(Math.min(2, contextItems.length), 0, {
    id: 'thread-mute',
    label: activeThread.is_muted ? '取消静音会话' : '静音会话',
    icon: activeThread.is_muted ? <Volume2 size={16} /> : <VolumeX size={16} />,
    separatorBefore: true,
    onSelect: onToggleThreadMute,
  });
  const latest = threadMessages[threadMessages.length - 1];
  const replyTarget = activeThreadSelected?.id === latest?.id ? activeThreadSelected : latest;
  const responseItems: ContextMenuItem[] = [
    {
      id: 'thread-reply-all',
      label: '回复全部',
      icon: <ReplyAll size={16} />,
      disabled: !replyTarget,
      onSelect: () => replyTarget && onComposeFromMessage(replyTarget, 'replyAll'),
    },
    {
      id: 'thread-forward',
      label: '转发最新邮件',
      icon: <Forward size={18} />,
      disabled: !replyTarget,
      onSelect: () => replyTarget && onComposeFromMessage(replyTarget, 'forward'),
    },
  ];
  const threadMenuItems = [...responseItems, ...contextItems];

  return (
    <>
      <header className="reader-header">
        <ReaderSubject subject={activeThread.subject} />
        <p>{activeThread.participants} · {threadMessages.length} 封邮件{activeThread.unread_count > 0 ? ` · ${activeThread.unread_count} 封未读` : ''}</p>
        <div className="reader-actions">
          <div className="reader-action-group reader-response-actions" role="group" aria-label="回复操作">
            <Button variant="inherit" size="auto"
              type="button"
              className="primary-action reader-reply-action"
              title="回复最新邮件"
              disabled={!replyTarget}
              onClick={() => replyTarget && onComposeFromMessage(replyTarget, 'reply')}
 >
              <Reply size={18} />
              <span>回复</span>
            </Button>
          </div>
          <div className="reader-action-group reader-message-actions" role="group" aria-label="整理操作">
            <Button variant="inherit" size="auto"
              className="icon-only-action"
              title={threadStates.actionState.allStarred ? '取消整个会话星标' : '添加整个会话星标'}
              aria-label={threadStates.actionState.allStarred ? '取消整个会话星标' : '添加整个会话星标'}
              onClick={() => starEntry && runEntry(starEntry)}
 >
              <Star size={18} fill={threadStates.actionState.allStarred ? 'currentColor' : 'none'} aria-hidden="true" />
            </Button>
            <Button variant="inherit" size="auto"
              className="icon-only-action"
              aria-label="归档会话中的收件邮件"
              disabled={!archiveEntry}
              title={archiveEntry
                ? `归档 · ${collectionActionDetail(archiveEntry.messages.length, threadStates.actionState.totalCount)}`
                : '会话中没有可归档的邮件'}
              onClick={() => archiveEntry && runEntry(archiveEntry)}
 >
              <Archive size={18} aria-hidden="true" />
            </Button>
          </div>
          <details
            className="reader-more-menu compact-menu"
            ref={moreMenuRef}
            data-floating-menu="true"
 >
            <summary className="icon-only-summary" title="更多会话操作" aria-label="更多会话操作">
              <MoreHorizontal size={18} aria-hidden="true" />
            </summary>
            <div
              className="context-menu-surface context-menu--anchored reader-more-menu-panel"
              data-floating-menu-panel="true"
 >
              <ContextMenuContent
                items={threadMenuItems}
                onClose={moreMenu.closeMenu}
                ariaLabel="会话操作"
 />
            </div>
          </details>
        </div>
      </header>
      <div className="thread-stack" ref={stack}>
        {earlierCount > 0 && <div className="message-list-footer">
          <Button variant="inherit" size="auto"
            type="button"
            className="btn-load-more"
            onClick={() => {
              revealId.current = threadMessages[firstVisible - earlierCount].id;
              const next = visibleCount + earlierCount;
              onVisibleCountChange?.(next);
              setVisibleCount(next);
            }}
          >显示更早的 {earlierCount} 封邮件</Button>
        </div>}
        {threadMessages.slice(firstVisible).map((message) => (
          <section
            className={message.id === selectedId ? 'thread-message active' : 'thread-message'}
            key={message.id}
            data-message-id={message.id}
            role="button"
            tabIndex={0}
            aria-current={message.id === selectedId ? 'true' : undefined}
            aria-label={`查看会话中的邮件：${message.sender_name || message.sender_email}，${message.subject || '无主题'}，${formatDate(message.received_at)}${showAccountSource && message.account_email ? `，所属账号：${message.account_email}` : ''}`}
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest('button, [role="dialog"]')) return;
              onSelectMessage(message.id);
            }}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              onSelectMessage(message.id);
            }}
 >
            <header>
              <SenderIdentity message={message} />
              <time>{formatDate(message.received_at)}</time>
            </header>
            {showAccountSource && message.account_email && <ReaderAccountSource email={message.account_email} />}
            <p>{message.snippet}</p>
            <div className="message-chips">
              <span>{folders.find((folder) => folder.id === message.folder_id)?.name
                ?? folders.find((folder) => folder.role === message.folder_role)?.name ?? message.folder_role}</span>
              {message.labels.map((label) => <span key={label}>{label}</span>)}
              {message.attachment_count > 0 && <span><File size={16} /> {message.attachment_count}</span>}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

export default memo(ThreadReaderList);
