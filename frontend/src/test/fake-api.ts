import type { ActivityPriority, ActivityStatus, ActivityType } from '../lib/activity-options';
import type { AuthUser } from '../lib/auth-client';
import {
  DEAL_STAGES,
  isClosedStage,
  STAGE_PROBABILITY,
  type DealStage,
} from '../lib/deal-pipeline';

type Role = 'owner' | 'admin' | 'manager' | 'member' | 'viewer';
type Status = 'active' | 'suspended' | 'archived';

interface Account extends AuthUser {
  password: string;
}
interface Organization {
  id: string;
  name: string;
  slug: string;
  status: Status;
  subscriptionPlan: 'free' | 'starter';
  createdAt: string;
  members: Map<string, Role>;
}
type CustomerStatus = 'lead' | 'prospect' | 'active' | 'inactive' | 'churned';
interface CustomerRow {
  id: string;
  organizationId: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  status: CustomerStatus;
  assignedTo: string | null;
  createdAt: string;
  updatedAt: string;
}
interface ContactRow {
  id: string;
  organizationId: string;
  customerId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
}
interface DealRow {
  id: string;
  organizationId: string;
  customerId: string;
  contactId: string | null;
  title: string;
  description: string | null;
  value: string;
  currency: string;
  stage: DealStage;
  probability: number;
  expectedCloseDate: string | null;
  actualCloseDate: string | null;
  assignedTo: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}
interface ActivityRow {
  id: string;
  organizationId: string;
  customerId: string;
  contactId: string | null;
  dealId: string | null;
  assignedTo: string | null;
  type: ActivityType;
  title: string;
  description: string | null;
  status: ActivityStatus;
  priority: ActivityPriority;
  dueAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
interface NoteRow {
  id: string;
  organizationId: string;
  customerId: string;
  dealId: string | null;
  createdBy: string;
  title: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
}
type Body = Record<string, string | null>;
interface Token {
  userId: string;
  session: number;
  organizationId?: string;
}
export interface Call {
  route: string;
  /** Whose token was sent. */
  userId?: string;
  organizationId?: string;
  query: Record<string, string>;
  body?: Body;
}
interface Result {
  status: number;
  body?: unknown;
}

const refusal = (status: number, code: string, message = code, details?: unknown): Result => ({
  status,
  body: { error: { code, message, details } },
});

/**
 * Imitates the parts of the API that the UI uses: one browser with one refresh cookie, however
 * many tabs, plus the same checks of tokens and memberships as the real one.
 */
export class FakeApi {
  readonly calls: Call[] = [];
  readonly accounts: Account[] = [];
  readonly organizations: Organization[] = [];
  readonly customers: CustomerRow[] = [];
  readonly contacts: ContactRow[] = [];
  readonly deals: DealRow[] = [];
  readonly activities: ActivityRow[] = [];
  readonly notes: NoteRow[] = [];
  readonly stageChanges: Array<{
    id: string;
    organizationId: string;
    dealId: string;
    fromStage: DealStage | null;
    toStage: DealStage;
    changedBy: string | null;
    changedAt: string;
  }> = [];
  /** Customers that cannot be deleted. */
  readonly withDeals = new Set<string>();
  /** Replaces or delays the answer to a route, such as `GET /organizations`. */
  readonly overrides = new Map<string, () => Promise<Result | undefined> | Result | undefined>();
  expiresIn = 900;
  private cookie: { userId: string; session: number } | null = null;
  private readonly liveSessions = new Set<number>();
  private readonly tokens = new Map<string, Token>();
  private counter = 0;

  addAccount(name: string): Account {
    const id = `user-${name.toLowerCase()}`;
    const email = `${name.toLowerCase()}@example.test`;
    const account = { id, name, email, status: 'active', password: `${name}-password-1` };
    this.accounts.push(account);
    return account;
  }

  addOrganization(name: string, members: Array<[Account, Role]>, status: Status = 'active') {
    const slug = name.toLowerCase().replaceAll(' ', '-');
    const organization: Organization = {
      id: `org-${slug}`,
      name,
      slug,
      status,
      subscriptionPlan: 'free',
      createdAt: '2026-05-04T10:00:00.000Z',
      members: new Map(members.map(([account, role]) => [account.id, role])),
    };
    this.organizations.push(organization);
    return organization;
  }

