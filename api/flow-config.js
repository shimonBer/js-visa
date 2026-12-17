import { getFlowConfig } from '../lib/flowConfig.js'

/**
 * GET /api/flow-config
 * Public stage order and flags. No secrets.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    res.statusCode = 405
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Method not allowed' }))
    return
  }
  const { stages, source } = await getFlowConfig()
  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60')
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  res.end(JSON.stringify({ stages, source }))
}
