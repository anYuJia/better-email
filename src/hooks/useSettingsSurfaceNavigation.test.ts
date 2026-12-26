import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openSettingsWindow } from '../tauriBridge';
import { preloadSettingsOverlay } from '../components/settings/lazySettingsOverlay';
import { backFromMobileDestination } from '../app/mobileOverlayHistory';
import useSettingsSurfaceNavigation, {
  type UseSettingsSurfaceNavigationOptions,
} from './useSettingsSurfaceNavigation';

vi.mock('../tauriBridge', () => ({
  openSettingsWindow: vi.fn(async () => undefined),
}));
vi.mock('../components/settings/lazySettingsOverlay', () => ({
  preloadSettingsOverlay: vi.fn(),
}));
vi.mock('../app/mobileOverlayHistory', () => ({
  backFromMobileDestination: vi.fn(),
}));

function makeOptions(overrides: Partial<UseSettingsSurfaceNavigationOptions> = {}): UseSettingsSurfaceNavigationOptions {
  return {
    accountScope: 1,
    setStatus: vi.fn(),
    useNativeSettingsWindow: false,
    isMobileApp: false,
    navigateMobileScreen: vi.fn(),
    openSettingsHome: vi.fn(),
    setInitialSettingsSearchTarget: vi.fn(),
    setActiveSettingsSection: vi.fn(),
    setSettingsOpen: vi.fn(),
    isSettingsOpen: false,
    folderId: 5,
    loadMeta: vi.fn(async () => ({ folderId: 5, folders: [] })),
    resetSaveAndVerifyReport: vi.fn(),
    setMobileScreen: vi.fn(),
    ...overrides,
  };
}

function resetHistoryState(state: unknown = null) {
  window.history.replaceState(state, '');
}

describe('useSettingsSurfaceNavigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHistoryState(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('preloads the overlay and opens the in-app settings home on web desktop', () => {
    const options = makeOptions();
    const { result } = renderHook(() => useSettingsSurfaceNavigation(options));
    result.current.openMobileSettings();
    expect(preloadSettingsOverlay).toHaveBeenCalledWith();
    expect(options.openSettingsHome).toHaveBeenCalled();
    expect(options.navigateMobileScreen).not.toHaveBeenCalled();
    expect(openSettingsWindow).not.toHaveBeenCalled();
  });

  it('routes to the mobile settings screen on the mobile app', () => {
    const options = makeOptions({ isMobileApp: true });
    const { result } = renderHook(() => useSettingsSurfaceNavigation(options));
    result.current.openMobileSettings();
    expect(options.navigateMobileScreen).toHaveBeenCalledWith('settings');
    expect(options.openSettingsHome).not.toHaveBeenCalled();
  });

  it('opens the standalone settings window when native settings are enabled', async () => {
    const options = makeOptions({ useNativeSettingsWindow: true, accountScope: 3 });
    const { result } = renderHook(() => useSettingsSurfaceNavigation(options));
    result.current.openMobileSettings();
    expect(openSettingsWindow).toHaveBeenCalledWith({ section: 'general', accountScope: 3 });
    expect(options.setStatus).toHaveBeenCalledWith('正在打开设置窗口…');
    await act(async () => { await Promise.resolve(); });
    expect(options.setStatus).toHaveBeenCalledWith('设置窗口已就绪');
  });

  it('pushes a settings history entry on mobile and marks forward/backward direction', () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const options = makeOptions({ isMobileApp: true, isSettingsOpen: false });
    const { result } = renderHook(() => useSettingsSurfaceNavigation(options));

    act(() => result.current.openMobileSettingsSection('accounts'));
    expect(pushState).toHaveBeenCalledWith(
      expect.objectContaining({
        betterEmailScreen: 'settings',
        betterEmailSettingsSection: 'accounts',
        betterEmailSettingsDirection: 'none',
      }),
      '',
    );
    expect(options.setInitialSettingsSearchTarget).toHaveBeenCalledWith(null);
    expect(options.setActiveSettingsSection).toHaveBeenCalledWith('accounts');
    expect(options.setSettingsOpen).toHaveBeenCalledWith(true);
    expect(options.loadMeta).toHaveBeenCalledWith(5, 1, { mode: 'full' });

    // 已在设置页内切换到另一分组：先标记后退方向，再前进到新分组。
    resetHistoryState({ betterEmailScreen: 'settings', betterEmailSettingsSection: 'accounts', betterEmailSearch: 'x' });
    pushState.mockClear();
    replaceState.mockClear();
    act(() => result.current.openMobileSettingsSection('privacy'));
    expect(replaceState).toHaveBeenCalledWith(
      expect.objectContaining({ betterEmailSettingsDirection: 'backward' }),
      '',
    );
    expect(pushState).toHaveBeenCalledWith(
      expect.objectContaining({
        betterEmailSettingsSection: 'privacy',
        betterEmailSettingsDirection: 'forward',
      }),
      '',
    );
    const pushed = pushState.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(pushed.betterEmailSearch).toBeUndefined();
  });

  it('does not reload metadata when settings are already open, and keeps the search target helper', () => {
    const options = makeOptions({ isSettingsOpen: true });
    const { result } = renderHook(() => useSettingsSurfaceNavigation(options));
    act(() => result.current.openMobileSettingsSearchResult('general', { id: 'theme' } as never));
    expect(options.loadMeta).not.toHaveBeenCalled();
    expect(options.setInitialSettingsSearchTarget).toHaveBeenLastCalledWith({ id: 'theme' });
  });

  it('closes the in-app overlay on desktop and resets verification report', () => {
    const options = makeOptions();
    const { result } = renderHook(() => useSettingsSurfaceNavigation(options));
    result.current.closeSettingsSurface();
    expect(options.setInitialSettingsSearchTarget).toHaveBeenCalledWith(null);
    expect(options.resetSaveAndVerifyReport).toHaveBeenCalled();
    expect(options.setSettingsOpen).toHaveBeenCalledWith(false);
    expect(backFromMobileDestination).not.toHaveBeenCalled();
    expect(options.setMobileScreen).not.toHaveBeenCalled();
  });

  it('goes back through mobile history when closing a pushed settings page', () => {
    resetHistoryState({ betterEmailSettingsSection: 'accounts' });
    const options = makeOptions({ isMobileApp: true });
    const { result } = renderHook(() => useSettingsSurfaceNavigation(options));
    result.current.closeSettingsSurface();
    expect(backFromMobileDestination).toHaveBeenCalled();
    expect(options.setSettingsOpen).not.toHaveBeenCalled();
  });

  it('keeps the mobile settings screen visible when there is no pushed history entry', () => {
    const options = makeOptions({ isMobileApp: true });
    const { result } = renderHook(() => useSettingsSurfaceNavigation(options));
    result.current.closeSettingsSurface();
    expect(backFromMobileDestination).not.toHaveBeenCalled();
    expect(options.setSettingsOpen).toHaveBeenCalledWith(false);
    expect(options.setMobileScreen).toHaveBeenCalledWith('settings');
  });
});
