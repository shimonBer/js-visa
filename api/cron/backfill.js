import { authorizeOpsRequest } from '../../lib/opsAuth.js'
import { backfillShadowFromStore } from '../../lib/backfill.js'
import { safeShadowMessage } from '../../lib/shadowDb.js'

export const config = {
  maxDuration: 300,
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    res.status(405).json({ error: 'Method not allowed' })
    return
  }
  const auth = await authorizeOpsRequest(req)
  if (!auth.ok) {
    res.status(auth.status || 401).json({ error: auth.error || 'Authentication required' })
    return
  }
  try {
    const result = await backfillShadowFromStore()
    res.status(200).json(result)
  } catch (err) {
    console.warn('[jvisa-backfill] failed', safeShadowMessage(err))
    res.status(500).json({ ok: false, error: 'Backfill failed' })
  }
}
