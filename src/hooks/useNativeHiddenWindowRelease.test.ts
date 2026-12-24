import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listen } from '../tauriBridge';
import useNativeHiddenWindowRelease, { COMPOSER_IDLE_RELEASE_MS } from './useNativeHiddenWindowRelease';

const release = vi.fn(async () => true);
vi.mock('../tauriBridge', () => ({ listen: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(listen).mockResolvedValue(vi.fn());
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('useNativeHiddenWindowRelease', () => {
  it('releases from the main-window scheduler and resets on each schedule', () => {
    const { result } = renderHook(() => useNativeHiddenWindowRelease({
      enabled: true,
      release,
      delayMs: COMPOSER_IDLE_RELEASE_MS,
    }));
    act(() => result.current());
    act(() => { vi.advanceTimersByTime(COMPOSER_IDLE_RELEASE_MS - 1); });
    expect(release).not.toHaveBeenCalled();
    act(() => result.current());
    act(() => { vi.advanceTimersByTime(COMPOSER_IDLE_RELEASE_MS - 1); });
    expect(release).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(release).toHaveBeenCalledOnce();
  });

  it('reschedules on window close events and cancels on disable/unmount', async () => {
    let closeHandler: (() => void) | undefined;
    vi.mocked(listen).mockImplementation(async (_event, handler) => {
      closeHandler = handler as unknown as () => void;
      return vi.fn();
    });
    const { rerender, result } = renderHook(({ enabled }) => useNativeHiddenWindowRelease({
      enabled,
      closedEvent: 'composer-closed',
      release,
      delayMs: 1000,
    }), { initialProps: { enabled: true } });
    await act(async () => { await Promise.resolve(); });
    act(() => closeHandler?.());
    act(() => { vi.advanceTimersByTime(1000); });
    expect(release).toHaveBeenCalledOnce();
    act(() => result.current());
    rerender({ enabled: false });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(release).toHaveBeenCalledOnce();
  });
});
