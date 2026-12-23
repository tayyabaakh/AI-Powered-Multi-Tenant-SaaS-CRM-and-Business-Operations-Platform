# Authentication and sessions

## Tokens

| Token                    | Lifetime (default)                              | Where it lives    | Used for                                                           |
| ------------------------ | ----------------------------------------------- | ----------------- | ------------------------------------------------------------------ |
| Access token (JWT)       | 15 minutes                                      | Frontend memory   | Identity: profile, listing, creating and selecting an organization |
| Organization token (JWT) | 10 minutes                                      | Frontend memory   | Requests inside one organization                                   |
| Refresh token            | 7 days unused, at most 30 days after signing in | `HttpOnly` cookie | Only `POST /auth/refresh` and `POST /auth/logout`                  |

Organization tokens cannot select or create an organization. Every renewal therefore goes back to the refresh session, which can be revoked and always ends.

Both JWTs name their session in the `sid` claim. Every request reads the account status, the session, and for organization requests also the membership and role, from the database in one query. Tokens therefore stop working at the next request after any of the following, however long they would still be valid:

- signing out, or signing in again in the same browser
- detected reuse of a refresh token
- the end of the session
- any change of the account status, for example a suspension

## Endpoints

| Endpoint                                  | Result                                                                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/auth/register` and `/login` | Return `user`, `accessToken`, `expiresIn`, and set the refresh cookie                                                                   |
| `POST /api/v1/auth/refresh`               | Returns the same body and a new cookie. `401 SESSION_EXPIRED` for every ended or invalid session, `409 REFRESH_IN_PROGRESS` (see below) |
| `POST /api/v1/auth/logout`                | `204`. Revokes the session and clears the cookie. Safe to repeat.                                                                       |

`refresh` and `logout` need an `Origin` from `CORS_ORIGIN` and the header `X-CSRF-Protection: 1`. `register` and `login` refuse any other `Origin`.

If a request carries several cookies with the name of the refresh cookie, all four endpoints answer `400 AMBIGUOUS_SESSION_COOKIE` and change nothing, because one of them may have been planted. In production browsers do not allow this to happen; the user can resolve it by clearing the cookies of the site.

## Rotation and reuse

Each refresh uses up the presented token and issues its successor in the same session family, in one transaction. Presenting a used token again means that two parties hold it, so the whole family is revoked. The user's other devices stay signed in.

For 10 seconds after a refresh, the used token gets `409` instead: two tabs, or a retry, can send it twice. The `409` issues nothing, so a stolen token gains nothing from that window.

Requests for one user are processed one after another, using a lock on the user's row. A partial unique index independently guarantees at most one usable token per family.

## Suspending a user

Change `users.status` in the database. A trigger (migration `0005`) revokes all of the user's sessions in the same transaction. Making the account active again does not bring them back: the user has to sign in.

## Requirements for hosting

The settings for Vercel and Render are in [Deployment](../../docs/deployment.md).

- The frontend and the API must share a site, for example `app.example.com` and `api.example.com`. On unrelated domains the browser will not send the `SameSite=Strict` cookie.
- `NODE_ENV=production` must be set by the host, not in `.env`. It turns on the `__Host-nexacrm_refresh` cookie, which browsers accept only over HTTPS and only from the API's own host, so other subdomains can neither read nor plant it. A proxy must not add a `Domain` or change the path.
- `CORS_ORIGIN` must list exact `https` origins. In production the API does not start when it is missing, invalid, or contains localhost.
- For local development, open the frontend as `http://localhost:5173`, not `127.0.0.1`.

## Frontend

All requests go through `auth` from `frontend/src/lib/auth.ts`. `AuthProvider` calls `auth.restore()` once after a page load, and shows the app only when the answer is known.

A request belongs to the user who was signed in when it was made. If another tab signs in as someone else before it is sent, it fails with `SESSION_CHANGED` and is not repeated for the new user. The app shows the new account, discards everything loaded for the previous user, and lets the user decide whether to try again.

The open organization is part of the address (`/o/<slug>/…`), so each tab has its own and a reload keeps it. The address only says what to look for: the app finds the slug among the user's own organizations and shows nothing until `POST /organizations/select` has confirmed the membership. Pass the `organizationId` of the page with every organization request. If another organization is active by then, the request is not sent and fails with `ORGANIZATION_CHANGED`.

Route guards and hidden buttons are for convenience. Only the API decides what is allowed.

Never copy tokens to `localStorage`, `sessionStorage`, URLs or logs.

## Data retention

Expired sessions are deleted when their user next signs in. Rows of users who never return remain, but hold only an unusable hash and timestamps. Rows whose `family_expires_at` has passed can be deleted at any time, but not by `nexacrm_migrator`: forced RLS hides them from it, so its `DELETE` finds nothing.
