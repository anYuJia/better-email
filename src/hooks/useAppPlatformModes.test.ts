import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useAppPlatformModes from './useAppPlatformModes';

const { nativePlatformRef, prewarm, visualViewport } = vi.hoisted(() => ({
  nativePlatformRef: { current: 'web' as 'web' | 'desktop' | 'android' | 'ios' },
  prewarm: vi.fn((_flags: { useNativeComposerWindow: boolean; useNativeSettingsWindow: boolean }) => ({
    onComposeIntent: vi.fn(),
    onSettingsIntent: vi.fn(),
    onSettingsPressIntent: vi.fn(),
  })),
  visualViewport: vi.fn(),
}));

vi.mock('../tauriBridge', () => ({ mockMode: false }));
vi.mock('./useNativePlatform', () => ({
  default: () => ({ nativePlatform: nativePlatformRef.current, nativePlatformResolved: true }),
}));
vi.mock('./useNativeSurfacePrewarm', () => ({ default: prewarm }));
vi.mock('./useMobileVisualViewport', () => ({ default: visualViewport }));

const originalMatchMedia = window.matchMedia;

function stubMatchMedia(matches: boolean) {
  const listeners: Array<(event: { matches: boolean }) => void> = [];
  const media = {
    matches,
    addEventListener: vi.fn((_type: string, listener: (event: { matches: boolean }) => void) => {
      listeners.push(listener);
    }),
    removeEventListener: vi.fn(),
  };
  window.matchMedia = vi.fn(() => media) as unknown as typeof window.matchMedia;
  return { listeners, media: media as { matches: boolean; addEventListener: unknown; removeEventListener: unknown } };
}

describe('useAppPlatformModes', () => {
  beforeEach(() => {
    nativePlatformRef.current = 'web';
    vi.clearAllMocks();
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('treats a narrow web viewport as the mobile app', () => {
    stubMatchMedia(true);
    const { result } = renderHook(() => useAppPlatformModes({ standaloneSettingsWindow: false }));
    expect(result.current.nativePlatform).toBe('web');
    expect(result.current.isMobileApp).toBe(true);
    expect(result.current.useNativeComposerWindow).toBe(false);
    expect(result.current.useNativeSettingsWindow).toBe(false);
    expect(visualViewport).toHaveBeenCalledWith(true);
  });

  it('keeps a wide web viewport as the desktop shell', () => {
    stubMatchMedia(false);
    const { result } = renderHook(() => useAppPlatformModes({ standaloneSettingsWindow: false }));
    expect(result.current.isMobileApp).toBe(false);
    expect(visualViewport).toHaveBeenCalledWith(false);
  });

  it('follows viewport changes after mount', () => {
    const { listeners, media } = stubMatchMedia(false);
    const { result } = renderHook(() => useAppPlatformModes({ standaloneSettingsWindow: false }));
    expect(result.current.isMobileApp).toBe(false);
    act(() => {
      media.matches = true;
      listeners.forEach((listener) => listener({ matches: true }));
    });
    expect(result.current.isMobileApp).toBe(true);
  });

  it('uses native windows on the desktop platform, disabling settings window in standalone mode', () => {
    nativePlatformRef.current = 'desktop';
    stubMatchMedia(false);
    const first = renderHook(() => useAppPlatformModes({ standaloneSettingsWindow: false }));
    expect(first.result.current.isMobileApp).toBe(false);
    expect(first.result.current.useNativeComposerWindow).toBe(true);
    expect(first.result.current.useNativeSettingsWindow).toBe(true);
    expect(prewarm).toHaveBeenLastCalledWith({ useNativeComposerWindow: true, useNativeSettingsWindow: true });

    const second = renderHook(() => useAppPlatformModes({ standaloneSettingsWindow: true }));
    expect(second.result.current.useNativeComposerWindow).toBe(true);
    expect(second.result.current.useNativeSettingsWindow).toBe(false);
    expect(second.result.current.isMobileApp).toBe(false);
  });

  it('treats native mobile platforms as the mobile app regardless of viewport', () => {
    nativePlatformRef.current = 'android';
    stubMatchMedia(false);
    const { result } = renderHook(() => useAppPlatformModes({ standaloneSettingsWindow: false }));
    expect(result.current.isMobileApp).toBe(true);
    expect(visualViewport).toHaveBeenCalledWith(true);
  });
});
