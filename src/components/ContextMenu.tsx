import { Button } from './ui/button';
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronRight,
} from './icons';
import { useWheelContainment } from '../hooks/useWheelContainment';
import { focusMenuItem, focusPastMenu } from '../app/menuFocus';
import { cancelMenuExit, enterMenu, exitMenu, finishMenuEnter } from '../app/transientMenuMotion';
import { registerMobileOverlay } from '../app/mobileOverlayHistory';
import useExitPresence from '../hooks/useExitPresence';
import './context-menu.css';

export type ContextMenuItem = {
  id: string;
  label: string;
  detail?: string;
  tooltip?: string;
  icon?: React.ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  selectionRole?: 'checkbox' | 'radio';
  separatorBefore?: boolean;
  children?: ContextMenuItem[];
  onSelect?: () => void;
};

export type ContextMenuProps = {
 /** Logical command target; keep stable across rerenders/reopening. */
  targetKey?: string | number;
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
  className?: string;
  closeIgnoreRef?: React.RefObject<HTMLElement>;
  ariaLabel?: string;
  title?: string;
  detail?: string;
  note?: string;
};

type ContextMenuContentProps = Pick<
  ContextMenuProps,
  'items' | 'onClose' | 'ariaLabel' | 'title' | 'detail' | 'note'
>;

function positionSubmenuForBranch(branch: HTMLElement) {
  const submenu = branch.querySelector<HTMLElement>(':scope > .context-submenu');
  const trigger = branch.querySelector<HTMLElement>(':scope > button');
  if (!submenu || !trigger) return;
 // A transformed ancestor changes the containing block of a fixed flyout.
 // Settle the parent before measuring a submenu opened during its entrance.
  finishMenuEnter(branch.closest<HTMLElement>('.context-menu-surface, [data-floating-menu-panel="true"]'));

  const margin = 8;
  const gap = 6;
  const triggerBounds = trigger.getBoundingClientRect();
  const previousDisplay = submenu.style.display;
  const previousVisibility = submenu.style.visibility;

  submenu.style.display = 'block';
  submenu.style.visibility = 'hidden';
  const width = Math.min(submenu.offsetWidth || 232, window.innerWidth - margin * 2);
  const height = Math.min(submenu.offsetHeight || submenu.scrollHeight || 0, window.innerHeight - margin * 2);

  let left = triggerBounds.right + gap;
  if (left + width > window.innerWidth - margin) {
    left = triggerBounds.left - width - gap;
  }
  left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));

  let top = triggerBounds.top - 5;
  if (top + height > window.innerHeight - margin) {
    top = window.innerHeight - height - margin;
  }
  top = Math.max(margin, top);

  submenu.style.setProperty('--context-submenu-left', `${left}px`);
  submenu.style.setProperty('--context-submenu-top', `${top}px`);
  submenu.style.setProperty('--context-submenu-max-height', `${Math.max(140, window.innerHeight - top - margin)}px`);
  submenu.style.display = previousDisplay;
  submenu.style.visibility = previousVisibility;
}

function usesInlineSubmenu() {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(max-width: 720px)').matches
    : window.innerWidth <= 720;
}

