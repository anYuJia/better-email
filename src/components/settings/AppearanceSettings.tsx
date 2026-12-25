import { Button } from '../ui/button';
import {
  Monitor,
  Moon,
  Sun,
} from '../icons';
import type { KeyboardEvent } from 'react';
import {
  SettingsRow,
  SettingsSection,
} from './shared';
import type { ThemeMode } from '../../hooks/useThemeMode';
import {
  SETTINGS_APPEARANCE_SECTION_TITLE,
  SETTINGS_THEME_ROW_TITLE,
  settingsThemeCopy,
} from './settingsVocabulary';

type AppearanceSettingsProps = {
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
};

const themeIcons: Record<ThemeMode, typeof Sun> = {
  system: Monitor,
  light: Sun,
  dark: Moon,
};

const themeOptions: Array<{
  value: ThemeMode;
  label: string;
  description: string;
  icon: typeof Sun;
}> = (Object.keys(settingsThemeCopy) as ThemeMode[]).map((value) => ({
  value,
  ...settingsThemeCopy[value],
  icon: themeIcons[value],
}));

export default function AppearanceSettings({
  themeMode,
  onThemeModeChange,
}: AppearanceSettingsProps) {
  const selectedOption = themeOptions.find((option) => option.value === themeMode) ?? themeOptions[0];

  const handleOptionKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = themeOptions.findIndex((option) => option.value === themeMode);
    let nextIndex = currentIndex;

    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        nextIndex = (currentIndex + 1) % themeOptions.length;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        nextIndex = (currentIndex - 1 + themeOptions.length) % themeOptions.length;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = themeOptions.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    const nextOption = themeOptions[nextIndex];
    onThemeModeChange(nextOption.value);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-theme-mode="${nextOption.value}"]`)?.focus();
  };

  return (
    <SettingsSection
      title={SETTINGS_APPEARANCE_SECTION_TITLE}
      description="保持界面在不同环境下清晰舒适。"
      className="settings-appearance-section"
      dataSection="appearance"
    >
      <SettingsRow
        title={SETTINGS_THEME_ROW_TITLE}
        description={selectedOption.description}
        control={(
          <div
            className="settings-theme-options"
            role="radiogroup"
            aria-label="界面外观"
            onKeyDown={handleOptionKeyDown}
          >
            {themeOptions.map((option) => {
              const Icon = option.icon;
              const active = themeMode === option.value;
              return (
                <Button variant="inherit" size="auto"
                  key={option.value}
                  type="button"
                  className={active ? 'settings-theme-option active' : 'settings-theme-option'}
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  aria-label={`${option.label}：${option.description}`}
                  data-theme-mode={option.value}
                  title={option.description}
                  onClick={() => onThemeModeChange(option.value)}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{option.label}</span>
                </Button>
              );
            })}
          </div>
        )}
      />
    </SettingsSection>
  );
}
