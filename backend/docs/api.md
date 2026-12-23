# API

All routes start with `/api/v1`, take and return JSON, and are for one person: answers are never cached. Dates are ISO 8601 and amounts are text, because JSON numbers would round them.

## Tokens

| Needs                  | How                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| Nothing                | `register`, `login`                                                                                       |
| Refresh cookie         | `refresh`, `logout`. Also `X-CSRF-Protection: 1` and an allowed `Origin`                                  |
| Access token           | `Authorization: Bearer <accessToken>` from signing in                                                     |
| **Organization token** | `Authorization: Bearer <orgAccessToken>` from `organizations/select`. Every request below the first table |

[Authentication](./authentication.md) explains lifetimes and renewal.

## Accounts and organizations

| Route                                | Token        | Purpose                                                                 |
| ------------------------------------ | ------------ | ----------------------------------------------------------------------- |
| `POST /auth/register`                | None         | `name`, `email`, `password`. Creates an account and signs in            |
| `POST /auth/login`                   | None         | `email`, `password`                                                     |
| `POST /auth/refresh`                 | Cookie       | New access token and cookie                                             |
| `POST /auth/logout`                  | Cookie       | Ends the session                                                        |
| `GET /users/me`                      | Any          | The signed-in user                                                      |
| `PATCH /users/me`                    | Any          | `name`, or `email` together with `currentPassword`                      |
| `GET /organizations`                 | Any          | Own organizations with the role in each                                 |
| `POST /organizations`                | Access token | `name`, `slug`. The creator becomes the owner                           |
| `POST /organizations/select`         | Access token | `organizationId`. Returns the organization token                        |
| `GET /organizations/current`         | Organization | The open organization                                                   |
| `PATCH /organizations/current`       | Organization | `name`, `slug`; `status` for owners only. Needs the role admin or owner |
| `GET /organizations/current/members` | Organization | Members with their roles                                                |

## CRM

| Routes                                                                             | Description                                       |
| ---------------------------------------------------------------------------------- | ------------------------------------------------- |
| `/customers`, `/customers/:id`, `/customers/:customerId/contacts`, `/contacts/:id` | [Customers](./customers.md)                       |
| `/deals`, `/deals/summary`, `/deals/:id`, `/deals/:id/stage`                       | [Deals](./deals.md)                               |
| `/activities`, `/activities/:id`, `/notes`, `/notes/:id`                           | [Activities and notes](./activities-and-notes.md) |
| `/dashboard/overview`, `/dashboard/pipeline`, `/dashboard/recent-activity`         | [Dashboard](./dashboard.md)                       |

`GET` lists and reads, `POST` creates (`201`), `PATCH` changes only the fields it names, `DELETE` deletes (`204`). Lists take `page` and `pageSize` (at most 100) and return `pagination`.

## Errors

```json
{ "error": { "code": "CUSTOMER_NOT_FOUND", "message": "Customer not found.", "requestId": "…" } }
```

Programs should use `code`; the message is for people. `VALIDATION_ERROR` also has `details.fieldErrors`.

| Status   | Codes                                                                                                                                                                                                                                                      |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400      | `VALIDATION_ERROR`, `INVALID_JSON`, `BAD_REQUEST`, `AMBIGUOUS_SESSION_COOKIE`                                                                                                                                                                              |
| 401      | `UNAUTHORIZED`, `INVALID_TOKEN`, `INVALID_CREDENTIALS`, `SESSION_EXPIRED`                                                                                                                                                                                  |
| 403      | `FORBIDDEN`, `ASSIGNMENT_FORBIDDEN`, `DEAL_REOPEN_FORBIDDEN`, `WON_DEAL_PROTECTED`, `INVALID_CURRENT_PASSWORD`, `IDENTITY_TOKEN_REQUIRED`, `UNTRUSTED_ORIGIN`, `CSRF_HEADER_REQUIRED`, `ORG_CONTEXT_REQUIRED`, `ORG_CONTEXT_MISMATCH`, `ORG_ACCESS_DENIED` |
| 404      | `NOT_FOUND` (no such route), and `…_NOT_FOUND` for a customer, contact, deal, activity, note, organization or user. Also for records of other organizations                                                                                                |
| 409      | `EMAIL_ALREADY_EXISTS`, `ORG_SLUG_ALREADY_EXISTS`, `CUSTOMER_HAS_DEALS`, `REFRESH_IN_PROGRESS` (try again in a moment)                                                                                                                                     |
| 413, 415 | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`                                                                                                                                                                                                              |
| 429      | `RATE_LIMIT_EXCEEDED` (signing in and sessions), `API_RATE_LIMIT_EXCEEDED` (all requests)                                                                                                                                                                  |
| 500      | `INTERNAL_SERVER_ERROR`. The cause is only in the log                                                                                                                                                                                                      |

## Health

| Route               | Answer                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET /health`       | `200 {"status":"ok","service":"nexacrm-backend"}` while the process runs. For the host                        |
| `GET /health/ready` | `200 {"status":"ready"}`, or `503 {"status":"unavailable"}` if the database cannot be reached. For monitoring |

Both are outside `/api/v1`, are not limited, and do not appear in the log.
