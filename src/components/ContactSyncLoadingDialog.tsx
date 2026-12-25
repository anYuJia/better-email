import { Button } from './ui/button';
import { useRef, useState } from 'react';
import {
  RefreshCw,
} from './icons';
import useModalAccessibility from '../hooks/useModalAccessibility';
import './contact-sync-loading.css';

type ContactSyncLoadingDialogProps = {
  open: boolean;
  onDismiss?: () => void;
};

export default function ContactSyncLoadingDialog({ open, onDismiss }: ContactSyncLoadingDialogProps) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const [dismissed, setDismissed] = useState(false);
  if (!open && dismissed) setDismissed(false);
  const visible = open && !dismissed;
  const dismiss = onDismiss ? () => {
    setDismissed(true);
    onDismiss();
  } : undefined;
  useModalAccessibility({ open: visible, dialogRef, backdropRef, onEscape: dismiss });

  if (!visible) return null;
  return (
    <div ref={backdropRef} className="contact-sync-loading-backdrop">
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="contact-sync-loading-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="contact-sync-loading-title"
        aria-describedby="contact-sync-loading-description"
      >
        <RefreshCw size={20} className="ui-spinner" aria-hidden="true" />
        <div className="contact-sync-loading-content">
          <strong id="contact-sync-loading-title">正在同步最近联系人</strong>
          <p id="contact-sync-loading-description">正在从所有邮件中扫描联系人，保存姓名、邮箱和别名</p>
          {dismiss && (
            <div className="contact-sync-loading-actions">
              <Button variant="inherit" size="auto"
                type="button"
                className="contact-sync-dismiss-button"
                onClick={dismiss}
              >
                在后台继续
              </Button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
