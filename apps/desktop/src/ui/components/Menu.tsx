import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconGlyph, type ICONS } from './IconButton.tsx';
import iconStyles from './IconButton.module.css';
import { Tooltip } from './Tooltip.tsx';
import styles from './Menu.module.css';

export interface MenuItem {
  label: string;
  onSelect(): void;
  /** Marks the current choice in a pick-one list (role menuitemradio). */
  checked?: boolean;
  /** Greyed out and inert; `hint` says why, in a tooltip. */
  disabled?: boolean;
  hint?: string;
}

interface MenuButtonProps {
  /** Accessible name of the button. */
  label: string;
  className?: string;
  items: MenuItem[];
  children?: ReactNode;
  /** Where the list opens relative to the button. Above is a drop-up. */
  placement?: 'below' | 'above';
  /**
   * Fixed width of the list in px, so it never resizes with its items. 'trigger' makes the list
   * exactly as wide as the button that opened it.
   */
  menuWidth?: number | 'trigger';
  disabled?: boolean;
  /** Small, centred labels, for short labels in a menu as narrow as its button. */
  compact?: boolean;
  /** A tooltip for the button itself (one word is usually enough). */
  tip?: string;
  /** Draws the button as a standard icon button (30px, `IconButton` look) instead of text. */
  icon?: keyof typeof ICONS;
}

type Position = { left: number; top?: number; bottom?: number; width?: number | undefined };

/** A button that opens a menu. Arrow keys move, Escape closes, focus returns to the button. */
export function MenuButton({
  label,
  className,
  items,
  children,
  placement = 'below',
  menuWidth,
  disabled,
  compact,
  tip,
  icon,
}: MenuButtonProps) {
  const [position, setPosition] = useState<Position | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const open = position !== null;

  useEffect(() => {
    if (!open) return;
    const entries = menu.current?.querySelectorAll('button');
    const current = menu.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    (current ?? entries?.[0])?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setPosition(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const toggle = () => {
    const rect = button.current?.getBoundingClientRect();
    if (open || !rect) return setPosition(null);
    const width = menuWidth === 'trigger' ? Math.round(rect.width) : menuWidth;
    const left = Math.max(4, Math.min(rect.left, window.innerWidth - (width ?? 200) - 4));
    setPosition(
      placement === 'above'
        ? { left, bottom: window.innerHeight - rect.top + 4, width }
        : { left, top: rect.bottom + 4, width },
    );
  };

  const close = () => {
    setPosition(null);
    button.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const entries = [...(menu.current?.querySelectorAll('button') ?? [])];
    const index = entries.indexOf(document.activeElement as HTMLButtonElement);
    const targets: Record<string, number> = {
      ArrowDown: (index + 1) % entries.length,
      ArrowUp: (index - 1 + entries.length) % entries.length,
      Home: 0,
      End: entries.length - 1,
    };
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close();
    } else if (event.key in targets) {
      event.preventDefault();
      entries[targets[event.key] as number]?.focus();
    }
  };

  const trigger = (
    <button
      ref={button}
      type="button"
      className={icon ? [iconStyles.button, className].filter(Boolean).join(' ') : className}
      aria-label={label}
      disabled={disabled}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      onClick={toggle}
    >
      {icon ? (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={iconStyles.icon}>
          <IconGlyph name={icon} />
        </svg>
      ) : (
        children
      )}
    </button>
  );

  return (
    <>
      {tip ? (
        <Tooltip label={tip} placement={placement}>
          {trigger}
        </Tooltip>
      ) : (
        trigger
      )}
      {position &&
        createPortal(
          <div
            ref={menu}
            id={menuId}
            className={styles.menu}
            role="menu"
            aria-label={label}
            style={
              position.width
                ? { ...position, minWidth: position.width, boxSizing: 'border-box' }
                : position
            }
            onKeyDown={onKeyDown}
          >
            {items.map((item) => {
              const entry = (
                <button
                  key={item.label}
                  type="button"
                  className={[
                    compact ? `${styles.item} ${styles.compact}` : styles.item,
                    item.disabled ? styles.itemDisabled : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={item.checked}
                  aria-disabled={item.disabled ? true : undefined}
                  onClick={() => {
                    if (item.disabled) return;
                    close();
                    item.onSelect();
                  }}
                >
                  {item.label}
                </button>
              );
              return item.disabled && item.hint ? (
                <Tooltip key={item.label} label={item.hint} placement="right">
                  {entry}
                </Tooltip>
              ) : (
                entry
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
