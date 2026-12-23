import { DEAL_STAGE_LABELS, type DealStage } from '../../lib/deal-pipeline';

const TONES: Record<DealStage, string> = {
  lead: 'border-marigold bg-notice-soft',
  qualified: 'border-[#7a4a9e] bg-[#f0e8f6]',
  proposal: 'border-[#2b4c8c] bg-[#e6ecf7]',
  negotiation: 'border-[#b4541a] bg-[#fbeadd]',
  closed_won: 'border-pine bg-pine-soft',
  closed_lost: 'border-danger bg-danger-soft',
};

/** The same folder tab as the status of a customer. */
export function StageBadge({ stage }: { stage: DealStage }) {
  return (
    <span
      className={`inline-block rounded-t-md border-b-2 px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap ${TONES[stage]}`}
    >
      {DEAL_STAGE_LABELS[stage]}
    </span>
  );
}
