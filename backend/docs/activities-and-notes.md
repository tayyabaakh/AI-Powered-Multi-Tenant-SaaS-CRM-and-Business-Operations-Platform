# Activities and notes

All routes need an organization token. The organization, user and role come from that token and the database, never from the request: a body or query that names an organization, an author, a completion date, or any unknown field is refused with `400 VALIDATION_ERROR`.

| Route                                    | Purpose                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `GET /api/v1/activities`                 | List, with the parameters below                                          |
| `POST /api/v1/activities`                | Create. `title`, `type` and `customerId` are required                    |
| `GET`, `PATCH`, `DELETE /activities/:id` | Read, change, delete one activity                                        |
| `GET /api/v1/notes`                      | List, newest first: `search`, `customerId`, `dealId`, `page`, `pageSize` |
| `POST /api/v1/notes`                     | Create. `customerId` and `content` are required                          |
| `GET`, `PATCH`, `DELETE /notes/:id`      | Read, change, delete one note                                            |

In a `PATCH`, what is left out stays the same, and `null` removes an optional value. Records of another organization are answered with 404 (`ACTIVITY_NOT_FOUND`, `NOTE_NOT_FOUND`), like ones that do not exist.

## Activities

`src/common/activity-options.ts` is the only definition of the types, statuses and priorities. The database types, the API and the frontend all use it.

| Field                 | Values                                                              |
| --------------------- | ------------------------------------------------------------------- |
| `type`                | `task`, `call`, `meeting`, `follow_up`, `email`                     |
| `status`              | `pending` (default), `completed`, `cancelled`                       |
| `priority`            | `low`, `medium` (default), `high`                                   |
| `dueAt`               | A moment with its offset, such as `2027-03-31T14:00:00Z`, or `null` |
| `assignedTo`          | A member of the organization, or `null`                             |
| `contactId`, `dealId` | Optional. Both must belong to the customer of the activity          |

- `completedAt` is set by the server when an activity is completed. It is kept when an activity is completed again, and removed when it is reopened or cancelled. A database constraint enforces that exactly the completed ones have it.
- **Overdue** means pending with a due time in the past, **upcoming** means pending with one that is still to come. An activity without a due time is neither. Each activity carries `isOverdue`; lists and the dashboard use the same condition, at the time of the database.
- Database columns keep their first names: `title` is stored in `subject`, `dueAt` in `due_date`.

| Parameter                    | Values                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------- |
| `search`                     | Text in the title or the customer's name, at most 100 characters                |
| `type`, `status`, `priority` | One of the values above                                                         |
| `assignedTo`                 | A user ID, `me` or `unassigned`                                                 |
| `customerId`, `dealId`       | An ID                                                                           |
| `due`                        | `overdue` or `upcoming`                                                         |
| `dueFrom`, `dueBefore`       | Moments. The first is included, the second is not                               |
| `sort`                       | `dueAt` (default), `completedAt`, `priority`, `title`, `createdAt`, `updatedAt` |
| `order`                      | `asc` (default), `desc`. Activities without the value come last in both         |
| `page`, `pageSize`           | From 1; 1 to 100, default 25                                                    |

## Notes

`content` is plain text of at most 10,000 characters, `title` is optional. The author is the signed-in user and cannot be chosen or changed. The notes of a customer include those about its deals.

## Who may do what

| Role                  | Activities                                                                | Notes                                        |
| --------------------- | ------------------------------------------------------------------------- | -------------------------------------------- |
| Viewer                | Read                                                                      | Read                                         |
| Member                | Read all, create for themselves, change and delete those assigned to them | Read all, write, change and delete their own |
| Manager, admin, owner | Everything, including assigning to others                                 | Everything                                   |

- What a member creates is assigned to that member. Members cannot assign to someone else, take over an activity, or give one away (`403 ASSIGNMENT_FORBIDDEN` or `FORBIDDEN`).
- Names and email addresses of colleagues are not included, only `assignee` or `author` with the user ID and role.

## When related records change

| Change                                    | Effect                                                                            |
| ----------------------------------------- | --------------------------------------------------------------------------------- |
| An activity or note gets another customer | It loses its contact and deal, unless the change names new ones                   |
| A deal moves to another customer          | Its activities and notes move along. The contacts of those activities are removed |
| A contact is deleted                      | Its activities stay, without the contact                                          |
| A customer or deal is deleted             | Its activities and notes are deleted too                                          |

The API checks every association, and so do foreign keys that include the organization and the customer.

## Known limitations

- Searching has no special index. It reads the activities or notes of one organization.
- If two people change the same record at the same time, the last change wins.
- Someone who wrote notes or has activities cannot be removed from the organization. Removing members is not available yet; when it is, it must reassign them first.
- Notes are found on the page of their customer or deal. There is no page with all notes.
