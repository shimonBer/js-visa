import { authorizeOpsRequest } from '../../lib/opsAuth.js'
import { readLatestReconciliationReport, reconcileError, runAndStoreReconciliation } from '../../lib/reconcile.js'

export const config = {
  maxDuration: 60,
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

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const readOnly = url.searchParams.get('read') === '1'
  try {
    if (readOnly) {
      const latest = await readLatestReconciliationReport()
      res.status(200).json({ ok: true, latest })
      return
    }
    const report = await runAndStoreReconciliation()
    res.status(200).json({ ok: true, report })
  } catch (err) {
    console.warn('[jvisa-reconcile] failed', reconcileError(err))
    res.status(500).json({ ok: false, error: 'Reconciliation failed' })
  }
}
