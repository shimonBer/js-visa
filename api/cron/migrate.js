import { authorizeOpsRequest } from '../../lib/opsAuth.js'
import { applyMigrationsSafe } from '../../lib/migrate.js'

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
  const result = await applyMigrationsSafe()
  res.status(result.ok ? 200 : 500).json(result)
}
