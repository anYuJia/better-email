import { useEffect, useRef, type RefObject } from 'react';
import type { ListMode, MessageSummary, ThreadSummary, UndoAction } from '../app/types';
import {
  canArchiveMessageRole,
  canChangeMessageReadStateRole,
  canMoveMessageToTrashRole,
  buildMessageCollectionActionState,
  messagesForCollectionAction,
  type BulkMessageAction,
} from '../app/messageActionState';

type ComposeMode = 'reply' | 'replyAll' | 'forward';

type UseAppShortcutsOptions = {
  searchInputRef: RefObject<HTMLInputElement>;
  messages: MessageSummary[];
  selected: MessageSummary | null;
  selectedId: number | null;
  selectedMessages: MessageSummary[];
  selectedMessageIds: number[];
  /** Explicit touch-selection mode can be active before the first checkbox. */
  selectionMode?: boolean;
  listMode: ListMode;
  undoAction: UndoAction | null;
  isComposerOpen: boolean;
  isComposerMinimized: boolean;
  isComposerModal: boolean;
  isSettingsOpen: boolean;
  isShortcutsOpen: boolean;
  isAccountLoginRequired: boolean;
  closeOverlays: () => void;
  clearSelection: () => void;
  setStatus: (status: string) => void;
  restoreUndoAction: () => Promise<void>;
  toggleAllVisibleMessages: (checked: boolean) => void | Promise<number | null>;
  openShortcuts: () => void;
  composeNew: () => void;
  setSelectedId: (messageId: number) => void;
  runBulkAction: (action: BulkMessageAction) => Promise<void>;
  composeFromMessage: (message: MessageSummary, mode: ComposeMode) => void | Promise<unknown>;
  toggleStar: (message: MessageSummary) => Promise<void>;
  toggleRead: (message: MessageSummary) => Promise<void>;
  moveMessage: (message: MessageSummary, role: 'archive' | 'trash') => Promise<void>;
  toggleSidebarCollapse?: () => void;
  threads?: ThreadSummary[];
  activeThread?: ThreadSummary | null;
  threadMessages?: MessageSummary[];
  loadThreadMessages?: (thread: ThreadSummary) => Promise<MessageSummary[]>;
  runThreadAction?: (thread: ThreadSummary, messages: MessageSummary[], action: BulkMessageAction) => Promise<void>;
  onOpenThread?: (thread: ThreadSummary) => void | Promise<MessageSummary[]>;
  /** 手机离开阅读器后，隐藏的会话不能成为快捷键操作目标。 */
  threadReaderAvailable?: boolean;
};

