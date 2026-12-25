import type React from 'react';
import { Switch } from '../../ui/switch';

type SettingsSwitchProps = {
  checked: boolean;
  /** Shows that the current value differs between accounts in unified scope. */
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
  ariaLabel?: string;
  searchControl?: string;
  className?: string;
};

/**
 * Settings switch: shadcn/Base UI Switch (role="switch") with the existing
 * settings row typography and search highlighting hooks.
 */
export default function SettingsSwitch({
  checked,
  indeterminate = false,
  onChange,
  label,
  description,
  disabled = false,
  ariaLabel,
  searchControl,
  className = '',
}: SettingsSwitchProps) {
  return (
    <label className={`st-switch${indeterminate ? ' is-indeterminate' : ''} ${className}`.trim()}>
      <span className="st-switch-copy">
        <strong>{label}</strong>
        {description != null && <small>{description}</small>}
      </span>
      <Switch
        className="st-switch-control"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-checked={indeterminate ? 'mixed' : checked}
        data-settings-search-control={searchControl}
        data-indeterminate={indeterminate ? 'true' : undefined}
        onCheckedChange={(nextChecked) => onChange(nextChecked)}
      />
    </label>
  );
}
