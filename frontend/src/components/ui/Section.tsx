import { useId, type ReactNode, type Ref } from 'react';

interface SectionProps {
  title: string;
  /** For example a link that adds something here. */
  action?: ReactNode;
  /** To continue here after something else had the focus. */
  headingRef?: Ref<HTMLHeadingElement>;
  className?: string;
  children: ReactNode;
}

/** One white block of a page, named by its heading. */
export function Section({ title, action, headingRef, className = '', children }: SectionProps) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={`min-w-0 rounded-md border border-line bg-surface px-5 pt-2 pb-4 sm:px-6 sm:pt-3 sm:pb-5 ${className}`}
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2
          id={id}
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          className="text-lg font-bold"
        >
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
