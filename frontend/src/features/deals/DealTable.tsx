import { Link, useSearchParams } from 'react-router';
import { formatDay } from '../../lib/format-date';
import { useMemberLabels } from '../customers/use-customers';
import type { Deal } from './deals-api';
import { formatMoney } from './format-money';
import { StageBadge } from './StageBadge';
import { useDealContext } from './use-deals';

export function DealTable({ deals }: { deals: Deal[] }) {
  const { basePath, customersPath } = useDealContext();
  const [params] = useSearchParams();
  const members = useMemberLabels();
  const cell = 'px-4 py-3 align-top';
  const wide = `${cell} hidden lg:table-cell`;
  const assignee = (deal: Deal) => (deal.assignedTo ? members.get(deal.assignedTo) : 'Nobody');
  return (
    <table className="w-full border-separate border-spacing-0 rounded-md border border-line bg-surface text-left">
      <caption className="sr-only">Deals</caption>
      <thead className="text-sm text-muted">
        <tr>
          <th scope="col" className={cell}>
            Deal
          </th>
          <th scope="col" className={`${cell} text-right`}>
            Value
          </th>
          <th scope="col" className={`${cell} hidden sm:table-cell`}>
            Stage
          </th>
          <th scope="col" className={`${wide} text-right`}>
            Probability
          </th>
          <th scope="col" className={wide}>
            Expected close
          </th>
          <th scope="col" className={wide}>
            Assigned to
          </th>
        </tr>
      </thead>
      <tbody>
        {deals.map((deal) => (
          <tr key={deal.id} className="*:border-t *:border-line hover:bg-pine-soft/50">
            <td className={`${cell} wrap-anywhere`}>
              <Link
                to={`${basePath}/${deal.id}`}
                state={{ filters: params.toString() }}
                className="font-bold text-pine underline-offset-4 hover:underline"
              >
                {deal.title}
              </Link>
              <Link
                to={`${customersPath}/${deal.customer.id}`}
                className="block text-sm text-muted underline-offset-4 hover:underline"
              >
                {deal.customer.name}
              </Link>
              {/* What the hidden columns say, for smaller screens. */}
              <span className="mt-2 block sm:hidden">
                <StageBadge stage={deal.stage} />
              </span>
              <span className="mt-1 block text-sm text-muted lg:hidden">
                {deal.probability}%
                {deal.expectedCloseDate && `, expected ${formatDay(deal.expectedCloseDate)}`}
                <span className="block">Assigned to: {assignee(deal)}</span>
              </span>
            </td>
            <td className={`${cell} text-right font-semibold`}>
              {formatMoney(deal.value, deal.currency)}
            </td>
            <td className={`${cell} hidden sm:table-cell`}>
              <StageBadge stage={deal.stage} />
            </td>
            <td className={`${wide} text-right`}>{deal.probability}%</td>
            <td className={`${wide} whitespace-nowrap`}>
              {deal.expectedCloseDate ? formatDay(deal.expectedCloseDate) : 'Not set'}
            </td>
            <td className={wide}>{assignee(deal)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
