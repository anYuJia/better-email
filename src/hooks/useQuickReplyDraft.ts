import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

const STORAGE_PREFIX = 'better-email.quickReply.v1.';
const MAX_CACHED_REPLIES = 20;
const PERSIST_DEBOUNCE_MS = 350;
const TOMBSTONE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export type QuickReplySnapshot = { key: string; body: string; revision: string };
type Entry = QuickReplySnapshot & { error: string | null; persistedRevision: string };
type StoredReply = { body: string; revision: string; saved_at?: number };

function trimReplyCache(entries: Map<string, Entry>, activeKey: string) {
  for (const [key, entry] of entries) {
    if (entries.size <= MAX_CACHED_REPLIES) break;
    // Failed writes may be the only surviving copy. They must stay available
    // for retry even after the reader has moved far away from this message.
    if (key !== activeKey && !entry.error) entries.delete(key);
  }
}

function cleanupExpiredTombstones() {
  try {
    const now = Date.now();
    const expired: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const storageKey = window.localStorage.key(index);
      if (!storageKey?.startsWith(STORAGE_PREFIX)) continue;
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<StoredReply>;
      if (parsed.body === '' && typeof parsed.saved_at === 'number'
        && now - parsed.saved_at > TOMBSTONE_TTL_MS) {
        expired.push(storageKey);
      }
    }
    expired.forEach((storageKey) => window.localStorage.removeItem(storageKey));
  } catch {
    // Cleanup is best effort; it must never prevent opening a reply.
  }
}

