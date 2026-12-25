import type React from 'react';
import { Button } from '../../ui/button';

type SettingsButtonProps = {
  variant?: 'primary' | 'secondary' | 'danger' | 'danger-secondary' | 'ghost';
  size?: 'md' | 'sm';
  icon?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'>;

const buttonVariant = {
  primary: 'default',
  secondary: 'outline',
  danger: 'destructive',
  'danger-secondary': 'secondary',
  ghost: 'ghost',
} as const;

/**
 * Settings button: semantic opinionated wrapper around the shared shadcn/Base
 * UI Button. Legacy `st-btn-*` hooks remain the styling bridge while settings
 * pages migrate, so density and tokens stay identical across every page.
 */
export default function SettingsButton({
  variant = 'secondary',
  size = 'md',
  icon,
  children,
  className = '',
  type = 'button',
  ...rest
}: SettingsButtonProps) {
  const classes = [
    'st-btn',
    variant === 'primary' ? 'st-btn-primary'
      : variant === 'danger' ? 'st-btn-danger'
        : variant === 'danger-secondary' ? 'st-btn-danger-secondary'
          : variant === 'ghost' ? 'st-btn-ghost'
            : 'st-btn-secondary',
    size === 'sm' ? 'st-btn-sm' : '',
    icon && !children ? 'st-btn-icon' : '',
    className,
  ].filter(Boolean).join(' ');
  return (
    <Button
      type={type}
      variant={buttonVariant[variant]}
      size={size === 'sm' ? 'sm' : 'default'}
      className={classes}
      data-ui-variant={variant}
      {...rest}
    >
      {icon}
      {children}
    </Button>
  );
}
