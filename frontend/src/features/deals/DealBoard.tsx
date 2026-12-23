import { useRef, useState, type DragEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Loading } from '../../components/ui/Loading';
import { Notice } from '../../components/ui/Notice';
import { SelectField } from '../../components/ui/SelectField';
import {
  DEAL_STAGE_LABELS,
  DEAL_STAGES,
  isClosedStage,
  type DealStage,
} from '../../lib/deal-pipeline';
import { describeError } from '../../lib/describe-error';
import { formatDay } from '../../lib/format-date';
import { useMemberLabels } from '../customers/use-customers';
import { CloseDealPanel } from './CloseDealPanel';
import { canMoveDeal } from './deal-permissions';
import { changeDealQuery } from './deal-search-params';
import { DealError } from './DealError';
import type { Deal, DealQuery } from './deals-api';
import { formatMoney } from './format-money';
import { useDealContext, useDeals, useMoveDeal } from './use-deals';

const STAGE_OPTIONS = DEAL_STAGES.map((value) => ({ value, label: DEAL_STAGE_LABELS[value] }));

interface MoveHandlers {
  onMove: (deal: Deal, stage: DealStage) => void;
  onDrag: (deal: Deal | null) => void;
}

function DealCard({ deal, onMove, onDrag }: MoveHandlers & { deal: Deal }) {
  const { basePath, role, userId } = useDealContext();
  const [params] = useSearchParams();
  const members = useMemberLabels();
  const canMove = canMoveDeal(role, userId, deal);
  return (
    <li
      draggable={canMove}
      onDragStart={(event) => {
        event.dataTransfer?.setData('text/plain', deal.title);
        onDrag(deal);
      }}
      onDragEnd={() => onDrag(null)}
      className={`rounded-md border border-line bg-surface p-3 ${canMove ? 'lg:cursor-grab' : ''}`}
    >
      <h3 className="leading-snug wrap-anywhere">
        <Link
          to={`${basePath}/${deal.id}`}
          state={{ filters: params.toString() }}
          draggable={false}
          className="font-bold text-pine underline-offset-4 hover:underline"
        >
          {deal.title}
        </Link>
      </h3>
      <p className="text-sm wrap-anywhere text-muted">{deal.customer.name}</p>
      <p className="mt-2 font-semibold wrap-anywhere">
        {formatMoney(deal.value, deal.currency)}{' '}
        <span className="text-sm font-normal whitespace-nowrap text-muted">
          at {deal.probability}%
        </span>
      </p>
      <p className="text-sm text-muted">
        {deal.expectedCloseDate
          ? `Expected ${formatDay(deal.expectedCloseDate)}`
          : 'No close date yet'}
      </p>
      <p className="text-sm text-muted">
        {deal.assignedTo ? members.get(deal.assignedTo) : 'Assigned to nobody'}
      </p>
      {canMove && (
        <label className="mt-2 block text-sm">
          <span className="sr-only">Stage of {deal.title}</span>
          <select
            value={deal.stage}
            onChange={(event) => onMove(deal, event.target.value as DealStage)}
            className="min-h-11 w-full min-w-0 rounded-md border border-line-strong bg-surface px-1"
          >
            {STAGE_OPTIONS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
    </li>
  );
}

function Column({
  stage,
  query,
  isShown,
  canDrop,
  onDrop,
  ...handlers
}: MoveHandlers & {
  stage: DealStage;
  query: DealQuery;
  /** On small screens, where only one column fits. */
  isShown: boolean;
  canDrop: boolean;
  onDrop: () => void;
}) {
  const { basePath } = useDealContext();
  const [params] = useSearchParams();
  const [isOver, setIsOver] = useState(false);
  const result = useDeals({ ...query, stage, page: 1 });
  const total = result.data?.pagination.total ?? 0;
  const deals = result.data?.deals ?? [];
  const label = DEAL_STAGE_LABELS[stage];
  const inList = changeDealQuery(params, { view: 'list', stage }).toString();
  return (
    <section
      aria-label={`${label}${result.data ? `, ${total}` : ''}`}
      aria-busy={result.isPlaceholderData}
      onDragOver={(event: DragEvent) => {
        if (!canDrop) return;
        event.preventDefault();
        setIsOver(true);
      }}
      onDragLeave={(event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
      }}
      onDrop={(event: DragEvent) => {
        event.preventDefault();
        setIsOver(false);
        if (canDrop) onDrop();
      }}
      className={`min-w-0 rounded-md border p-2 lg:block ${isShown ? '' : 'hidden'} ${
        isOver && canDrop ? 'border-pine bg-pine-soft' : 'border-line bg-line/35'
      } ${result.isPlaceholderData ? 'opacity-60' : ''}`}
    >
      <h2 className="flex items-baseline justify-between gap-2 px-1 py-1 font-bold">
        {label}
        <span className="text-sm font-semibold text-muted">{result.data && total}</span>
      </h2>
      {result.isPending ? (
        <Loading label="Loading…" />
      ) : result.isError ? (
        <DealError title="These deals did not load" query={result} />
      ) : (
        <>
          <ul className="mt-1 grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            {deals.map((deal) => (
              <DealCard key={deal.id} deal={deal} {...handlers} />
            ))}
          </ul>
          {total === 0 && <p className="px-1 py-2 text-sm text-muted">No deals.</p>}
          {total > deals.length && (
            <Link
              to={{ pathname: basePath, search: inList }}
              className="mt-2 flex min-h-11 items-center px-1 font-semibold text-pine underline underline-offset-4"
            >
              Show all {total}
            </Link>
          )}
        </>
      )}
    </section>
  );
}

