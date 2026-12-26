import { useCallback, useState } from 'react';
import type { MessageSummary, ThreadSummary } from '../app/types';

export const NARROW_SHELL_MEDIA_QUERY = '(max-width: 1040px)';

export type NarrowView = 'sidebar' | 'list' | 'reader';

type MobileScreen = 'mail' | 'reader' | 'mailbox' | 'settings';

export type UseNarrowShellNavigationOptions = {
  isMobileApp: boolean;
  navigateMobileScreen: (screen: MobileScreen) => void;
  backMobileScreen: () => void;
  selectMessageForReading: (messageId: number) => void;
  openThread: (thread: ThreadSummary) => Promise<MessageSummary[]>;
};

/**
 * 桌面窄窗口（三栏折叠）与手机端共用的导航入口：切换 narrowView、
 * 在窄屏下把焦点交回导航控件。从 App.tsx 原样迁出。
 */
export default function useNarrowShellNavigation({
  isMobileApp,
  navigateMobileScreen,
  backMobileScreen,
  selectMessageForReading,
  openThread,
}: UseNarrowShellNavigationOptions) {
  const [narrowView, setNarrowView] = useState<NarrowView>('list');

  const focusNarrowNavigationControl = useCallback((selector: string) => {
    if (!window.matchMedia(NARROW_SHELL_MEDIA_QUERY).matches) return;
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(selector)?.focus();
    });
  }, []);

  const showNarrowSidebar = useCallback(() => {
    if (isMobileApp) {
      navigateMobileScreen('mailbox');
      return;
    }
    setNarrowView('sidebar');
    focusNarrowNavigationControl('[data-narrow-sidebar-close]');
  }, [focusNarrowNavigationControl, isMobileApp, navigateMobileScreen]);

  const showNarrowList = useCallback(() => {
    if (isMobileApp) {
      backMobileScreen();
      return;
    }
    setNarrowView('list');
    focusNarrowNavigationControl('[data-narrow-sidebar-open]');
  }, [backMobileScreen, focusNarrowNavigationControl, isMobileApp]);

  const showMessageInNarrowReader = useCallback((messageId: number) => {
    if (isMobileApp) navigateMobileScreen('reader');
    setNarrowView('reader');
    selectMessageForReading(messageId);
    focusNarrowNavigationControl('[data-narrow-reader-back]');
  }, [focusNarrowNavigationControl, isMobileApp, navigateMobileScreen, selectMessageForReading]);

  const showThreadInNarrowReader = useCallback((thread: ThreadSummary) => {
    if (isMobileApp) navigateMobileScreen('reader');
    setNarrowView('reader');
    focusNarrowNavigationControl('[data-narrow-reader-back]');
    return openThread(thread);
  }, [focusNarrowNavigationControl, isMobileApp, navigateMobileScreen, openThread]);

  return {
    narrowView,
    focusNarrowNavigationControl,
    showNarrowSidebar,
    showNarrowList,
    showMessageInNarrowReader,
    showThreadInNarrowReader,
  };
}