  addCustomer(organization: Organization, name: string, values: Partial<CustomerRow> = {}) {
    const time = new Date(Date.UTC(2026, 5, 1) + (this.counter += 1) * 1000).toISOString();
    const customer: CustomerRow = {
      id: `customer-${this.counter}`,
      organizationId: organization.id,
      name,
      email: null,
      phone: null,
      company: null,
      status: 'lead',
      assignedTo: null,
      createdAt: time,
      updatedAt: time,
      ...values,
    };
    this.customers.push(customer);
    return customer;
  }

  addContact(customer: CustomerRow, firstName: string, lastName: string) {
    const contact: ContactRow = {
      id: `contact-${(this.counter += 1)}`,
      organizationId: customer.organizationId,
      customerId: customer.id,
      firstName,
      lastName,
      email: null,
      phone: null,
      jobTitle: null,
    };
    this.contacts.push(contact);
    return contact;
  }

  addDeal(customer: CustomerRow, title: string, values: Partial<DealRow> = {}) {
    const time = new Date(Date.UTC(2026, 6, 1) + (this.counter += 1) * 1000).toISOString();
    const stage = values.stage ?? 'lead';
    const deal: DealRow = {
      id: `deal-${this.counter}`,
      organizationId: customer.organizationId,
      customerId: customer.id,
      contactId: null,
      title,
      description: null,
      value: '100.00',
      currency: 'USD',
      stage,
      probability: STAGE_PROBABILITY[stage],
      expectedCloseDate: null,
      actualCloseDate: isClosedStage(stage) ? '2026-06-30' : null,
      assignedTo: null,
      createdBy: null,
      createdAt: time,
      updatedAt: time,
      ...values,
    };
    this.deals.push(deal);
    this.recordStage(deal, null, deal.createdBy);
    return deal;
  }

  addActivity(customer: CustomerRow, title: string, values: Partial<ActivityRow> = {}) {
    const time = new Date(Date.UTC(2026, 7, 1) + (this.counter += 1) * 1000).toISOString();
    const activity: ActivityRow = {
      id: `activity-${this.counter}`,
      organizationId: customer.organizationId,
      customerId: customer.id,
      contactId: null,
      dealId: null,
      assignedTo: null,
      type: 'task',
      title,
      description: null,
      status: 'pending',
      priority: 'medium',
      dueAt: null,
      completedAt: values.status === 'completed' ? time : null,
      createdAt: time,
      updatedAt: time,
      ...values,
    };
    this.activities.push(activity);
    return activity;
  }

  addNote(customer: CustomerRow, author: Account, content: string, values: Partial<NoteRow> = {}) {
    const time = new Date(Date.UTC(2026, 8, 1) + (this.counter += 1) * 1000).toISOString();
    const note: NoteRow = {
      id: `note-${this.counter}`,
      organizationId: customer.organizationId,
      customerId: customer.id,
      dealId: null,
      createdBy: author.id,
      title: null,
      content,
      createdAt: time,
      updatedAt: time,
      ...values,
    };
    this.notes.push(note);
    return note;
  }

  private recordStage(deal: DealRow, fromStage: DealStage | null, changedBy: string | null) {
    this.stageChanges.unshift({
      id: `change-${(this.counter += 1)}`,
      organizationId: deal.organizationId,
      dealId: deal.id,
      fromStage,
      toStage: deal.stage,
      changedBy,
      changedAt: deal.updatedAt,
    });
  }

  /** As if this browser had signed in earlier, or in another tab. */
  startSession(account: Account): void {
    if (this.cookie) this.liveSessions.delete(this.cookie.session);
    const session = (this.counter += 1);
    this.liveSessions.add(session);
    this.cookie = { userId: account.id, session };
  }

  /** Ends all sessions on the server, for example because the account was suspended. */
  endSessions(): void {
    this.liveSessions.clear();
  }

  count = (route: string): number => this.calls.filter((call) => call.route === route).length;

  callsTo = (route: string): Call[] => this.calls.filter((call) => call.route === route);