/**
 * One column per stage. Deals move by dragging or, with keyboard, touch or a screen reader, with
 * the list of stages on each card. Small screens show one column at a time.
 */
export function DealBoard({ query }: { query: DealQuery }) {
  const move = useMoveDeal();
  const [shown, setShown] = useState<DealStage>('lead');
  const [dragged, setDragged] = useState<Deal | null>(null);
  const [closing, setClosing] = useState<{ deal: Deal; stage: DealStage } | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<unknown>(null);
  const status = useRef<HTMLParagraphElement>(null);

  // The card is in another column afterwards, so the focus continues at the message.
  const finish = (deal: Deal, stage: DealStage): void => {
    setClosing(null);
    setMessage(`${deal.title} is now in ${DEAL_STAGE_LABELS[stage]}.`);
    status.current?.focus();
  };
  const onMove = (deal: Deal, stage: DealStage): void => {
    setError(null);
    setMessage('');
    if (stage === deal.stage) return;
    if (isClosedStage(stage)) {
      setClosing({ deal, stage });
      return;
    }
    setClosing(null);
    move(deal.id, stage).then(() => finish(deal, stage), setError);
  };

  return (
    <div data-wide>
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className={message ? 'mb-3 font-semibold text-pine' : undefined}
      >
        {message}
      </p>
      {error !== null && (
        <div className="mb-4">
          <Notice tone="error">{describeError(error)}</Notice>
        </div>
      )}
      {closing && (
        <div className="mb-4 max-w-xl">
          <CloseDealPanel
            key={`${closing.deal.id} ${closing.stage}`}
            title={closing.deal.title}
            stage={closing.stage}
            onCancel={() => setClosing(null)}
            onClose={async (date) => {
              await move(closing.deal.id, closing.stage, date);
              finish(closing.deal, closing.stage);
            }}
          />
        </div>
      )}
      <div className="mb-4 lg:hidden">
        <SelectField
          label="Show stage"
          value={shown}
          onChange={(event) => setShown(event.target.value as DealStage)}
          options={STAGE_OPTIONS}
        />
      </div>
      {/* `relative` keeps the hidden labels inside the part that scrolls. */}
      <div className="relative lg:overflow-x-auto">
        <div className="grid items-start gap-3 lg:grid-cols-[repeat(6,minmax(10.5rem,1fr))]">
          {DEAL_STAGES.map((stage) => (
            <Column
              key={stage}
              stage={stage}
              query={query}
              isShown={stage === shown}
              canDrop={dragged !== null && dragged.stage !== stage}
              onDrop={() => dragged && onMove(dragged, stage)}
              onMove={onMove}
              onDrag={setDragged}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
