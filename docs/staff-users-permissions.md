# JVISA staff users and permissions

This document is the setup, migration, and rollback guide for personal staff login.
Do not run bootstrap, create real users, send real mail, or write live Edge Config from an automated agent.

## What is stored where

| Place | Data |
| --- | --- |
| Private Blob `auth/staff.json` | Users, Argon2id hashes, sessions, hashed activation/reset tokens, audit, migration flag, bootstrap marker |
| Private Blob `auth/users.json` | Legacy shared login record. Kept so the old shared account can still sign in during migration |
| Edge Config `jvisaPermissions` | Schema version, revision, and boolean permissions for `ADMIN` and `AGENT` only |
| Edge Config `flowStages` | Unchanged stage pipeline |
| Form status index | Creator, performing agent id, assignment source, translation senders |

Personal passwords are never stored in plaintext. The shared account keeps its existing PBKDF2 hash and acts as `AGENT` only.

## Isolated local test

```bash
npm test
```

The acceptance tests use an in-memory staff store, a fake Edge Config reader, and a fake mailer. They do not touch live Blob, Monday, mail, or Edge Config.

## Owner setup on Vercel

Set these in **Production, Preview, and Development**, then redeploy. This repository change does not deploy itself.

1. `MONDAY_PEOPLE_COLUMN_ID=multiple_person_mm5xxrvr`  
   There is no fallback in code. If the variable is missing, Monday import still creates forms and leaves the performing agent unassigned.
2. Edge Config key `jvisaPermissions` with the initial JSON from the product spec (`schemaVersion: 1`, `revision: 1`).  
   Keep `flowStages` and every other key. The portal only reads this key. If the key is missing or invalid, staff actions return 503: `לא ניתן לבדוק הרשאות כרגע. נסו שוב בעוד רגע`.
3. Optional mail: `RESEND_API_KEY` and `STAFF_MAIL_FROM`. If mail is unset, an admin can issue a one-time link for private delivery. The public login form never shows that link.
4. Email-code login stays off until Edge Config key `emailCodeLogin` is `true`. Production also needs `RESEND_API_KEY`. Optional `EMAIL_FROM` defaults to `JVisa <login@jvisa.app>`. Password login stays available.
5. `JVISA_OWNER_EMAIL` only when the owner is ready to run bootstrap.

Monday token scopes needed for People matching: `boards:read` and `users:read`, in addition to the existing write scopes.

## Admin bootstrap

The command is one-time and server-side:

```bash
JVISA_OWNER_EMAIL=owner@example.com BLOB_READ_WRITE_TOKEN=... JWT_SECRET=... npm run bootstrap-admin
```

- It creates at most one `ADMIN` in `pending` state.
- It does not set a password.
- A re-run does not create a second admin and does not change a password.
- If the email already belongs to an agent, it stops with `email_taken`.
- A pending account with no password can set its first password on the login screen: enter the registered email, then choose and confirm a password. This path does not send mail.
- Forgot-password for an account that already has a password still uses a one-time link.
- Activation uses the same personal link as an agent when an admin issues one.
- Do not create `admin2027` or the three named staff accounts until the owner chooses the password and asks for that later step.

Recovery of the existing admin: issue a reset link from the users screen, or re-run bootstrap only to confirm the existing admin id. Do not insert a second `ADMIN` row.

## Migration

1. Deploy the code only after `jvisaPermissions` exists in the target environment.
2. The shared account `admin2026` continues to sign in on the existing password and works as an agent.
3. Personal email login works beside it.
4. The admin adds agents, watches activation, and does not use the shared account for user management.
5. End migration only after the owner confirms. The users screen shows pending accounts and the shutdown warning. Shutdown disables shared login and revokes its sessions. The shared record and history stay.

There is no automatic shutdown by date, deploy, or first personal login.

## Changing a permission

Edit `jvisaPermissions` in Vercel Edge Config. Raise `revision` by 1. Example: set `AGENT.submitDS160` to `false` to block submit while fill stays available. The portal picks up the new value without a new login. Keep a copy of the previous JSON for restore. After restore, raise `revision` again.

To block one worker immediately, disable that user and revoke sessions. Do not rely on Edge Config propagation alone.

## Rollback

1. Restore the previous `jvisaPermissions` value and raise `revision`.
2. If the portal is locked because the key is missing, put the saved JSON back. Do not add a code default.
3. Shared login remains available until an admin ends migration. Re-enable it only by restoring `auth/staff.json` from backup if shutdown already ran.
4. Rolling back the deployment restores the previous shared-login code. Personal users in `auth/staff.json` stay unused until the new code is deployed again.

## Receiving services

Outgoing work requests now include `agent_email` (`string` or `null`). The portal ignores any browser-supplied value. Receiving bots and the JVisa coordinator are outside this repository and still need their input schema updated before they depend on the field. Old requests without the field should keep working.
