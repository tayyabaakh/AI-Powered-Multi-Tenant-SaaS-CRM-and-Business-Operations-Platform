import type { ReactNode } from 'react';

/** One line of a `<dl>`: what it is on the left, its value on the right. */
export function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-6 border-b border-line py-3 last:border-0">
      <dt className="text-muted">{term}</dt>
      <dd className="min-w-0 font-semibold break-words">{children}</dd>
    </div>
  );
}
