import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { PageTitle } from '../../components/layout/Page';
import { buttonClass } from '../../components/ui/button-class';
import { ConfirmDelete } from '../../components/ui/ConfirmDelete';
import { Detail } from '../../components/ui/Detail';
import { FlashNotice } from '../../components/ui/FlashNotice';
import { Loading } from '../../components/ui/Loading';
import { Notice } from '../../components/ui/Notice';
import { Section } from '../../components/ui/Section';
import { SelectField } from '../../components/ui/SelectField';
import {
  DEAL_STAGE_LABELS,
  DEAL_STAGES,
  isClosedStage,
  type DealStage,
} from '../../lib/deal-pipeline';
import { describeError } from '../../lib/describe-error';
import { formatDate, formatDay } from '../../lib/format-date';
import { ActivitiesSection } from '../activities/ActivitiesSection';
import { useMemberLabels } from '../customers/use-customers';
import { NotesSection } from '../notes/NotesSection';
import { CloseDealPanel } from './CloseDealPanel';
import { canDeleteDeal, canEditDeal, canMoveDeal } from './deal-permissions';
import { DealError } from './DealError';
import { deleteDeal, type Deal, type StageChange } from './deals-api';
import { formatMoney } from './format-money';
import { StageBadge } from './StageBadge';
import { useDeal, useDealCache, useDealContext, useMoveDeal } from './use-deals';

function StageControl({ deal }: { deal: Deal }) {
  const move = useMoveDeal();
  const [closing, setClosing] = useState<DealStage | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<unknown>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const finish = (stage: DealStage): void => {
    setClosing(null);
    setMessage(`Moved to ${DEAL_STAGE_LABELS[stage]}.`);
  };
  return (
    <div className="mt-4 max-w-md">
      <SelectField
        label="Move to"
        value={closing ?? deal.stage}
        onChange={(event) => {
          const stage = event.target.value as DealStage;
          setError(null);
          setMessage('');
          setClosing(isClosedStage(stage) && stage !== deal.stage ? stage : null);
          if (isClosedStage(stage) || stage === deal.stage) return;
          move(deal.id, stage).then(() => finish(stage), setError);
        }}
        options={DEAL_STAGES.map((value) => ({ value, label: DEAL_STAGE_LABELS[value] }))}
      />
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className={message ? 'mt-2 font-semibold text-pine' : undefined}
      >
        {message}
      </p>
      {error !== null && (
        <div className="mt-3">
          <Notice tone="error">{describeError(error)}</Notice>
        </div>
      )}
      {closing && (
        <div className="mt-3">
          <CloseDealPanel
            key={closing}
            title={deal.title}
            stage={closing}
            onCancel={() => setClosing(null)}
            onClose={async (date) => {
              await move(deal.id, closing, date);
              finish(closing);
              status.current?.focus();
            }}
          />
        </div>
      )}
    </div>
  );
}

function StageHistory({ changes }: { changes: StageChange[] }) {
  const members = useMemberLabels();
  const who = (id: string | null): string =>
    (id && members.get(id)) || 'Someone who is no longer here';
  return (
    <Section title="Stage history">
      {changes.length === 0 ? (
        <p className="py-3 text-muted">Nothing recorded yet.</p>
      ) : (
        <ol className="mt-3">
          {changes.map(({ id, fromStage, toStage, changedBy, changedAt }) => (
            <li key={id} className="border-b border-line py-3 last:border-0">
              <p className="font-semibold">
                {fromStage
                  ? `${DEAL_STAGE_LABELS[fromStage]} to ${DEAL_STAGE_LABELS[toStage]}`
                  : `Created in ${DEAL_STAGE_LABELS[toStage]}`}
              </p>
              <p className="text-sm text-muted">
                {who(changedBy)}, {formatDate(changedAt)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

const NONE = <span className="font-normal text-muted">None</span>;

export function DealDetailPage() {
  const { dealId = '' } = useParams();
  const { client, organizationId, basePath, customersPath, role, userId } = useDealContext();
  const query = useDeal(dealId);
  const members = useMemberLabels();
  const cache = useDealCache();
  const navigate = useNavigate();
  const location = useLocation();
  // The view and filters that this page was opened from.
  const [filters] = useState(() => (location.state as { filters?: string } | null)?.filters ?? '');

  if (query.isPending) {
    return <Loading label="Loading the deal…" shape="record" />;
  }
  if (query.isError) {
    return <DealError title="The deal did not load" query={query} />;
  }
  const { deal, stageChanges } = query.data;
  const listPath = { pathname: basePath, search: filters };
  const member = (id: string | null, nobody: string) => (id ? members.get(id) : nobody);
  return (
    <>
      <Link
        to={listPath}
        className="mb-4 inline-flex min-h-11 items-center font-semibold text-pine underline underline-offset-4"
      >
        All deals
      </Link>
      <FlashNotice />
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 wrap-anywhere">
          <PageTitle>{deal.title}</PageTitle>
          <p className="mt-1">
            <Link to={`${customersPath}/${deal.customer.id}`} className="text-pine underline">
              {deal.customer.name}
            </Link>
          </p>
          <p className="mt-3 text-xl font-bold">{formatMoney(deal.value, deal.currency)}</p>
          <p className="mt-2">
            <StageBadge stage={deal.stage} />
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {canEditDeal(role, userId, deal) && (
            <Link to={`${basePath}/${deal.id}/edit`} className={buttonClass('primary')}>
              Edit deal
            </Link>
          )}
          {canDeleteDeal(role, deal) && (
            <ConfirmDelete
              label="Delete deal"
              question={`Delete ${deal.title}?`}
              consequence="Its stage history, activities and notes are deleted too. The customer stays. This cannot be undone."
              onDelete={async () => {
                await deleteDeal(client, organizationId, deal.id);
                await navigate(listPath, { state: { flash: `${deal.title} was deleted.` } });
                await cache.dealDeleted(deal.id);
              }}
            />
          )}
        </div>
      </div>
      {canMoveDeal(role, userId, deal) && <StageControl deal={deal} />}
      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="min-w-0 space-y-6">
          <Section title="Details">
            <dl className="mt-3">
              <Detail term="Contact">
                {deal.contact ? `${deal.contact.firstName} ${deal.contact.lastName}` : NONE}
              </Detail>
              <Detail term="Probability">{deal.probability}%</Detail>
              <Detail term="Expected close">
                {deal.expectedCloseDate ? formatDay(deal.expectedCloseDate) : NONE}
              </Detail>
              <Detail term="Closed on">
                {deal.actualCloseDate ? (
                  formatDay(deal.actualCloseDate)
                ) : (
                  <span className="font-normal text-muted">Still open</span>
                )}
              </Detail>
              <Detail term="Assigned to">{member(deal.assignedTo, 'Nobody')}</Detail>
              <Detail term="Created by">{member(deal.createdBy, 'Not known')}</Detail>
              <Detail term="Created">{formatDate(deal.createdAt)}</Detail>
              <Detail term="Last changed">{formatDate(deal.updatedAt)}</Detail>
            </dl>
            {deal.description && (
              <>
                <h3 className="mt-4 text-muted">Description</h3>
                <p className="mt-1 wrap-anywhere whitespace-pre-line">{deal.description}</p>
              </>
            )}
          </Section>
          <StageHistory changes={stageChanges} />
        </div>
        <div className="min-w-0 space-y-6">
          <ActivitiesSection customerId={deal.customerId} dealId={deal.id} />
          <NotesSection customerId={deal.customerId} dealId={deal.id} />
        </div>
      </div>
    </>
  );
}