function MenuItems({
  items,
  onClose,
}: {
  items: ContextMenuItem[];
  onClose: () => void;
}) {
  const [openBranch, setOpenBranch] = useState<{ id: string; input: 'pointer' | 'keyboard' } | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const focusChildRef = useRef<HTMLButtonElement | null>(null);
  const detailIdPrefix = useId();
  const reserveLeadingSlot = items.some((item) => item.icon || item.checked !== undefined);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
  }, []);
  useLayoutEffect(() => {
    if (focusChildRef.current) focusMenuItem(focusChildRef.current);
    focusChildRef.current = null;
  }, [openBranch]);

  function cancelScheduledClose() {
    if (closeTimerRef.current === null) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }

  function positionSubmenu(event: React.PointerEvent<HTMLDivElement>) {
 // On phones the submenu expands inline after an explicit tap. Opening it
 // on pointer-enter moves the target between pointer movement and press,
 // which can accidentally activate a newly inserted child command.
    if (usesInlineSubmenu()) return;
    cancelScheduledClose();
    const id = event.currentTarget.querySelector(':scope > button')?.getAttribute('data-context-item');
    setOpenBranch(id ? { id, input: 'pointer' } : null);
    positionSubmenuForBranch(event.currentTarget);
  }

  function scheduleSubmenuClose(itemId: string) {
    if (usesInlineSubmenu()) return;
    cancelScheduledClose();
 // Leave enough time to cross the small visual gap between two fixed
 // surfaces. Entering the submenu cancels this timer through the branch.
    closeTimerRef.current = window.setTimeout(() => {
      setOpenBranch((current) => current?.id === itemId && current.input === 'pointer' ? null : current);
      closeTimerRef.current = null;
    }, 260);
  }

  return items.map((item, index) => {
    const detailId = item.detail ? `${detailIdPrefix}-detail-${index}` : undefined;
    const submenuId = item.children?.length
      ? `${detailIdPrefix}-submenu-${index}`
      : undefined;
    return (
    <React.Fragment key={item.id}>
      {item.separatorBefore && <div className="context-menu-separator" role="separator" />}
      <div
        className={item.children?.length
          ? `context-menu-branch${openBranch?.id === item.id ? ` is-${openBranch.input}-open` : ''}`
          : undefined}
        onPointerEnter={item.children?.length ? positionSubmenu : undefined}
        onPointerLeave={item.children?.length ? () => scheduleSubmenuClose(item.id) : undefined}
        onKeyDown={item.children?.length ? event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          const branch = event.currentTarget;
          const trigger = branch.querySelector<HTMLButtonElement>(':scope > button');
          const submenu = branch.querySelector<HTMLElement>(':scope > .context-submenu');
          if (event.key === 'ArrowRight' && event.target === trigger) {
            const child = submenu?.querySelector<HTMLButtonElement>(':scope > div > button:not(:disabled)');
            if (!child) return;
            event.preventDefault(); event.stopPropagation();
            cancelScheduledClose();
            positionSubmenuForBranch(branch);
            focusChildRef.current = child;
            setOpenBranch({ id: item.id, input: 'keyboard' });
          } else if (event.key === 'ArrowLeft' && event.target instanceof Element
            && event.target.closest('[role="menu"]') === submenu) {
            event.preventDefault(); event.stopPropagation();
            cancelScheduledClose();
            setOpenBranch(null);
            focusMenuItem(trigger);
          }
        } : undefined}
 >
        <Button variant="inherit" size="auto"
          type="button"
          role={item.selectionRole === 'radio'
            ? 'menuitemradio'
            : item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
          aria-label={item.label}
          aria-describedby={detailId}
          aria-checked={item.selectionRole || item.checked !== undefined ? Boolean(item.checked) : undefined}
          data-context-item={item.id}
          className={[
            item.danger ? 'danger' : '',
            item.detail ? 'has-detail' : '',
            reserveLeadingSlot ? '' : 'without-leading-slot',
          ].filter(Boolean).join(' ') || undefined}
          disabled={item.disabled}
          aria-haspopup={item.children?.length ? 'menu' : undefined}
          aria-expanded={item.children?.length ? openBranch?.id === item.id : undefined}
          aria-controls={submenuId}
          title={item.tooltip}
          onClick={(event) => {
            if (item.children?.length) {
 // A branch is a disclosure, not a command. Prevent the click
 // from reaching an owning <details> menu: WebKit can otherwise
 // toggle the ancestor after a native top-layer popover has
 // moved the panel out of its normal paint tree.
              event.preventDefault();
              event.stopPropagation();
              const branch = event.currentTarget.parentElement;
              if (branch) positionSubmenuForBranch(branch);
              cancelScheduledClose();
              setOpenBranch(current => usesInlineSubmenu() && current?.id === item.id
                ? null : { id: item.id, input: 'pointer' });
              return;
            }
            if (!item.onSelect) return;
            item.onSelect();
            onClose();
          }}
 >
          {reserveLeadingSlot && (
            <span className="context-menu-icon" aria-hidden="true">
              {item.checked ? <Check size={16} /> : item.icon}
            </span>
          )}
          <span className="context-menu-copy">
            <span className="context-menu-label">{item.label}</span>
            {item.detail && <small id={detailId}>{item.detail}</small>}
          </span>
          {item.shortcut && <kbd>{item.shortcut}</kbd>}
          {item.children?.length ? <ChevronRight className="context-menu-chevron" size={16} /> : null}
        </Button>
        {item.children?.length ? (
          <div id={submenuId} className="context-submenu" role="menu" aria-label={item.label}>
            <MenuItems items={item.children} onClose={onClose} />
          </div>
        ) : null}
      </div>
    </React.Fragment>
    );
  });
}

