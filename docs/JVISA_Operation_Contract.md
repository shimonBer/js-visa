# JVisa operation contract

This contract is additive. Existing webhook fields stay as they are. A status POST that does not include `operationId` is applied exactly as before, whether `rejectStaleStatus` is on or off.

## Dispatch

When the portal starts DS-160, I-94, visa account, payment, or translation, it creates a UUID `operationId` and an integer `attempt` (1 for the first recorded run of that form and kind).

Those two fields are added to:

- the existing JVisa webhook body
- the translation webhook body
- the queue shadow message

The live webhook is still sent even if recording the operation in Postgres fails.

## Status echo

The coordinator posts status to the same endpoints as today:

| Kind | Status URL |
| --- | --- |
| `ds160` | `POST /api/upload?grok=status` |
| `i94` | `POST /api/upload?grok=i94-status` |
| `visa_account` | `POST /api/upload?grok=visa-account-status` and `POST /api/upload?grok=signup-status` |
| `payment` | `POST /api/upload?grok=payment-status` |

Body, unchanged except for the optional echo:

```json
{ "formId": "…", "status": "querying_request", "operationId": "uuid", "detail": "optional" }
```

`operationId` is optional. When it is present, the portal records an `operation_events` row for that status.

## Stale status

A status is stale when any of these is true:

- `operationId` is not a known operation
- the operation belongs to a different `formId` or kind
- the operation is not the latest operation for that `formId` and kind
- the status moves backward: for example `querying_request` after `starting_request`, or any in-progress status after `finished_success`

`finished_failure` is not treated as out of order by itself. The existing status rules still decide whether the form status changes.

Edge Config key `rejectStaleStatus` (missing = false):

- Off: the portal logs `[jvisa-contract] would-reject` and still applies the status exactly as today.
- On: a stale status returns HTTP 409 `{ "ok": false, "error": "stale_status", "reason": "…" }` and the form status is not changed.

A database error during the stale check does not reject the status. The status is applied as today.

## Read one operation

`GET /api/upload?grok=operation-status&operationId=<uuid>`

Allowed callers:

- a signed-in staff session with `casesRead`
- `Authorization: Bearer` of that operation's existing status token for the same form and kind

The response contains the operation id, kind, form id, status, attempt, and recorded events. It does not include tokens or document data.

## Transitions

Coordinator statuses, in order:

1. `querying_request`
2. `starting_request`
3. `finished_success` or `finished_failure`

A later dispatch for the same form and kind creates a new `operationId` and increments `attempt`. Status for the previous operation is then stale.
