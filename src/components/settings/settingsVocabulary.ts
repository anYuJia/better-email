import type { ThemeMode } from '../../hooks/useThemeMode';

/**
 * Wording that Settings renders on screen. The control and the search index
 * import the same copy so a query typed from what the page actually shows
 * ("深色", "浅色") resolves instead of depending on a second hand-kept list.
 */
export const settingsThemeCopy: Record<ThemeMode, { label: string; description: string }> = {
  system: { label: '系统', description: '跟随操作系统自动切换亮色与暗色' },
  light: { label: '浅色', description: '始终使用浅色界面' },
  dark: { label: '深色', description: '始终使用深色界面' },
};

/** Title of the theme row inside the appearance section. */
export const SETTINGS_THEME_ROW_TITLE = '界面主题';

/** Title of the appearance section. */
export const SETTINGS_APPEARANCE_SECTION_TITLE = '外观';

/** Title of the notification section rendered under 通用. */
export const SETTINGS_NOTIFICATION_SECTION_TITLE = '通知';

/** Word used by the first-run onboarding for the undo-send delay step. */
export const ONBOARDING_SEND_DELAY_TITLE = '延迟发送';