export function ContextMenuItems({
  items,
  onClose,
  ariaLabel = '快捷操作',
}: Pick<ContextMenuContentProps, 'items' | 'onClose' | 'ariaLabel'>) {
  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const activeButton = event.target instanceof HTMLButtonElement
      ? event.target
      : document.activeElement instanceof HTMLButtonElement
        ? document.activeElement
        : null;
    const activeMenu = activeButton?.closest<HTMLElement>('[role="menu"]') ?? event.currentTarget;
    const buttons = Array.from(activeMenu.querySelectorAll<HTMLButtonElement>(
      ':scope > div > button:not(:disabled)',
    ));
    if (!buttons.length) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const currentIndex = buttons.indexOf(activeButton as HTMLButtonElement);
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = currentIndex < 0
        ? 0
        : (currentIndex + direction + buttons.length) % buttons.length;
      focusMenuItem(buttons[nextIndex]);
      return;
    }

    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusMenuItem(buttons[event.key === 'Home' ? 0 : buttons.length - 1]);
      return;
    }

  }

  return (
    <div
      className="context-menu-items"
      role="menu"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
 >
      <MenuItems items={items} onClose={onClose} />
    </div>
  );
}

export function ContextMenuContent({
  items,
  onClose,
  ariaLabel = '快捷操作',
  title,
  detail,
  note,
}: ContextMenuContentProps) {
  return (
    <>
      {(title || detail) && (
        <div className="context-menu-heading">
          {title && <strong>{title}</strong>}
          {detail && <span>{detail}</span>}
        </div>
      )}
      <ContextMenuItems items={items} onClose={onClose} ariaLabel={ariaLabel} />
      {note && <p className="context-menu-note">{note}</p>}
    </>
  );
}

/** Keep this owner mounted with menu=null so dismissal can retain its exact
 * inert DOM. Existing direct-prop callers remain supported. */
export default function ContextMenu(props: ContextMenuProps | { menu: ContextMenuProps | null }) {
  const next = 'menu' in props ? props.menu : props;
  const retained = useRef<ContextMenuProps | null>(next);
  if (next) retained.current = next;
  const present = useExitPresence(Boolean(next), 120);
  return present && retained.current ? <ContextMenuSurface {...retained.current} active={Boolean(next)} /> : null;
}

