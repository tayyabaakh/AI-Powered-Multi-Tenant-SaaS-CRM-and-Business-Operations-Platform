export type ButtonVariant = 'primary' | 'secondary' | 'danger';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-pine text-white hover:bg-pine-deep',
  secondary: 'border border-line-strong bg-surface text-ink hover:bg-canvas',
  danger: 'bg-danger text-white hover:bg-[#841f14]',
};

/** Also for links that look like buttons. */
export const buttonClass = (variant: ButtonVariant): string =>
  `inline-flex min-h-11 items-center justify-center rounded-md px-4 text-[0.9375rem] font-semibold aria-disabled:cursor-default aria-disabled:opacity-60 ${VARIANTS[variant]}`;