  /** Holds back the answers to a route until `release` is called. */
  hold(route: string): { release: () => void } {
    let release = (): void => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    this.overrides.set(route, async () => {
      await released;
      return undefined;
    });
    return {
      release: () => {
        this.overrides.delete(route);
        release();
      },
    };
  }

  fetch: typeof fetch = async (input, init) => {
    const headers = init?.headers as Record<string, string>;
    const value = headers['authorization']?.replace('Bearer ', '');
    const token = value ? this.tokens.get(value) : undefined;
    const { pathname, searchParams } = new URL(String(input));
    const query = Object.fromEntries(searchParams);
    const route = `${init?.method ?? 'GET'} ${pathname}`;
    const body = init?.body ? (JSON.parse(String(init.body)) as Body) : {};
    this.calls.push({
      route,
      userId: token?.userId,
      organizationId: token?.organizationId,
      query,
      body,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const result = (await this.overrides.get(route)?.()) ?? this.answer(route, token, body, query);
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
    });
  };

  private issue(token: Token): string {
    const value = `token-${(this.counter += 1)}`;
    this.tokens.set(value, token);
    return value;
  }

  private signedIn(account: Account, status = 200): Result {
    if (!this.cookie) throw new Error('No session');
    const { id, name, email, status: accountStatus } = account;
    const user = { id, name, email, status: accountStatus };
    const accessToken = this.issue({ ...this.cookie });
    return { status, body: { user, accessToken, expiresIn: this.expiresIn } };
  }

  private access(organization: Organization, token: Token) {
    const { members, ...details } = organization;
    return {
      organization: details,
      membership: {
        id: 'membership',
        organizationId: organization.id,
        userId: token.userId,
        role: members.get(token.userId),
      },
    };
  }

  private select(organizationId: string | null | undefined, token: Token): Result {
    const organization = this.organizations.find(({ id }) => id === organizationId);
    if (!organization?.members.has(token.userId) || organization.status !== 'active') {
      return refusal(403, 'ORG_ACCESS_DENIED');
    }
    const orgAccessToken = this.issue({ ...token, organizationId: organization.id });
    return {
      status: 200,
      body: { ...this.access(organization, token), orgAccessToken, expiresIn: this.expiresIn },
    };
  }