function ContextMenuSurface({
  targetKey,
  x,
  y,
  items,
  onClose,
  className,
  closeIgnoreRef,
  ariaLabel = '快捷操作',
  title,
  detail,
  note,
  active,
}: ContextMenuProps & { active: boolean }) {
 // A moved anchor also starts a new branch context: fixed flyout coordinates
 // from the previous anchor cannot be reused. Keep the outer motion DOM.
  const contentKey = JSON.stringify([targetKey ?? null, x, y]);
  const menuRef = useRef<HTMLDivElement>(null);
  useWheelContainment(menuRef, active);
  const [position, setPosition] = useState({ x, y });
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const motionOwnerRef = useRef<object | null>(null);
 // Tab 关闭时浏览器已把焦点移到下一个自然目标，不能再把焦点拉回触发元素。
  const skipFocusRestoreRef = useRef(false);
  const dismissedRef = useRef(false);
  const dismiss = useCallback(() => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    const menu = menuRef.current;
    if (!skipFocusRestoreRef.current) previousFocusRef.current?.focus({ preventScroll: true });
    skipFocusRestoreRef.current = true;
    menu?.setAttribute('inert', '');
    menu?.setAttribute('aria-hidden', 'true');
    if (menu) menu.style.pointerEvents = 'none';
    onClose();
  }, [closeIgnoreRef, onClose]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    if (!active) {
      exitMenu(menu, motionOwnerRef.current ?? menu);
      return;
    }
    const updatePosition = () => {
      const margin = 8;
      const width = Math.min(
        menu.offsetWidth || menu.getBoundingClientRect().width,
        window.innerWidth - margin * 2,
      );
      const height = Math.min(
        menu.scrollHeight || menu.getBoundingClientRect().height,
        window.innerHeight - margin * 2,
      );
      menu.style.setProperty('--context-menu-max-height', `${window.innerHeight - margin * 2}px`);
      const nextPosition = {
        x: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
        y: Math.max(margin, Math.min(y, window.innerHeight - height - margin)),
      };
 // Set the final position before starting the animation or measuring its
 // origin; React keeps the declarative style in sync in the next render.
      menu.style.left = `${nextPosition.x}px`;
      menu.style.top = `${nextPosition.y}px`;
      setPosition(nextPosition);
    };

    updatePosition();
    dismissedRef.current = false;
    menu.removeAttribute('inert');
    menu.removeAttribute('aria-hidden');
    menu.style.removeProperty('pointer-events');
    const bounds = menu.getBoundingClientRect();
    motionOwnerRef.current ??= closeIgnoreRef?.current ?? previousFocusRef.current ?? document.activeElement ?? document.body;
    enterMenu(menu, motionOwnerRef.current,
      Math.max(0, Math.min(x - bounds.left, bounds.width)),
      Math.max(0, Math.min(y - bounds.top, bounds.height)), y <= bounds.top + bounds.height / 2);
 // Mobile submenus expand inside the parent surface. Re-clamp after that
 // disclosure changes the menu height, otherwise the new lower actions
 // can extend past the viewport with no remaining internal scroll range.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePosition);
    observer?.observe(menu);
    return () => { observer?.disconnect(); };
  }, [active, x, y, closeIgnoreRef, contentKey]);

  useEffect(() => {
    const panel = menuRef.current;
    return () => {
      finishMenuEnter(panel);
      if (motionOwnerRef.current) cancelMenuExit(motionOwnerRef.current);
    };
  }, []);

  const dismissForOverlayRef = useRef(dismiss);
  dismissForOverlayRef.current = dismiss;
  // Back closes the menu before it can close the screen underneath it.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!active || !menu) return undefined;
    return registerMobileOverlay(menu, () => dismissForOverlayRef.current());
  }, [active, contentKey]);

  useEffect(() => {
    if (!active) return undefined;
 // 记录打开菜单前的焦点（右键目标或触发按钮），关闭时按规则恢复。
 // 不用“只执行一次”标记：React StrictMode 会先执行一次
 // setup/cleanup 探测。如果跳过第二次 setup，菜单将保留在背景焦点。
    skipFocusRestoreRef.current = false;
    if (document.activeElement instanceof HTMLElement && !menuRef.current?.contains(document.activeElement)) {
      previousFocusRef.current = document.activeElement;
    }
    menuRef.current
      ?.querySelector<HTMLButtonElement>(
        '.context-menu-items > div > button:not(:disabled)',
      )
      ?.focus({ preventScroll: true });
    return () => {
      if (skipFocusRestoreRef.current) return;
      const target = previousFocusRef.current;
 // 触发元素可能已被卸载：安全降级为不恢复。
      if (target && target.isConnected && typeof target.focus === 'function') {
        try {
          target.focus({ preventScroll: true });
        } catch {
 // 忽略不可聚焦的恢复目标。
        }
      }
    };
  }, [active, contentKey]);

  useEffect(() => {
    if (!active) return undefined;
    function handlePointerDown(event: PointerEvent) {
      if (dismissedRef.current) return;
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || closeIgnoreRef?.current?.contains(target)) return;
      dismiss();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (dismissedRef.current) return;
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        dismiss();
        return;
      }

      if (event.key === 'Tab') {
        skipFocusRestoreRef.current = true;
        const menu = menuRef.current;
        if (menu && focusPastMenu(previousFocusRef.current, menu, event.shiftKey)) event.preventDefault();
        dismiss();
        return;
      }

    }

    function handleViewportChange(event: Event) {
      if (
        event.type === 'scroll'
        && event.target instanceof Node
        && menuRef.current?.contains(event.target)
      ) {
        return;
      }
      dismiss();
    }

    document.addEventListener('pointerdown', handlePointerDown, true);
 // 菜单是当前顶层交互：在捕获阶段先于应用级快捷键处理 Escape。
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [active, closeIgnoreRef, dismiss]);

  return createPortal(
    <div
      ref={menuRef}
      className={[
        'context-menu',
        'context-menu-surface',
        className ?? '',
      ].filter(Boolean).join(' ')}
      style={{ left: position.x, top: position.y }}
      aria-hidden={!active || undefined}
      {...(!active ? { inert: '' } : {})}
      onContextMenu={(event) => event.preventDefault()}
 >
      <ContextMenuContent
        key={contentKey}
        items={items}
        onClose={dismiss}
        ariaLabel={ariaLabel}
        title={title}
        detail={detail}
        note={note}
 />
    </div>,
    document.body,
  );
}
