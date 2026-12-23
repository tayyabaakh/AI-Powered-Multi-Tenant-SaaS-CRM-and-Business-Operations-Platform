/** A folder behind a tab: each organization keeps its own. */
export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 text-lg font-extrabold ${className}`}>
      <svg viewBox="0 0 32 32" aria-hidden="true" className="size-7">
        <path fill="#f0b429" d="M4 8a3 3 0 0 1 3-3h7a3 3 0 0 1 3 3v5H4z" />
        <path fill="currentColor" d="M2 11h28v13a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4z" />
      </svg>
      NexaCRM
    </span>
  );
}
