import type React from 'react';
import { Badge } from '../../ui/badge';

type SettingsBadgeProps = {
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  children: React.ReactNode;
  title?: string;
  className?: string;
};

/**
 * Small status pill rendered with the shared shadcn Badge primitive. Legacy
 * `st-badge-*` tone hooks keep the semantic palette consistent across pages.
 */
export default function SettingsBadge({
  tone = 'neutral',
  children,
  title,
  className = '',
}: SettingsBadgeProps) {
  const variant = tone === 'danger' ? 'destructive' : tone === 'neutral' ? 'secondary' : 'outline';
  return (
    <Badge
      variant={variant}
      className={`st-badge st-badge-${tone} ${className}`.trim()}
      data-tone={tone}
      title={title}
    >
      {children}
    </Badge>
  );
}
