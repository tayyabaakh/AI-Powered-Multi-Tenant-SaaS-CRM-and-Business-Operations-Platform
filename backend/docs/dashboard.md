# Dashboard

Three read-only routes for every role. All need an organization token and accept the same optional filters.

| Route                                   | Answer                                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/dashboard/overview`        | Number of customers, contacts, deals (total, open, won, lost), overdue and upcoming activities; money per currency |
| `GET /api/v1/dashboard/pipeline`        | Deals per stage with value and weighted value per currency; won, lost and win rate                                 |
| `GET /api/v1/dashboard/recent-activity` | At most five each: new customers, last changed deals, completed, upcoming and overdue activities                   |

| Filter           | Meaning                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `from`, `before` | A period, as moments such as `2027-03-01T00:00:00Z`. The first is included, the second is not |
| `assignedTo`     | A user ID, `me` or `unassigned`. Contacts follow the assignee of their customer               |
| `stage`          | One stage. It limits deals only                                                               |

The period applies to the time at which customers, contacts and deals were added, to the due time of overdue and upcoming activities, and to the completion time of completed ones. The frontend turns days into moments, so that a month begins at midnight where the user is.

## How the figures are made

- The dashboard uses the same database functions as the lists of customers, deals and activities, so the figures and the records agree.
- Amounts are exact text and are never added across currencies. `weightedValue` (value × probability) is the expected revenue of open deals. PostgreSQL adds up exactly and rounds once, at the end.
- `winRate` is the share of won deals among the closed ones, in percent. It is `null` with fewer than five closed deals (`minimumClosed`), which would say little, and with a stage filter, which would always make it 0 or 100.
- There are no trends and no conversion rates between stages. Both would need a longer history than the data offers so far.
- Each route runs its queries in one tenant transaction. Each query may still see changes that others make in between.

## In the frontend

The dashboard is the first page of an organization, at `/o/<address>/dashboard`. Filters are part of the address, so they survive a reload and can be shared. A figure links to a list only if that list can show exactly the same records: customers and deals have no filter by the day of adding, so these links disappear when a period is selected.
