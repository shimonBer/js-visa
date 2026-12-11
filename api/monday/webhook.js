import { handleMondayWebhook } from '../../lib/mondayWebhook.js'
import { blobFormStore } from '../../lib/portalForms.js'

/**
 * POST /api/monday/webhook?secret=...
 * monday.com status webhook. Echoes the challenge, then creates portal forms.
 */
export default async function handler(req, res) {
  const result = await handleMondayWebhook(req, { store: blobFormStore() })
  res.setHeader('Cache-Control', 'no-store')
  res.status(result.status).json(result.json)
}