export default function useAppShortcuts(options: UseAppShortcutsOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    function isEditableTarget(target: EventTarget | null): boolean {
      if (!(target instanceof HTMLElement)) return false;
      if (target.matches('.message-list-panel input[type="checkbox"]')) return false;
      return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
    }

    function hasActiveTextSelection(): boolean {
      const selection = window.getSelection();
      return Boolean(selection && !selection.isCollapsed && selection.toString());
    }

    function selectRelativeMessage(offset: number, row: Element | null) {
      const { messages, selectedId, setSelectedId } = optionsRef.current;
      if (messages.length === 0) return;
      const anchorId = row ? Number(row.getAttribute('data-message-id')) : selectedId;
      const currentIndex = messages.findIndex((message) => message.id === anchorId);
      const nextIndex = Math.min(Math.max(currentIndex + offset, 0), messages.length - 1);
      const nextId = messages[nextIndex].id;
      if (row && nextId === selectedId) {
        row.closest('.message-list')?.querySelector<HTMLElement>(`[data-message-id="${nextId}"] .message-card-main`)?.focus();
      }
      setSelectedId(nextId);
    }

    function selectRelativeThread(offset: number, row: HTMLElement | null) {
      const { threads = [], activeThread, onOpenThread } = optionsRef.current;
      if (threads.length === 0 || !onOpenThread) return;
      const anchor = row?.dataset.threadKey ?? activeThread?.thread_key;
      const currentIndex = threads.findIndex((thread) => thread.thread_key === anchor);
      const nextIndex = Math.min(Math.max(currentIndex + offset, 0), threads.length - 1);
      const nextThread = threads[nextIndex];
      if (row && nextThread.thread_key === activeThread?.thread_key) {
        const buttons = row.closest('.thread-list')?.querySelectorAll<HTMLElement>('[data-thread-key]');
        Array.from(buttons ?? []).find((item) => item.dataset.threadKey === nextThread.thread_key)?.focus();
      }
      if (nextThread.thread_key !== activeThread?.thread_key) {
        void onOpenThread(nextThread);
      }
    }

    function runSafely(action: Promise<void>) {
      const { setStatus } = optionsRef.current;
      action.catch((error) => setStatus(String(error)));
    }

    async function runThreadShortcut(thread: ThreadSummary, key: string, shift: boolean) {
      const { loadThreadMessages, runThreadAction, composeFromMessage, setStatus } = optionsRef.current;
      if (!loadThreadMessages || !runThreadAction) return;
      const members = await loadThreadMessages(thread);
      const current = optionsRef.current;
      if (current.listMode !== 'threads' || current.loadThreadMessages !== loadThreadMessages
        || !current.threads?.some((item) => item.thread_key === thread.thread_key)) return;
      const latest = members[members.length - 1];
      if (!latest) { setStatus('会话中没有邮件'); return; }
      if (key === 'r' || key === 'a' || key === 'f') {
        await composeFromMessage(latest, key === 'f' ? 'forward' : key === 'a' || shift ? 'replyAll' : 'reply');
        return;
      }
      const state = buildMessageCollectionActionState(members, 'thread');
      const action = key === 's' ? (state.allStarred ? 'unstar' : 'star')
        : key === 'm' ? (state.allRead ? 'unread' : 'read')
        : key === 'e' ? 'archive' : 'trash';
      if (state.entries.some((entry) => entry.action === action)) await runThreadAction(thread, members, action);
      else setStatus('会话中没有可执行此操作的邮件');
    }

    function isInteractiveOverlayTarget(target: EventTarget | null): boolean {
      if (!(target instanceof Element)) return false;
      return Boolean(
        target.closest(
          '[role="dialog"], [role="menu"], [role="listbox"], [role="combobox"], ' +
          '.context-menu, .context-menu-surface, .message-date-picker-popover, ' +
          '.custom-select-menu, .custom-select-dropdown, .custom-select-summary[aria-expanded="true"]'
        )
      );
    }

    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (event.isComposing || event.keyCode === 229) return;
      const {
        searchInputRef,
        messages,
        selected: readerMessage,
        selectedMessages,
        selectedMessageIds,
        selectionMode = false,
        listMode,
        undoAction,
        isComposerOpen,
        isComposerMinimized,
        isComposerModal,
        isSettingsOpen,
        isShortcutsOpen,
        isAccountLoginRequired,
        closeOverlays,
        clearSelection,
        setStatus,
        restoreUndoAction,
        toggleAllVisibleMessages,
        openShortcuts,
        composeNew,
        runBulkAction,
        composeFromMessage,
        toggleStar,
        toggleRead,
        moveMessage,
      } = optionsRef.current;
      const key = event.key.toLowerCase();
      const editable = isEditableTarget(event.target);
      const inInteractiveOverlay = isInteractiveOverlayTarget(event.target);
      const hasActivePopup = Boolean(document.querySelector(
        'details[data-menu-managed][open], .message-date-picker-popover, .context-menu:not([aria-hidden="true"]), ' +
        '.custom-select-dropdown.is-open[aria-hidden="false"], .custom-select-summary[aria-expanded="true"]',
      ));
      const commandModifier = event.metaKey || event.ctrlKey;
      const withinReader = event.target instanceof Element && Boolean(event.target.closest('.reader-panel'));

      if (isAccountLoginRequired) return;
      if (document.body.dataset.imagePreviewModal === '1') return;
      // The active popup owns the entire keyboard interaction, even while
      // focus is still on its trigger or is being transferred into the panel.
      // This includes every mutation (Delete, Backspace, archive, star, read,
      // undo, bulk selection), not just message navigation keys.
      if (hasActivePopup) return;

      if (key === 'escape' && (isComposerOpen || isSettingsOpen || isShortcutsOpen)) {
        event.preventDefault();
        closeOverlays();
        return;
      }
      const withinComposer = event.target instanceof Element && Boolean(event.target.closest('.composer, .composer-minimized'));
      if (withinComposer) return;
      const hasBlockingOverlay = isSettingsOpen
        || isShortcutsOpen
        || (isComposerOpen && !isComposerMinimized && isComposerModal);
      if (hasBlockingOverlay) return;

      if (commandModifier && !event.shiftKey && key === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (editable || inInteractiveOverlay) return;

      if (key === 'escape' && document.querySelector('.context-menu:not([aria-hidden="true"])')) {
        return;
      }

      if (key === 'escape' && (selectionMode || selectedMessageIds.length > 0)) {
        event.preventDefault();
        clearSelection();
        setStatus('已取消邮件选择');
        return;
      }

      if (commandModifier && !event.shiftKey && key === 'z' && undoAction) {
        event.preventDefault();
        runSafely(restoreUndoAction());
        return;
      }

      if (
        commandModifier
        && !event.shiftKey
        && key === 'a'
        && listMode === 'messages'
        && messages.length > 0
        && !withinReader
        && !hasActiveTextSelection()
      ) {
        event.preventDefault();
        const selectionResult = toggleAllVisibleMessages(true);
        if (selectionResult && typeof selectionResult.then === 'function') {
          setStatus('正在选择当前列表中的全部邮件');
          void selectionResult.then((count) => {
            if (typeof count === 'number') {
              setStatus(`已选择当前列表 ${count} 封邮件`);
            }
          });
        } else {
          setStatus(`已选择当前列表 ${messages.length} 封邮件`);
        }
        return;
      }

      if (commandModifier && !event.shiftKey && key === 'b') {
        event.preventDefault();
        optionsRef.current.toggleSidebarCollapse?.();
        return;
      }

      if (commandModifier && key === '/') {
        event.preventDefault();
        openShortcuts();
        return;
      }

      if (commandModifier || event.altKey) return;

      if (key === '?' || (event.shiftKey && key === '/')) {
        event.preventDefault();
        openShortcuts();
        return;
      }

      if (key === '/') {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (key === 'c') {
        event.preventDefault();
        composeNew();
        return;
      }
      if (withinReader && (key === 'arrowdown' || key === 'arrowup')) return;
      const focusedRow = event.target instanceof Element
        ? event.target.closest('.message-list .message-card[data-message-id]') : null;
      const threadRow = event.target instanceof Element
        ? event.target.closest<HTMLElement>('.thread-list [data-thread-key]') : null;
      if (key === 'j' || key === 'arrowdown') {
        event.preventDefault();
        if (listMode === 'threads') {
          selectRelativeThread(1, threadRow);
        } else {
          selectRelativeMessage(1, focusedRow);
        }
        return;
      }
      if (key === 'k' || key === 'arrowup') {
        event.preventDefault();
        if (listMode === 'threads') {
          selectRelativeThread(-1, threadRow);
        } else {
          selectRelativeMessage(-1, focusedRow);
        }
        return;
      }

      const memberRow = event.target instanceof Element
        ? event.target.closest<HTMLElement>('.thread-message[data-message-id]') : null;
      if (listMode === 'threads' && !memberRow
        && optionsRef.current.threadReaderAvailable !== false
        && (threadRow || !withinReader || document.querySelector('.thread-reader'))) {
        const keys = ['r', 'a', 'f', 's', 'm', 'e', '#', 'delete', 'backspace'];
        if (!keys.includes(key) || (key === 'a' && event.shiftKey)) return;
        event.preventDefault();
        const { threads, activeThread } = optionsRef.current;
        const target = threadRow ? threads?.find((thread) => thread.thread_key === threadRow.dataset.threadKey) : activeThread;
        if (target && !event.repeat) runSafely(runThreadShortcut(target, key, event.shiftKey));
        return;
      }

      if (listMode === 'messages' && selectedMessages.length > 0) {
        if (key === 's') {
          event.preventDefault();
          const action = selectedMessages.every((message) => message.is_starred) ? 'unstar' : 'star';
          runSafely(runBulkAction(action));
          return;
        }
        if (key === 'm') {
          event.preventDefault();
          const state = buildMessageCollectionActionState(selectedMessages);
          const readAction = state.entries.find((item) => item.action === 'read' || item.action === 'unread');
          if (readAction && readAction.action !== 'snooze') runSafely(runBulkAction(readAction.action));
          else setStatus('所选邮件没有可更改的已读状态');
          return;
        }
        if (key === 'e') {
          event.preventDefault();
          if (messagesForCollectionAction(selectedMessages, 'archive').length > 0) {
            runSafely(runBulkAction('archive'));
          } else {
            setStatus('所选邮件无法归档');
          }
          return;
        }
        if (key === '#' || key === 'delete' || key === 'backspace') {
          event.preventDefault();
          if (messagesForCollectionAction(selectedMessages, 'trash').length > 0) {
            runSafely(runBulkAction('trash'));
          } else {
            setStatus('废纸篓中的邮件需使用“永久删除”并确认');
          }
          return;
        }
      }

      // After a cancelled context menu or a bulk operation, row focus can
      // intentionally differ from the reader. Commands act on the focused row.
      const selected = memberRow ? optionsRef.current.threadMessages?.find((item) => item.id === Number(memberRow.dataset.messageId))
        : focusedRow
        ? messages.find((message) => message.id === Number(focusedRow.getAttribute('data-message-id'))) : readerMessage;
      if (!selected) return;
      if (key === 'a' && !event.shiftKey) {
        event.preventDefault();
        composeFromMessage(selected, 'replyAll');
      } else if (key === 'r' && event.shiftKey) {
        event.preventDefault();
        composeFromMessage(selected, 'replyAll');
      } else if (key === 'r') {
        event.preventDefault();
        composeFromMessage(selected, 'reply');
      } else if (key === 'f') {
        event.preventDefault();
        composeFromMessage(selected, 'forward');
      } else if (key === 's') {
        event.preventDefault();
        runSafely(toggleStar(selected));
      } else if (key === 'm') {
        event.preventDefault();
        if (canChangeMessageReadStateRole(selected.folder_role)) runSafely(toggleRead(selected));
        else setStatus('这封邮件没有可更改的已读状态');
      } else if (key === 'e') {
        event.preventDefault();
        if (canArchiveMessageRole(selected.folder_role)) runSafely(moveMessage(selected, 'archive'));
        else setStatus('这封邮件无法归档');
      } else if (key === '#' || key === 'delete' || key === 'backspace') {
        event.preventDefault();
        if (canMoveMessageToTrashRole(selected.folder_role)) runSafely(moveMessage(selected, 'trash'));
        else setStatus('废纸篓中的邮件需使用“永久删除”并确认');
      }
    }

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);
}
