import type { ReactNode } from 'react';

interface NoticeProps {
  tone?: 'info' | 'error';
  children: ReactNode;
  action?: ReactNode;
}

/** Errors interrupt a screen reader; other notices wait for a pause. */
export function Notice({ tone = 'info', children, action }: NoticeProps) {
  const isError = tone === 'error';
  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border-l-4 px-4 py-3 text-[0.9375rem] ${
        isError ? 'border-danger bg-danger-soft' : 'border-marigold bg-notice-soft'
      }`}
    >
      <div className="min-w-0 flex-1 basis-60">{children}</div>
      {action}
    </div>
  );
}
