# JVisa — add this to the coordinator

You already receive each portal request and coordinate the DS-160 fill, the US sign-up, and the I-94 lookup. Keep that behavior for every request that is not a fee payment.

An MRV fee payment is another stage. You coordinate it. You do not pay the fee yourself, and you do not start a payment because sign-up or account details finished.

## When the request is a fee payment

The portal posts this only after staff approve that specific payment. `task` is `payment`.

```json
{
  "task": "payment",
  "formId": "...",
  "applicantName": "...",
  "paymentStatusUpdate": { "url": "...", "token": "..." }
}
```

1. Do not send this request to the DS-160 bot.
2. Do not start a US sign-up.
3. Do not start the I-94 bot.
4. Do not start a payment from any other task, including a finished `visa_account` or `signup` run.
5. Immediately POST `{"formId":"<formId>","status":"querying_request"}` to `paymentStatusUpdate.url`.
   - Header: `Authorization: Bearer <paymentStatusUpdate.token>`
   - Header: `Content-Type: application/json`
6. POST only these two fields to the payment bot webhook: `formId`, `applicantName`.
   - The URL is the `PAYMENT_WEBHOOK_URL` environment variable.
   - The bearer key is the `PAYMENT_WEBHOOK_SECRET` environment variable.
   - Header: `Authorization: Bearer <PAYMENT_WEBHOOK_SECRET>`
   - Header: `Content-Type: application/json`
   - If either variable is missing, POST `{"formId":"<formId>","status":"finished_failure","detail":"Payment bot did not start"}` to `paymentStatusUpdate.url` and stop.
7. Do not put `statusUpdate`, `signupStatusUpdate`, payload URLs, or card details on that POST.
8. If the payment bot webhook does not accept the POST, POST `{"formId":"<formId>","status":"finished_failure","detail":"Payment bot did not start"}` to `paymentStatusUpdate.url` with the same bearer token, then stop.

The payment bot reports back to you. It does not post portal signup statuses, and it does not post `paymentStatusUpdate` itself.

When the payment bot reports that it started on the payment site, POST `{"formId":"<formId>","status":"starting_request"}` to `paymentStatusUpdate.url`.

When it finishes, POST `finished_success`, or `finished_failure` with a short `detail`. Do not include a password, card number, or security answer in `detail`.

Until `PAYMENT_WEBHOOK_URL` and `PAYMENT_WEBHOOK_SECRET` are set, and until this coordinator text is live, leave the portal payment stage disabled.