  private page<T>(rows: T[], query: Record<string, string>) {
    const page = Number(query['page']);
    const pageSize = Number(query['pageSize']);
    const total = rows.length;
    return {
      rows: rows.slice((page - 1) * pageSize, page * pageSize),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  /** The customer and contact routes, with the permission rules of the real API. */
  private crm(
    route: string,
    organization: Organization,
    userId: string,
    body: Body,
    query: Record<string, string>,
  ): Result {
    const role = organization.members.get(userId) as Role;
    const managesAll = ['owner', 'admin', 'manager'].includes(role);
    const own = <T extends { organizationId: string }>(rows: T[]): T[] =>
      rows.filter(({ organizationId }) => organizationId === organization.id);
    // Blank text means "no value", as in the real API.
    const values = Object.fromEntries(
      Object.entries(body).map(([name, value]) => [name, value || null]),
    );
    const mayEdit = (customer: CustomerRow): boolean =>
      managesAll || (role === 'member' && customer.assignedTo === userId);

    if (route === 'GET /customers') {
      const { search = '', status, assignedTo, sort = 'createdAt', order } = query;
      const assignee = assignedTo === 'me' ? userId : assignedTo;
      const found = own(this.customers)
        .filter(({ name, company, email, phone }) =>
          [name, company, email, phone].some((text) =>
            (text ?? '').toLowerCase().includes(search.toLowerCase()),
          ),
        )
        .filter((customer) => !status || customer.status === status)
        .filter((customer) => !assignee || (customer.assignedTo ?? 'unassigned') === assignee)
        .sort((a, b) => {
          const [left, right] = [a, b].map((row) => String(row[sort as keyof CustomerRow]));
          return (left ?? '').localeCompare(right ?? '') * (order === 'asc' ? 1 : -1);
        });
      const { rows, pagination } = this.page(found, query);
      return { status: 200, body: { customers: rows, pagination } };
    }
    if (route === 'POST /customers') {
      if (role === 'viewer') return refusal(403, 'FORBIDDEN');
      const assignedTo = managesAll ? null : userId;
      const customer = this.addCustomer(organization, body['name'] ?? '', {
        assignedTo,
        ...values,
      });
      return { status: 201, body: { customer } };
    }

    const [method, , collection, id, child] = route.split(/[ /]/);
    const contact = own(this.contacts).find((row) => collection === 'contacts' && row.id === id);
    if (collection === 'contacts' && !contact) return refusal(404, 'CONTACT_NOT_FOUND');
    const customerId = contact?.customerId ?? id;
    const customer = own(this.customers).find((row) => row.id === customerId);
    if (!customer) return refusal(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');

    if (method === 'GET' && child === 'contacts') {
      const found = this.contacts.filter((row) => row.customerId === customer.id);
      const { rows, pagination } = this.page(found, query);
      return { status: 200, body: { contacts: rows, pagination } };
    }
    if (method === 'GET') return { status: 200, body: { customer } };
    if (!(method === 'DELETE' ? managesAll : mayEdit(customer))) return refusal(403, 'FORBIDDEN');
    if (method === 'POST') {
      const added = this.addContact(customer, body['firstName'] ?? '', body['lastName'] ?? '');
      return { status: 201, body: { contact: Object.assign(added, values) } };
    }
    if (method === 'PATCH') {
      return {
        status: 200,
        body: contact
          ? { contact: Object.assign(contact, values) }
          : { customer: Object.assign(customer, values) },
      };
    }
    if (contact) {
      this.contacts.splice(this.contacts.indexOf(contact), 1);
    } else {
      if (this.withDeals.has(customer.id)) {
        return refusal(409, 'CUSTOMER_HAS_DEALS', 'This customer has deals.');
      }
      this.customers.splice(this.customers.indexOf(customer), 1);
    }
    return { status: 204 };
  }

  /** The deal routes, with the permission and stage rules of the real API. */
  private pipeline(
    route: string,
    organization: Organization,
    userId: string,
    body: Body,
    query: Record<string, string>,
  ): Result {
    const role = organization.members.get(userId) as Role;
    const isAdmin = ['owner', 'admin'].includes(role);
    const managesAll = isAdmin || role === 'manager';
    const isOwn = (row: { organizationId: string }) => row.organizationId === organization.id;
    const customerOf = (deal: DealRow) =>
      this.customers.find(({ id }) => id === deal.customerId) as CustomerRow;
    const details = (deal: DealRow) => ({
      ...deal,
      customer: { id: deal.customerId, name: customerOf(deal).name },
      contact: this.contacts.find(({ id }) => id === deal.contactId) ?? null,
    });
    const change = (deal: DealRow, values: Partial<DealRow>): void => {
      const before = deal.stage;
      Object.assign(deal, values);
      if (deal.stage === before) return;
      const isClosed = isClosedStage(deal.stage);
      deal.probability = values.probability ?? STAGE_PROBABILITY[deal.stage];
      deal.actualCloseDate = isClosed ? (values.actualCloseDate ?? '2026-07-15') : null;
      this.recordStage(deal, before, userId);
    };
    const invalid = (field: string): Result =>
      refusal(400, 'VALIDATION_ERROR', 'Invalid', { fieldErrors: { [field]: ['Not valid'] } });
    const values = body as unknown as Partial<DealRow>;

    const assignee = query['assignedTo'] === 'me' ? userId : query['assignedTo'];
    const text = (query['search'] ?? '').toLowerCase();
    const found = this.deals.filter(
      (deal) =>
        isOwn(deal) &&
        [deal.title, customerOf(deal).name].some((name) => name.toLowerCase().includes(text)) &&
        (!query['stage'] || deal.stage === query['stage']) &&
        (!assignee || (deal.assignedTo ?? 'unassigned') === assignee) &&
        (!query['customerId'] || deal.customerId === query['customerId']) &&
        (!query['currency'] || deal.currency === query['currency']) &&
        (!query['minValue'] || Number(deal.value) >= Number(query['minValue'])) &&
        (!query['maxValue'] || Number(deal.value) <= Number(query['maxValue'])) &&
        (!query['expectedCloseFrom'] ||
          (deal.expectedCloseDate ?? '') >= query['expectedCloseFrom']),
    );
    if (route === 'GET /deals') {
      const { sort = 'createdAt', order } = query;
      found.sort((a, b) => {
        const [left, right] = [a, b].map((row) => String(row[sort as keyof DealRow]));
        return (left ?? '').localeCompare(right ?? '') * (order === 'asc' ? 1 : -1);
      });
      const { rows, pagination } = this.page(found, query);
      return { status: 200, body: { deals: rows.map(details), pagination } };
    }
    if (route === 'GET /deals/summary') {
      const currencies = [...new Set(found.map(({ currency }) => currency))].sort();
      const total = (rows: DealRow[], weigh: (deal: DealRow) => number = () => 1) =>
        rows.reduce((sum, deal) => sum + Number(deal.value) * weigh(deal), 0).toFixed(2);
      const summary = currencies.map((currency) => {
        const rows = found.filter((deal) => deal.currency === currency);
        const open = rows.filter(({ stage }) => !isClosedStage(stage));
        const won = rows.filter(({ stage }) => stage === 'closed_won');
        const lost = rows.filter(({ stage }) => stage === 'closed_lost');
        return {
          currency,
          openCount: open.length,
          openValue: total(open),
          weightedValue: total(open, ({ probability }) => probability / 100),
          wonCount: won.length,
          wonValue: total(won),
          lostCount: lost.length,
          lostValue: total(lost),
        };
      });
      return { status: 200, body: { summary: { currencies: summary } } };
    }
    if (route === 'POST /deals') {
      if (role === 'viewer') return refusal(403, 'FORBIDDEN');
      const customer = this.customers.find((row) => isOwn(row) && row.id === values.customerId);
      if (!customer) return invalid('customerId');
      const assignedTo = managesAll ? null : userId;
      const deal = this.addDeal(customer, '', { assignedTo, createdBy: userId, ...values });
      return { status: 201, body: { deal: details(deal) } };
    }

    const [method, , , id] = route.split(/[ /]/);
    const deal = this.deals.find((row) => isOwn(row) && row.id === id);
    if (!deal) return refusal(404, 'DEAL_NOT_FOUND', 'Deal not found.');
    if (method === 'GET') {
      const stageChanges = this.stageChanges.filter(({ dealId }) => dealId === deal.id);
      return { status: 200, body: { deal: details(deal), stageChanges } };
    }
    if (method === 'DELETE') {
      if (!managesAll) return refusal(403, 'FORBIDDEN');
      if (!isAdmin && deal.stage === 'closed_won') return refusal(403, 'WON_DEAL_PROTECTED');
      this.deals.splice(this.deals.indexOf(deal), 1);
      return { status: 204 };
    }
    if (!managesAll && !(role === 'member' && deal.assignedTo === userId)) {
      return refusal(403, 'FORBIDDEN', 'You can change only deals that are assigned to you.');
    }
    const mayReopen = isAdmin || (managesAll && deal.stage !== 'closed_won');
    if (values.stage && values.stage !== deal.stage && isClosedStage(deal.stage) && !mayReopen) {
      return refusal(403, 'DEAL_REOPEN_FORBIDDEN', 'This deal is closed.');
    }
    change(deal, values);
    return { status: 200, body: { deal: details(deal) } };
  }

  /** The activity and note routes, with the permission rules of the real API. */
  private work(
    route: string,
    organization: Organization,
    userId: string,
    body: Body,
    query: Record<string, string>,
  ): Result {
    const role = organization.members.get(userId) as Role;
    const managesAll = ['owner', 'admin', 'manager'].includes(role);
    const isOwn = (row: { organizationId: string }) => row.organizationId === organization.id;
    const invalid = (field: string): Result =>
      refusal(400, 'VALIDATION_ERROR', 'Invalid', { fieldErrors: { [field]: ['Not valid'] } });
    const customer = this.customers.find((row) => isOwn(row) && row.id === body['customerId']);
    const deal = this.deals.find((row) => isOwn(row) && row.id === body['dealId']);
    const now = new Date().toISOString();
    const [method, , collection, id] = route.split(/[ /]/);
    const isNote = collection === 'notes';
    const answerWith = (row: ActivityRow | NoteRow, status = 200): Result => ({
      status,
      body: isNote
        ? { note: this.describe(row as NoteRow) }
        : { activity: this.describeActivity(row as ActivityRow) },
    });

    if (method === 'GET' && !id) {
      if (isNote) {
        const found = this.notes
          .filter(isOwn)
          .filter((row) => !query['customerId'] || row.customerId === query['customerId'])
          .filter((row) => !query['dealId'] || row.dealId === query['dealId'])
          .reverse();
        const { rows, pagination } = this.page(found, query);
        return { status: 200, body: { notes: rows.map(this.describe), pagination } };
      }
      const { rows, pagination } = this.page(this.findWork(organization, userId, query), query);
      return { status: 200, body: { activities: rows.map(this.describeActivity), pagination } };
    }
    if (method === 'POST') {
      if (role === 'viewer') return refusal(403, 'FORBIDDEN');
      if (!customer) return invalid('customerId');
      if (body['dealId'] && deal?.customerId !== customer.id) return invalid('dealId');
      if (isNote) {
        const account = this.accounts.find((row) => row.id === userId) as Account;
        const note = this.addNote(customer, account, '', { createdAt: now, updatedAt: now });
        return answerWith(Object.assign(note, body), 201);
      }
      const assignedTo = managesAll ? null : userId;
      return answerWith(this.addActivity(customer, '', { assignedTo, ...body }), 201);
    }
    const rows: Array<ActivityRow | NoteRow> = isNote ? this.notes : this.activities;
    const row = rows.find((candidate) => isOwn(candidate) && candidate.id === id);
    if (!row) return refusal(404, isNote ? 'NOTE_NOT_FOUND' : 'ACTIVITY_NOT_FOUND', 'Not found.');
    if (method === 'GET') return answerWith(row);
    const owner = 'createdBy' in row ? row.createdBy : row.assignedTo;
    if (!managesAll && !(role === 'member' && owner === userId)) {
      return refusal(403, 'FORBIDDEN', 'You can change only your own.');
    }
    if (method === 'DELETE') {
      rows.splice(rows.indexOf(row), 1);
      return { status: 204 };
    }
    if (body['dealId'] && deal?.customerId !== (body['customerId'] ?? row.customerId)) {
      return invalid('dealId');
    }
    Object.assign(row, body, { updatedAt: now });
    if ('status' in row) {
      row.completedAt = row.status === 'completed' ? (row.completedAt ?? now) : null;
    }
    return answerWith(row);
  }

  private findWork(
    organization: Organization,
    userId: string,
    query: Record<string, string>,
  ): ActivityRow[] {
    const assignee = query['assignedTo'] === 'me' ? userId : query['assignedTo'];
    const text = (query['search'] ?? '').toLowerCase();
    const { sort = 'dueAt', order = 'asc' } = query;
    const matches = (name: 'type' | 'status' | 'priority' | 'customerId' | 'dealId') => {
      return (row: ActivityRow) => !query[name] || row[name] === query[name];
    };
    return this.activities
      .filter(({ organizationId }) => organizationId === organization.id)
      .filter(({ title }) => title.toLowerCase().includes(text))
      .filter(matches('type'))
      .filter(matches('status'))
      .filter(matches('priority'))
      .filter(matches('customerId'))
      .filter(matches('dealId'))
      .filter((row) => !assignee || (row.assignedTo ?? 'unassigned') === assignee)
      .filter((row) => {
        if (!query['due']) return true;
        const isDue = row.status === 'pending' && row.dueAt !== null;
        return isDue && this.isOverdue(row) === (query['due'] === 'overdue');
      })
      .filter(({ dueAt }) => !query['dueFrom'] || (dueAt !== null && dueAt >= query['dueFrom']))
      .filter(({ dueAt }) => !query['dueBefore'] || (dueAt !== null && dueAt < query['dueBefore']))
      .sort((a, b) => {
        const [left, right] = [a, b].map((row) => row[sort as keyof ActivityRow]);
        // Without a time: last, whatever the order.
        if (!left || !right) return left ? -1 : right ? 1 : 0;
        return left.localeCompare(right) * (order === 'asc' ? 1 : -1);
      });
  }

  private isOverdue = ({ status, dueAt }: ActivityRow): boolean =>
    status === 'pending' && dueAt !== null && Date.parse(dueAt) < Date.now();

  private describe = <T extends { customerId: string; dealId?: string | null }>(row: T) => ({
    ...row,
    customer: this.customers.find(({ id }) => id === row.customerId),
    deal: this.deals.find(({ id }) => id === row.dealId) ?? null,
  });

  private describeActivity = (row: ActivityRow) => ({
    ...this.describe(row),
    contact: this.contacts.find(({ id }) => id === row.contactId) ?? null,
    isOverdue: this.isOverdue(row),
  });

  /** The dashboard, counted from the same records as the lists. */
  private dashboard(
    route: string,
    organization: Organization,
    userId: string,
    query: Record<string, string>,
  ): Result {
    const assignee = query['assignedTo'] === 'me' ? userId : query['assignedTo'];
    const isIn = (time: string): boolean =>
      (!query['from'] || time >= query['from']) && (!query['before'] || time < query['before']);
    const select = <T extends { organizationId: string; assignedTo: string | null }>(
      rows: T[],
      timeOf: (row: T) => string | null,
    ): T[] =>
      rows.filter((row) => {
        const time = timeOf(row);
        return (
          row.organizationId === organization.id &&
          (!assignee || (row.assignedTo ?? 'unassigned') === assignee) &&
          (time === null ? !query['from'] && !query['before'] : isIn(time))
        );
      });
    const customers = select(this.customers, ({ createdAt }) => createdAt);
    const deals = select(this.deals, ({ createdAt }) => createdAt).filter(
      ({ stage }) => !query['stage'] || stage === query['stage'],
    );
    const planned = select(this.activities, ({ dueAt }) => dueAt).filter(
      ({ status, dueAt }) => status === 'pending' && dueAt !== null,
    );
    const count = (stage: DealStage): number => deals.filter((row) => row.stage === stage).length;
    const [won, lost] = [count('closed_won'), count('closed_lost')];
    const sum = (rows: DealRow[], weigh: (deal: DealRow) => number = () => 1): string =>
      rows.reduce((total, deal) => total + Number(deal.value) * weigh(deal), 0).toFixed(2);
    const weighted = (rows: DealRow[]) => sum(rows, ({ probability }) => probability / 100);
    const byCurrency = <T>(rows: DealRow[], describe: (currency: string, own: DealRow[]) => T) =>
      [...new Set(rows.map(({ currency }) => currency))].sort().map((currency) =>
        describe(
          currency,
          rows.filter((row) => row.currency === currency),
        ),
      );

    if (route === 'GET /dashboard/overview') {
      const overview = {
        customers: customers.length,
        contacts: this.contacts.filter((row) => row.organizationId === organization.id).length,
        deals: { total: deals.length, open: deals.length - won - lost, won, lost },
        activities: {
          overdue: planned.filter(this.isOverdue).length,
          upcoming: planned.filter((row) => !this.isOverdue(row)).length,
        },
        currencies: byCurrency(deals, (currency, rows) => {
          const open = rows.filter(({ stage }) => !isClosedStage(stage));
          const closed = (stage: DealStage) => rows.filter((row) => row.stage === stage);
          return {
            currency,
            openCount: open.length,
            openValue: sum(open),
            weightedValue: weighted(open),
            wonCount: closed('closed_won').length,
            wonValue: sum(closed('closed_won')),
            lostCount: closed('closed_lost').length,
            lostValue: sum(closed('closed_lost')),
          };
        }),
      };
      return { status: 200, body: { overview } };
    }
    if (route === 'GET /dashboard/pipeline') {
      const stages = DEAL_STAGES.map((stage) => {
        const inStage = deals.filter((row) => row.stage === stage);
        const currencies = byCurrency(inStage, (currency, rows) => ({
          currency,
          count: rows.length,
          value: sum(rows),
          weightedValue: weighted(rows),
        }));
        return { stage, count: inStage.length, currencies };
      });
      const winRate =
        won + lost >= 5 && !query['stage'] ? Math.round((won / (won + lost)) * 1000) / 10 : null;
      const outcome = { won, lost, winRate, minimumClosed: 5 };
      return { status: 200, body: { pipeline: { stages, outcome } } };
    }
    const newest = <T extends { updatedAt: string }>(rows: T[]): T[] =>
      [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
    const due = [...planned].sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
    const completed = select(this.activities, ({ completedAt }) => completedAt).filter(
      ({ status }) => status === 'completed',
    );
    const recentActivity = {
      newCustomers: newest(customers),
      updatedDeals: newest(deals).map((row) => ({ ...this.describe(row), contact: null })),
      completedActivities: newest(completed).map(this.describeActivity),
      upcomingActivities: due
        .filter((row) => !this.isOverdue(row))
        .slice(0, 5)
        .map(this.describeActivity),
      overdueActivities: due.filter(this.isOverdue).slice(0, 5).map(this.describeActivity),
    };
    return { status: 200, body: { recentActivity } };
  }

  private answer(
    route: string,
    token: Token | undefined,
    body: Body,
    query: Record<string, string>,
  ): Result {
    switch (route) {
      case 'POST /auth/register': {
        if (this.accounts.some(({ email }) => email === body['email'])) {
          return refusal(409, 'EMAIL_ALREADY_EXISTS');
        }
        const account = this.addAccount(body['name'] ?? '');
        Object.assign(account, { email: body['email'], password: body['password'] });
        this.startSession(account);
        return this.signedIn(account, 201);
      }
      case 'POST /auth/login': {
        const account = this.accounts.find(({ email }) => email === body['email']);
        if (!account || account.password !== body['password']) {
          return refusal(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
        }
        this.startSession(account);
        return this.signedIn(account);
      }
      case 'POST /auth/refresh': {
        const account = this.accounts.find(({ id }) => id === this.cookie?.userId);
        return account && this.cookie && this.liveSessions.has(this.cookie.session)
          ? this.signedIn(account)
          : refusal(401, 'SESSION_EXPIRED');
      }
      case 'POST /auth/logout':
        if (this.cookie) this.liveSessions.delete(this.cookie.session);
        this.cookie = null;
        return { status: 204 };
    }

    if (!token || !this.liveSessions.has(token.session)) return refusal(401, 'INVALID_TOKEN');
    switch (route) {
      case 'GET /organizations': {
        const organizations = this.organizations.flatMap((organization) => {
          const { id, members, ...details } = organization;
          const role = members.get(token.userId);
          return role
            ? [{ organizationId: id, ...details, role, joinedAt: details.createdAt }]
            : [];
        });
        return { status: 200, body: { organizations } };
      }
      case 'POST /organizations': {
        if (this.organizations.some(({ slug }) => slug === body['slug'])) {
          return refusal(409, 'ORG_SLUG_ALREADY_EXISTS');
        }
        const account = this.accounts.find(({ id }) => id === token.userId) as Account;
        const organization = this.addOrganization(body['name'] ?? '', [[account, 'owner']]);
        organization.slug = body['slug'] ?? '';
        return { ...this.select(organization.id, token), status: 201 };
      }
      case 'POST /organizations/select':
        return this.select(body['organizationId'], token);
    }

    const organization = this.organizations.find(({ id }) => id === token.organizationId);
    if (!organization) return refusal(403, 'ORG_CONTEXT_REQUIRED');
    if (!organization.members.has(token.userId)) return refusal(403, 'ORG_ACCESS_DENIED');
    switch (route) {
      case 'GET /organizations/current':
        return { status: 200, body: this.access(organization, token) };
      case 'GET /organizations/current/members': {
        const members = [...organization.members].map(([userId, role]) => ({
          id: `member-${userId}`,
          organizationId: organization.id,
          userId,
          role,
          joinedAt: organization.createdAt,
        }));
        return { status: 200, body: { members } };
      }
    }
    if (/ \/dashboard\b/.test(route)) {
      return this.dashboard(route, organization, token.userId, query);
    }
    if (/ \/(activities|notes)\b/.test(route)) {
      return this.work(route, organization, token.userId, body, query);
    }
    if (/ \/deals\b/.test(route)) {
      return this.pipeline(route, organization, token.userId, body, query);
    }
    if (/ \/(customers|contacts)\b/.test(route)) {
      return this.crm(route, organization, token.userId, body, query);
    }
    return refusal(404, 'NOT_FOUND');
  }
}
