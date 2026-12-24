import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  prewarmComposerWindow,
  prewarmSettingsWindow,
  releaseHiddenComposerWindow,
  releaseHiddenSettingsWindow,
} from '../tauriBridge';
import { preloadComposerWindow } from '../app/lazyMailSurfaces';
import { preloadSettingsOverlay } from '../components/settings/lazySettingsOverlay';
import useNativeSurfacePrewarm from './useNativeSurfacePrewarm';
import { COMPOSER_IDLE_RELEASE_MS, SETTINGS_IDLE_RELEASE_MS } from './useNativeHiddenWindowRelease';

vi.mock('../tauriBridge', () => ({
  COMPOSER_CLOSED_EVENT: 'composer-closed',
  listen: vi.fn(async () => vi.fn()),
  prewarmComposerWindow: vi.fn(async () => undefined),
  prewarmSettingsWindow: vi.fn(async () => undefined),
  releaseHiddenComposerWindow: vi.fn(async () => true),
  releaseHiddenSettingsWindow: vi.fn(async () => true),
}));
vi.mock('../app/lazyMailSurfaces', () => ({ preloadComposerWindow: vi.fn() }));
vi.mock('../components/settings/lazySettingsOverlay', () => ({ preloadSettingsOverlay: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('useNativeSurfacePrewarm', () => {
  it('prewarms on real intent and releases canceled/hidden windows from the main scheduler', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useNativeSurfacePrewarm({
      useNativeComposerWindow: true,
      useNativeSettingsWindow: true,
    }));
    await act(async () => { await Promise.resolve(); });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(prewarmComposerWindow).not.toHaveBeenCalled();
    expect(prewarmSettingsWindow).not.toHaveBeenCalled();
    act(() => result.current.onSettingsIntent());
    expect(prewarmSettingsWindow).not.toHaveBeenCalled();
    await act(async () => {
      result.current.onSettingsPressIntent();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(prewarmSettingsWindow).toHaveBeenCalledOnce();
    act(() => { vi.advanceTimersByTime(SETTINGS_IDLE_RELEASE_MS); });
    expect(releaseHiddenSettingsWindow).toHaveBeenCalledOnce();
    await act(async () => {
      result.current.onComposeIntent();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(prewarmComposerWindow).toHaveBeenCalledOnce();
    act(() => { vi.advanceTimersByTime(COMPOSER_IDLE_RELEASE_MS); });
    expect(releaseHiddenComposerWindow).toHaveBeenCalledOnce();
  });

  it('uses lightweight chunk preload in mock/browser mode', () => {
    const { result } = renderHook(() => useNativeSurfacePrewarm({
      useNativeComposerWindow: false,
      useNativeSettingsWindow: false,
    }));
    act(() => result.current.onComposeIntent());
    act(() => result.current.onSettingsIntent());
    act(() => result.current.onSettingsPressIntent());
    expect(preloadComposerWindow).toHaveBeenCalledOnce();
    expect(preloadSettingsOverlay).toHaveBeenCalledTimes(2);
    expect(prewarmComposerWindow).not.toHaveBeenCalled();
    expect(prewarmSettingsWindow).not.toHaveBeenCalled();
  });
});
