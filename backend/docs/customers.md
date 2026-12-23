# Customers and contacts

All routes need an organization token. The organization, user and role come from that token and the database, never from the request: a body or query that names an organization is refused.

| Route                                         | Purpose                                                                      |
| --------------------------------------------- | ---------------------------------------------------------------------------- |
| `GET /api/v1/customers`                       | List, with the parameters below                                              |
| `POST /api/v1/customers`                      | Create. Only `name` is required; the status starts as `lead`                 |
| `GET`, `PATCH /api/v1/customers/:id`          | Read, change. `PATCH` leaves out what stays the same; `null` removes a value |
| `DELETE /api/v1/customers/:id`                | Delete, with its contacts, activities and notes                              |
| `GET /api/v1/customers/:customerId/contacts`  | List, with `page` and `pageSize`                                             |
| `POST /api/v1/customers/:customerId/contacts` | Create. `firstName` and `lastName` are required                              |
| `PATCH`, `DELETE /api/v1/contacts/:id`        | Change, delete. A contact cannot move to another customer                    |

## Listing customers

| Parameter    | Values                                                            |
| ------------ | ----------------------------------------------------------------- |
| `search`     | Text in the name, company, email or phone, at most 100 characters |
| `status`     | `lead`, `prospect`, `active`, `inactive`, `churned`               |
| `assignedTo` | A user ID, `me` or `unassigned`                                   |
| `sort`       | `createdAt` (default), `updatedAt`, `name`, `company`, `status`   |
| `order`      | `desc` (default), `asc`                                           |
| `page`       | From 1                                                            |
| `pageSize`   | 1 to 100, default 25                                              |

Anything else is answered with `400 VALIDATION_ERROR`. The answer contains `pagination: { page, pageSize, total, totalPages }`. Query strings are not logged, because they can contain personal data.

## Who may do what

| Role         | Customers                                                      | Contacts                                |
| ------------ | -------------------------------------------------------------- | --------------------------------------- |
| Viewer       | Read                                                           | Read                                    |
| Member       | Read, create, change those assigned to them                    | Read, add and change on those customers |
| Manager      | Everything, but may not delete a customer that has deals       | Everything                              |
| Admin, owner | Everything. The database also refuses to delete one with deals | Everything                              |

- A customer that a member creates is assigned to that member. Members cannot assign to someone else, take over a customer, or give one away (`403 ASSIGNMENT_FORBIDDEN` or `FORBIDDEN`).
- An assignee must be a member of the organization. The API checks it, and so does the foreign key `customers_org_assignee_fk`. The answer does not reveal whether the person exists elsewhere.
- Records of another organization are answered with 404, like ones that do not exist.
- Deleting a customer with deals is answered with `409 CUSTOMER_HAS_DEALS`.
- The foreign key also means that a membership cannot be deleted while customers, deals or [activities](./activities-and-notes.md) are assigned to that person, or while there are notes by them. Removing members is not available yet; when it is, it must reassign them first.
