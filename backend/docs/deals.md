# Deals and the sales pipeline

All routes need an organization token. The organization, user and role come from that token and the database, never from the request: a body or query that names an organization, a creator, or any unknown field is refused.

| Route                           | Purpose                                                                   |
| ------------------------------- | ------------------------------------------------------------------------- |
| `GET /api/v1/deals`             | List, with the parameters below                                           |
| `GET /api/v1/deals/summary`     | Totals per currency, with the same filters                                |
| `POST /api/v1/deals`            | Create. `title`, `customerId` and `value` are required                    |
| `GET /api/v1/deals/:id`         | Read one deal, with its latest 100 stage changes                          |
| `PATCH /api/v1/deals/:id`       | Change. What is left out stays the same; `null` removes an optional value |
| `PATCH /api/v1/deals/:id/stage` | Move to another `stage`, with an optional `actualCloseDate` when closing  |
| `DELETE /api/v1/deals/:id`      | Delete, with its stage history, activities and notes. The customer stays  |

## Stages

`src/common/deal-pipeline.ts` is the only definition of the stages, their labels and probabilities, and the currencies. The database type, the API and the frontend (which imports the same file) all use it.

| Stage         | Usual probability |
| ------------- | ----------------- |
| `lead`        | 10 %              |
| `qualified`   | 25 %              |
| `proposal`    | 50 %              |
| `negotiation` | 75 %              |
| `closed_won`  | 100 %, fixed      |
| `closed_lost` | 0 %, fixed        |

- Entering a stage sets its usual probability, unless the change names another one.
- Closing sets the actual close date to today (UTC) unless one is given. It cannot be in the future. Open deals have none. A database constraint enforces all of this too.
- Closed deals are final. Managers, admins and owners can reopen a lost deal; only admins and owners can change the stage of a won one (`403 DEAL_REOPEN_FORBIDDEN`). Otherwise managers could reopen a won deal in order to delete it.
- Every move is recorded in `deal_stage_changes`: from, to, who and when. The API can add entries and read them, but has no right to change or delete them.

## Money

- A `value` is text such as `"1250.50"`, in requests and answers. JSON numbers are refused, because they would already have been rounded. The database stores `numeric(14,2)`.
- Amounts of different currencies are never added or compared. The summary has one entry per currency, `minValue` and `maxValue` need a `currency`, and sorting by value lists one currency after the other.
- In the summary, `openValue`, `openCount` and `weightedValue` (value × probability) leave out closed deals. PostgreSQL adds up exactly and rounds once, at the end.

## Listing deals

| Parameter                              | Values                                                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `search`                               | Text in the title or the customer's name, at most 100 characters                                              |
| `stage`                                | One of the stages above                                                                                       |
| `assignedTo`                           | A user ID, `me` or `unassigned`                                                                               |
| `customerId`                           | A customer ID                                                                                                 |
| `expectedCloseFrom`, `expectedCloseTo` | Dates like `2027-03-31`, both included                                                                        |
| `currency`, `minValue`, `maxValue`     | Amounts, both included. They need a `currency`                                                                |
| `sort`                                 | `createdAt` (default), `updatedAt`, `title`, `customer`, `value`, `stage`, `probability`, `expectedCloseDate` |
| `order`                                | `desc` (default), `asc`                                                                                       |
| `page`, `pageSize`                     | From 1; 1 to 100, default 25                                                                                  |

Each deal comes with `customer` (ID and name), `contact` (ID and name) and `assignee` (user ID and role). Names and email addresses of colleagues are not included: members have no access to each other's personal data.

## Who may do what

| Role         | Deals                                                                   |
| ------------ | ----------------------------------------------------------------------- |
| Viewer       | Read                                                                    |
| Member       | Read all, create for themselves, change and move those assigned to them |
| Manager      | Everything, except deleting a won deal or changing its stage            |
| Admin, owner | Everything                                                              |

- What a member creates is assigned to that member. Members cannot assign to someone else, take over a deal, or give one away.
- Customer, contact and assignee must belong to the organization, and the contact to the selected customer. The API checks it, and so do foreign keys. The answer does not reveal whether a record exists elsewhere.
- Changing the customer removes the contact, unless the change names a new one. The [activities and notes](./activities-and-notes.md) of the deal move to the new customer too. Deleting a contact keeps its deals, without the contact.
- Deals of another organization are answered with 404, like ones that do not exist.
