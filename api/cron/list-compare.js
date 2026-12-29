import { authorizeOpsRequest } from '../../lib/opsAuth.js'
import { compareListSources } from '../../lib/listProjection.js'
import { safeShadowMessage } from '../../lib/shadowDb.js'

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
  try {
    const report = await compareListSources()
    console.log('[jvisa-read-compare]', JSON.stringify({
      kind: 'endpoint',
      match: report.match,
      s3Ms: report.s3Ms,
      dbMs: report.dbMs,
      storeForms: report.storeForms,
      dbForms: report.dbForms,
      listDiffs: report.listDiffs.length,
      pipelineDiffFields: report.pipelineDiffFields,
    }))
    res.status(200).json(report)
  } catch (err) {
    console.warn('[jvisa-read-compare] endpoint failed', safeShadowMessage(err))
    res.status(500).json({ ok: false, error: 'List compare failed' })
  }
}
