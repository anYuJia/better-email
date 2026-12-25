import { Button } from '../ui/button';
import {
  PenLine,
} from '../icons';

type MobileBottomNavProps = {
  onCompose: () => void;
  onComposeIntent?: () => void;
};

/**
 * Mobile mail no longer has a generic four-tab bottom navigation. Mail and
 * starred are states of the inbox, settings lives in mailbox navigation, and
 * compose is the only global action that benefits from persistent reachability.
 */
export default function MobileBottomNav({ onCompose, onComposeIntent }: MobileBottomNavProps) {
  return (
    <div className="mobile-bottom-nav" role="group" aria-label="邮件快捷操作">
      <Button variant="inherit" size="auto" type="button" className="mobile-bottom-compose" aria-label="写邮件" onClick={onCompose} onPointerDown={onComposeIntent} onFocus={onComposeIntent}>
        <span className="mobile-bottom-compose-icon">
          <PenLine size={20}  aria-hidden="true" />
        </span>
        <span>写邮件</span>
      </Button>
    </div>
  );
}
