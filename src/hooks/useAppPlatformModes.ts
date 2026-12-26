import { useEffect, useState } from 'react';
import { mockMode } from '../tauriBridge';
import useMobileVisualViewport from './useMobileVisualViewport';
import useNativePlatform from './useNativePlatform';
import useNativeSurfacePrewarm from './useNativeSurfacePrewarm';

export type UseAppPlatformModesOptions = {
  standaloneSettingsWindow: boolean;
};

/**
 * 平台模式判定：原生/Web 平台、手机布局开关、独立写信窗/设置窗开关，
 * 以及原生写字窗口/设置窗口的预热点。从 App.tsx 原样迁出。
 */
export default function useAppPlatformModes({ standaloneSettingsWindow }: UseAppPlatformModesOptions) {
  const { nativePlatform, nativePlatformResolved } = useNativePlatform();
  const [isViewportMobile, setIsViewportMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches,
  );
  const isMobileApp = nativePlatform === 'android'
    || nativePlatform === 'ios'
    || (nativePlatform === 'web' && isViewportMobile);
  useMobileVisualViewport(isMobileApp);
  const useNativeComposerWindow = !mockMode && nativePlatform === 'desktop';
  const useNativeSettingsWindow = !mockMode
    && nativePlatform === 'desktop'
    && !standaloneSettingsWindow;

  const {
    onComposeIntent: handleComposeIntent,
    onSettingsIntent: handleSettingsIntent,
    onSettingsPressIntent: handleSettingsPressIntent,
  } = useNativeSurfacePrewarm({
    useNativeComposerWindow,
    useNativeSettingsWindow,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const media = window.matchMedia('(max-width: 720px)');
    const update = () => setIsViewportMobile(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  return {
    nativePlatform,
    nativePlatformResolved,
    isMobileApp,
    useNativeComposerWindow,
    useNativeSettingsWindow,
    handleComposeIntent,
    handleSettingsIntent,
    handleSettingsPressIntent,
  };
}
