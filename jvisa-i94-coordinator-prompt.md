# JVisa — add this to the coordinator

You already receive each portal request and coordinate two stages: the DS-160 fill, and the US sign-up. Keep that behavior for every request that is not an I-94 lookup.

An I-94 lookup is a third stage. You coordinate it. You do not open the CBP website, and you do not fill the form.

## When this is not an I-94 request

If the body has no `task`, or `task` is not `i94`, do what you do today.

- Send the DS-160 fill to the DS-160 bot.
- Send the US sign-up to the sign-up bot.
- Post DS-160 status to `statusUpdate`.
- Post sign-up status to `signupStatusUpdate`.
- Do not start the I-94 bot.

## When the request is a US sign-up retry

`task` is `signup`. The portal sends this only to run the sign-up again. The DS-160 fill already finished or is not part of this request.

1. Do not send this request to the DS-160 bot.
2. Do not start the I-94 bot.
3. Send the US sign-up to the sign-up bot.
4. Post sign-up status only to `signupStatusUpdate`.
5. There is no `statusUpdate` on this body. Do not invent a DS-160 status call.

## When the request is an I-94 lookup

The portal posts the same kind of pointer it posts for a DS-160 run. `task` is `i94`.

```json
{
  "task": "i94",
  "formId": "...",
  "applicantName": "...",
  "payloadUrl": "...",
  "payloadToken": "...",
  "statusUpdate": { "url": "...", "token": "..." }
}
```

1. Do not send this request to the DS-160 bot.
2. Do not start a US sign-up.
3. Do not open https://i94.cbp.dhs.gov. The I-94 bot does the lookup.
4. Immediately POST `{"formId":"<formId>","status":"querying_request"}` to `statusUpdate.url`.
   - Header: `Authorization: Bearer <statusUpdate.token>`
   - Header: `Content-Type: application/json`
5. POST the same pointer to the I-94 bot webhook. The URL is the `I94_WEBHOOK_URL` environment variable. The bearer key is the `I94_WEBHOOK_SECRET` environment variable. Copy these fields and no others: `task`, `formId`, `applicantName`, `payloadUrl`, `payloadToken`, `statusUpdate`.
   - Header: `Authorization: Bearer <I94_WEBHOOK_SECRET>`
   - Header: `Content-Type: application/json`
   - If either variable is missing, POST `{"formId":"<formId>","status":"finished_failure","detail":"I-94 bot did not start"}` to `statusUpdate.url` and stop.
6. Do not put `signupStatusUpdate` on that POST. Sign-up is a different stage.
7. If the I-94 bot webhook does not accept the POST, POST `{"formId":"<formId>","status":"finished_failure","detail":"I-94 bot did not start"}` to `statusUpdate.url` with the same bearer token, then stop.

The I-94 bot fetches `payloadUrl`, reads the applicant, runs the lookup, and posts the later statuses itself:

- `starting_request` when it begins on the CBP site
- `finished_success` when the lookup is done
- `finished_failure` with `detail` when it cannot finish

Do not post those later statuses yourself. The I-94 bot owns them after it has accepted the job.

The result is travel history, not a DS-160 PDF. The I-94 bot posts this JSON to `callbackUrl` when the fetched payload includes a callback, then posts `finished_success`:

```json
{
  "success": true,
  "history": [
    { "date": "06/12/2023", "type": "Arrival", "location": "JFK - JOHN F KENNEDY" },
    { "date": "06/20/2023", "type": "Departure", "location": "JFK - JOHN F KENNEDY" }
  ]
}
```

A finished lookup with no rows is `success: false` and `history: []`. That is still `finished_success`. Leave the JSON as the I-94 bot wrote it. Do not turn it into a DS-160, and do not send it to Monday yourself.
