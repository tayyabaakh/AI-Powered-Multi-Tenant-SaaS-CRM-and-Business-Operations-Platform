import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';

interface DisclosureProps {
  label: ReactNode;
  buttonClassName: string;
  panelClassName: string;
  children: ReactNode;
}

/** A button that opens a panel of links. Closes on Escape, on leaving it, and on navigation. */
export function Disclosure({ label, buttonClassName, panelClassName, children }: DisclosureProps) {
  const id = useId();
  const { key: locationKey } = useLocation();
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const isOpen = openedAt === locationKey;
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!root.current?.contains(event.target as Node)) setOpenedAt(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [isOpen]);

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && isOpen) {
          setOpenedAt(null);
          button.current?.focus();
        }
      }}
      onBlur={(event) => {
        // `null` also when the window itself loses focus, which should not close the panel.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setOpenedAt(null);
        }
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={() => setOpenedAt(isOpen ? null : locationKey)}
        className={buttonClassName}
      >
        {label}
      </button>
      <div id={id} hidden={!isOpen} className={panelClassName}>
        {children}
      </div>
    </div>
  );
}
