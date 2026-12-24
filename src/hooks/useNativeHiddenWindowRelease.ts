import { useCallback, useEffect, useRef } from 'react';
import { listen } from '../tauriBridge';

export const COMPOSER_IDLE_RELEASE_MS = 5 * 60_000;
export const SETTINGS_IDLE_RELEASE_MS = 2 * 60_000;

/**
 * 由始终存活的主窗口调度隐藏 WebView 的释放；隐藏窗口里的 JS 定时器会被
 * WebView2/WKWebView 节流甚至暂停，不能作为可靠的内存回收机制。
 * 返回的 schedule 会重置计时；真正释放前由 bridge 再检查窗口是否仍隐藏。
 */
export default function useNativeHiddenWindowRelease({
  enabled,
  closedEvent,
  release,
  delayMs,
}: {
  enabled: boolean;
  closedEvent?: string;
  release: () => Promise<unknown>;
  delayMs: number;
}) {
  const timerRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const releaseRef = useRef(release);
  releaseRef.current = release;

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const schedule = useCallback(() => {
    if (!activeRef.current) return;
    clear();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (activeRef.current) void releaseRef.current().catch(() => undefined);
    }, delayMs);
  }, [clear, delayMs]);

  useEffect(() => {
    activeRef.current = enabled;
    if (!enabled) {
      clear();
      return undefined;
    }
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    if (closedEvent) {
      void listen(closedEvent, () => schedule()).then((stop) => {
        if (cancelled) stop();
        else unlisten = stop;
      }).catch(() => undefined);
    }
    return () => {
      cancelled = true;
      activeRef.current = false;
      clear();
      unlisten?.();
    };
  }, [clear, closedEvent, enabled, schedule]);

  return schedule;
}
