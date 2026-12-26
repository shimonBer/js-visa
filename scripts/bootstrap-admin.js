#!/usr/bin/env node
/**
 * One-time server-side admin bootstrap.
 *
 *   JVISA_OWNER_EMAIL=owner@example.com node scripts/bootstrap-admin.js
 *
 * Creates at most one ADMIN in pending state. Does not set a password.
 * The owner activates the account with the same personal link used for agents.
 * Do not run this against production from an automated agent.
 */
import { bootstrapAdmin } from '../lib/staffUsers.js'

const email = process.env.JVISA_OWNER_EMAIL || process.argv[2] || ''

const result = await bootstrapAdmin({ email })
if (!result.ok) {
  console.error(JSON.stringify({ ok: false, error: result.error }))
  process.exit(1)
}
console.log(JSON.stringify({
  ok: true,
  created: result.created,
  userId: result.userId,
  status: result.status,
  next: 'Send an activation link from the users screen or ask the owner to use first-login.',
}))
