import { authorizeOpsRequest } from '../../lib/opsAuth.js'
import { backfillAuthFromBlob } from '../../lib/authDb.js'
import { safeShadowMessage } from '../../lib/shadowDb.js'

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
    res.status(200).json(await backfillAuthFromBlob())
  } catch (err) {
    console.warn('[jvisa-auth] backfill failed', safeShadowMessage(err))
    res.status(500).json({ ok: false, error: 'Auth backfill failed' })
  }
}
