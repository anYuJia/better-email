import { useCallback } from 'react';
import {
  COMPOSER_CLOSED_EVENT,
  prewarmComposerWindow,
  prewarmSettingsWindow,
  releaseHiddenComposerWindow,
  releaseHiddenSettingsWindow,
} from '../tauriBridge';
import { preloadComposerWindow } from '../app/lazyMailSurfaces';
import { preloadSettingsOverlay } from '../components/settings/lazySettingsOverlay';
import useNativeHiddenWindowRelease, {
  COMPOSER_IDLE_RELEASE_MS,
  SETTINGS_IDLE_RELEASE_MS,
} from './useNativeHiddenWindowRelease';

/**
 * 原生窗口是独立 WebView，提前创建会常驻一整套渲染器内存。
 * 写信窗口只在悬停/聚焦/按下时预热，设置窗口只在按下时预热；隐藏后由主窗口
 * 定时销毁（隐藏 WebView 自己的定时器会被系统节流）。不再随冷启动常驻隐藏窗口。
 */
export default function useNativeSurfacePrewarm({
  useNativeComposerWindow,
  useNativeSettingsWindow,
}: {
  useNativeComposerWindow: boolean;
  useNativeSettingsWindow: boolean;
}) {
  const scheduleComposerRelease = useNativeHiddenWindowRelease({
    enabled: useNativeComposerWindow,
    closedEvent: COMPOSER_CLOSED_EVENT,
    release: releaseHiddenComposerWindow,
    delayMs: COMPOSER_IDLE_RELEASE_MS,
  });
  const scheduleSettingsRelease = useNativeHiddenWindowRelease({
    enabled: useNativeSettingsWindow,
    release: releaseHiddenSettingsWindow,
    delayMs: SETTINGS_IDLE_RELEASE_MS,
  });

  const onComposeIntent = useCallback(() => {
    if (useNativeComposerWindow) {
      void prewarmComposerWindow().then(scheduleComposerRelease).catch(() => undefined);
    } else {
      preloadComposerWindow();
    }
  }, [scheduleComposerRelease, useNativeComposerWindow]);

  const onSettingsIntent = useCallback(() => {
    // 原生设置只允许真实按下触发，避免鼠标掠过设置按钮留下隐藏 WebView。
    if (!useNativeSettingsWindow) {
      preloadSettingsOverlay();
    }
  }, [useNativeSettingsWindow]);

  const onSettingsPressIntent = useCallback(() => {
    if (useNativeSettingsWindow) {
      void prewarmSettingsWindow().then(scheduleSettingsRelease).catch(() => undefined);
    } else {
      preloadSettingsOverlay();
    }
  }, [scheduleSettingsRelease, useNativeSettingsWindow]);

  return { onComposeIntent, onSettingsIntent, onSettingsPressIntent };
}
