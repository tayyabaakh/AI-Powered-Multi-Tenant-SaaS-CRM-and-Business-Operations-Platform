import { STATUS_LABELS } from './customer-labels';
import type { CustomerStatus } from './customers-api';

const TONES: Record<CustomerStatus, string> = {
  lead: 'border-marigold bg-notice-soft',
  prospect: 'border-[#2b4c8c] bg-[#e6ecf7]',
  active: 'border-pine bg-pine-soft',
  inactive: 'border-line-strong bg-canvas',
  churned: 'border-danger bg-danger-soft',
};

/** Shaped like the tab of a folder, as organizations are elsewhere in the app. */
export function StatusBadge({ status }: { status: CustomerStatus }) {
  return (
    <span
      className={`inline-block rounded-t-md border-b-2 px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap ${TONES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
