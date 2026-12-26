import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { AccountScope } from '../app/types';
import type { SettingsSectionId } from '../components/settings/SettingsFrame';
import type { SettingsSearchEntry } from '../components/settings/settingsNavigation';
import { preloadSettingsOverlay } from '../components/settings/lazySettingsOverlay';
import { backFromMobileDestination } from '../app/mobileOverlayHistory';
import { openSettingsWindow } from '../tauriBridge';
import type { LoadMetaResult } from './useAppMetaLoader';
import { errorText } from '../app/errorText';

type MobileScreen = 'mail' | 'reader' | 'mailbox' | 'settings';

export type UseSettingsSurfaceNavigationOptions = {
  accountScope: AccountScope;
  setStatus: Dispatch<SetStateAction<string>>;
  useNativeSettingsWindow: boolean;
  isMobileApp: boolean;
  navigateMobileScreen: (screen: MobileScreen) => void;
  openSettingsHome: () => void;
  setInitialSettingsSearchTarget: Dispatch<SetStateAction<SettingsSearchEntry | null>>;
  setActiveSettingsSection: Dispatch<SetStateAction<SettingsSectionId>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  isSettingsOpen: boolean;
  folderId: number | null;
  loadMeta: (
    nextFolderId?: number | null,
    nextScope?: AccountScope,
    options?: { mode?: 'mailbox' | 'full' },
  ) => Promise<LoadMetaResult>;
  resetSaveAndVerifyReport: () => void;
  setMobileScreen: Dispatch<SetStateAction<MobileScreen>>;
};

/**
 * 设置界面（独立窗口 / 桌面浮层 / 手机设置页）的打开与关闭入口。
 * 从 App.tsx 原样迁出，移动端历史栈与提示文案保持不变。
 */
export default function useSettingsSurfaceNavigation({
  accountScope,
  setStatus,
  useNativeSettingsWindow,
  isMobileApp,
  navigateMobileScreen,
  openSettingsHome,
  setInitialSettingsSearchTarget,
  setActiveSettingsSection,
  setSettingsOpen,
  isSettingsOpen,
  folderId,
  loadMeta,
  resetSaveAndVerifyReport,
  setMobileScreen,
}: UseSettingsSurfaceNavigationOptions) {
  const openDesktopSettingsWindow = useCallback((section: SettingsSectionId = 'general') => {
    setStatus('正在打开设置窗口…');
    void openSettingsWindow({ section, accountScope })
      .then(() => setStatus('设置窗口已就绪'))
      .catch((error) => setStatus(`无法打开独立设置窗口：${errorText(error)}`));
  }, [accountScope]);

  const openMobileSettings = useCallback(() => {
    if (!useNativeSettingsWindow) preloadSettingsOverlay();
    if (isMobileApp) {
      navigateMobileScreen('settings');
      return;
    }
    if (useNativeSettingsWindow) {
      openDesktopSettingsWindow('general');
      return;
    }
    openSettingsHome();
  }, [isMobileApp, navigateMobileScreen, openDesktopSettingsWindow, openSettingsHome, useNativeSettingsWindow]);

  const openMobileSettingsSection = useCallback((section: SettingsSectionId) => {
    setInitialSettingsSearchTarget(null);
    if (!useNativeSettingsWindow) preloadSettingsOverlay(section);
    if (useNativeSettingsWindow) {
      openDesktopSettingsWindow(section);
      return;
    }
    if (isMobileApp && window.history.state?.betterEmailSettingsSection !== section) {
      const currentState = window.history.state ?? {};
      const enteringFromSettingsPage = typeof currentState.betterEmailSettingsSection === 'string';
      if (enteringFromSettingsPage) {
        window.history.replaceState(
          { ...currentState, betterEmailSettingsDirection: 'backward' },
          '',
        );
      }
      const { betterEmailSearch: _search, ...baseState } = window.history.state ?? {};
      window.history.pushState(
        {
          ...baseState,
          betterEmailScreen: 'settings',
          betterEmailSettingsSection: section,
          betterEmailSettingsDirection: enteringFromSettingsPage ? 'forward' : 'none',
        },
        '',
      );
    }
    setActiveSettingsSection(section);
    setSettingsOpen(true);
    if (!isSettingsOpen) loadMeta(folderId, accountScope, { mode: 'full' }).catch((error) => setStatus(errorText(error)));
  }, [accountScope, folderId, isMobileApp, isSettingsOpen, loadMeta, openDesktopSettingsWindow, setStatus, setInitialSettingsSearchTarget, useNativeSettingsWindow]);

  const openMobileSettingsSearchResult = useCallback((section: SettingsSectionId, target?: SettingsSearchEntry) => {
    openMobileSettingsSection(section);
    setInitialSettingsSearchTarget(target ?? null);
  }, [openMobileSettingsSection]);

  const closeSettingsSurface = useCallback(() => {
    setInitialSettingsSearchTarget(null);
    resetSaveAndVerifyReport();
    if (isMobileApp && window.history.state?.betterEmailSettingsSection) {
      backFromMobileDestination();
      return;
    }
    setSettingsOpen(false);
    if (isMobileApp) setMobileScreen('settings');
  }, [isMobileApp, resetSaveAndVerifyReport]);

  return {
    openDesktopSettingsWindow,
    openMobileSettings,
    openMobileSettingsSection,
    openMobileSettingsSearchResult,
    closeSettingsSurface,
  };
}
