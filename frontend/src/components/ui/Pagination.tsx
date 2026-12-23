import type { Pagination as PageInfo } from '../../lib/pagination';
import { Button } from './Button';

interface PaginationProps {
  /** Names the list, for example "Customers". */
  label: string;
  pagination: PageInfo;
  onChange: (page: number) => void;
}

/** Shown only when there is more than one page. */
export function Pagination({ label, pagination, onChange }: PaginationProps) {
  const { page, pageSize, total, totalPages } = pagination;
  if (totalPages <= 1) return null;
  const first = (page - 1) * pageSize + 1;
  // Not `disabled`, which would drop the keyboard focus on the first and last page.
  return (
    <nav aria-label={`${label}, pages`} className="mt-5 flex flex-wrap items-center gap-3">
      <Button
        variant="secondary"
        aria-disabled={page <= 1}
        onClick={() => page > 1 && onChange(page - 1)}
      >
        Previous
      </Button>
      <Button
        variant="secondary"
        aria-disabled={page >= totalPages}
        onClick={() => page < totalPages && onChange(page + 1)}
      >
        Next
      </Button>
      <p role="status" className="text-muted">
        {first} to {Math.min(page * pageSize, total)} of {total}
      </p>
    </nav>
  );
}
