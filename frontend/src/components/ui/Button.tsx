import type { ButtonHTMLAttributes } from 'react';
import { buttonClass, type ButtonVariant } from './button-class';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** While true, the button shows this text and ignores clicks, but keeps the focus. */
  pendingLabel?: string | false;
}

export function Button({
  variant = 'primary',
  pendingLabel = false,
  className = '',
  type = 'button',
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const isPending = pendingLabel !== false;
  return (
    <button
      type={type}
      aria-disabled={isPending || undefined}
      onClick={(event) => {
        if (isPending) event.preventDefault();
        else onClick?.(event);
      }}
      className={`${buttonClass(variant)} ${className}`}
      {...rest}
    >
      {isPending ? pendingLabel : children}
    </button>
  );
}