/** Each message owns its own recovery record; a send only consumes its snapshot. */
export default function useQuickReplyDraft(
  accountId: number | null,
  messageId: number | null,
  onError: (message: string) => void,
) {
  const key = `${accountId ?? 0}:${messageId ?? 0}`;
  const activeKey = useRef(key);
  activeKey.current = key;
  const entries = useRef(new Map<string, Entry>());
  const timers = useRef(new Map<string, number>());
  const dirtyKeys = useRef(new Set<string>());
  const [, update] = useState(0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  if (!entries.current.has(key)) {
    let body = '';
    let revision = '';
    let error: string | null = null;
    try {
      const stored = window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
      if (stored) {
        const parsed: unknown = JSON.parse(stored);
        if (!parsed || typeof parsed !== 'object'
          || !('body' in parsed) || typeof parsed.body !== 'string'
          || !('revision' in parsed) || typeof parsed.revision !== 'string') {
          throw new Error('本机记录格式无效');
        }
        body = parsed.body;
        revision = parsed.revision;
      }
    } catch (cause) {
      error = `快速回复读取失败：${String(cause)}。请保留当前内容。`;
    }
    entries.current.set(key, { key, body, revision, error, persistedRevision: revision });
  }
  const entry = entries.current.get(key)!;
  entries.current.delete(key);
  entries.current.set(key, entry);
  trimReplyCache(entries.current, key);

  const clearPending = useCallback((targetKey: string) => {
    const timer = timers.current.get(targetKey);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.current.delete(targetKey);
    }
    dirtyKeys.current.delete(targetKey);
  }, []);

  const writeEntry = useCallback((next: Entry, sent = false) => {
    clearPending(next.key);
    try {
      // Empty records are tombstones, so a completed send cannot restore an old
      // reply merely because another window still holds an older snapshot.
      const stored: StoredReply = {
        body: next.body,
        revision: next.revision,
        saved_at: Date.now(),
      };
      window.localStorage.setItem(`${STORAGE_PREFIX}${next.key}`, JSON.stringify(stored));
      next.error = null;
      next.persistedRevision = next.revision;
    } catch (cause) {
      next.error = sent
        ? `邮件已提交，但快速回复恢复点清理失败，请勿重复发送。请重试保存：${String(cause)}`
        : `快速回复未能保存到本机，内容暂留当前窗口，请重试保存：${String(cause)}`;
      onErrorRef.current(next.error);
    }
    entries.current.set(next.key, next);
    trimReplyCache(entries.current, activeKey.current);
    update((value) => value + 1);
  }, [clearPending]);

  const flushKey = useCallback((targetKey: string) => {
    if (!dirtyKeys.current.has(targetKey)) return;
    const latest = entries.current.get(targetKey);
    if (!latest) {
      clearPending(targetKey);
      return;
    }
    writeEntry({ ...latest });
  }, [clearPending, writeEntry]);

  const flushAll = useCallback(() => {
    for (const targetKey of [...dirtyKeys.current]) flushKey(targetKey);
  }, [flushKey]);

  const setQuickReplyBody: Dispatch<SetStateAction<string>> = useCallback((value) => {
    const current = entries.current.get(key)!;
    const body = typeof value === 'function' ? value(current.body) : value;
    if (body === current.body) return;
    const next = {
      ...current,
      key,
      body,
      revision: crypto.randomUUID(),
      error: null,
    };
    entries.current.set(key, next);
    trimReplyCache(entries.current, key);
    dirtyKeys.current.add(key);
    const previousTimer = timers.current.get(key);
    if (previousTimer !== undefined) window.clearTimeout(previousTimer);
    // 立即更新 UI / 内存草稿；同步 localStorage 写入按输入节奏防抖。
    update((valueStamp) => valueStamp + 1);
    const timer = window.setTimeout(() => {
      timers.current.delete(key);
      flushKey(key);
    }, PERSIST_DEBOUNCE_MS);
    timers.current.set(key, timer);
  }, [flushKey, key]);

  const getQuickReplySnapshot = useCallback((): QuickReplySnapshot => {
    const current = entries.current.get(activeKey.current)!;
    return { key: current.key, body: current.body, revision: current.revision };
  }, []);

  const clearSubmittedQuickReply = useCallback((snapshot: QuickReplySnapshot) => {
    // A slow send can complete after this message leaves the small in-memory
    // cache. Its persisted revision still needs to be checked and consumed.
    const current = entries.current.get(snapshot.key)
      ?? { ...snapshot, error: null, persistedRevision: snapshot.revision };
    if (current.revision !== snapshot.revision) return;
    try {
      const stored = window.localStorage.getItem(`${STORAGE_PREFIX}${snapshot.key}`);
      if (stored) {
        const parsed = JSON.parse(stored) as QuickReplySnapshot;
        if (parsed.revision !== snapshot.revision && parsed.revision !== current.persistedRevision) {
          // Another window has changed this reply. Preserve its newer text.
          if (typeof parsed.body === 'string' && typeof parsed.revision === 'string') {
            clearPending(snapshot.key);
            entries.current.set(snapshot.key, { key: snapshot.key, body: parsed.body, revision: parsed.revision, error: null, persistedRevision: parsed.revision });
            trimReplyCache(entries.current, activeKey.current);
            update((value) => value + 1);
            return;
          }
        }
      }
    } catch {
      // The write below reports storage failures without turning send success
      // into a retryable send failure.
    }
    writeEntry({ ...current, key: snapshot.key, body: '', revision: crypto.randomUUID(), error: null }, true);
  }, [clearPending, writeEntry]);

  const retryQuickReplySave = useCallback(() => {
    // Retry all failed records, including a reply whose message was navigated
    // away from, so failure recovery does not require finding that message.
    for (const current of [...entries.current.values()]) {
      if (current.error) writeEntry({ ...current });
    }
  }, [writeEntry]);

  const previousKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = previousKeyRef.current;
    previousKeyRef.current = key;
    if (previous && previous !== key) flushKey(previous);
  }, [flushKey, key]);

  useEffect(() => {
    cleanupExpiredTombstones();
    return () => {
      // 卸载（例如窗口关闭/测试清理）前落盘当前有效草稿。
      for (const targetKey of [...dirtyKeys.current]) {
        const latest = entries.current.get(targetKey);
        if (!latest) continue;
        try {
          window.localStorage.setItem(`${STORAGE_PREFIX}${targetKey}`, JSON.stringify({
            body: latest.body,
            revision: latest.revision,
            saved_at: Date.now(),
          } as StoredReply));
        } catch {
          // 页面卸载无法恢复报错 UI；未落盘内容在 beforeunload 已阻止离开。
        }
        clearPending(targetKey);
      }
    };
  }, [clearPending]);

  useEffect(() => {
    if (entry.error) onErrorRef.current(entry.error);
  }, [key, entry.error]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (!event.key?.startsWith(STORAGE_PREFIX) || !event.newValue) return;
      const changedKey = event.key.slice(STORAGE_PREFIX.length);
      const current = entries.current.get(changedKey);
      // A separate composer can consume this source. Reflect its tombstone,
      // but never replace a local edit whose only surviving copy is in memory.
      if (!current || current.error || dirtyKeys.current.has(changedKey)) return;
      try {
        if (window.localStorage.getItem(event.key) !== event.newValue) return;
        const parsed = JSON.parse(event.newValue) as Partial<QuickReplySnapshot>;
        if (typeof parsed.body !== 'string' || typeof parsed.revision !== 'string') return;
        if (parsed.revision === current.revision) return;
        clearPending(changedKey);
        entries.current.set(changedKey, { key: changedKey, body: parsed.body, revision: parsed.revision,
          persistedRevision: parsed.revision, error: null });
        update((value) => value + 1);
      } catch { /* Keep the last known draft when another window writes invalid data. */ }
    };
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') flushAll();
    };
    const flushBeforePageHide = () => flushAll();
    window.addEventListener('storage', onStorage);
    window.addEventListener('pagehide', flushBeforePageHide);
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pagehide', flushBeforePageHide);
      document.removeEventListener('visibilitychange', flushWhenHidden);
    };
  }, [clearPending, flushAll]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      flushAll();
      if (![...entries.current.values()].some((record) => record.error)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [flushAll]);

  return {
    quickReplyBody: entry.body,
    setQuickReplyBody,
    getQuickReplySnapshot,
    clearSubmittedQuickReply,
    quickReplySaveError: entry.error ?? [...entries.current.values()].find((record) => record.error)?.error ?? null,
    retryQuickReplySave,
  };
}
