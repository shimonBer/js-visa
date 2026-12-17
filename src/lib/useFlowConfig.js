import { useEffect, useState } from 'react'
import { DEFAULT_FLOW_STAGES } from '../../lib/flowConfig.js'

/**
 * Starts on the code defaults so the pipeline does not jump, then
 * replaces them with GET /api/flow-config.
 */
export function useFlowConfig() {
  const [stages, setStages] = useState(() => DEFAULT_FLOW_STAGES.map((stage) => ({ ...stage })))
  const [source, setSource] = useState('default')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch('/api/flow-config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.stages)) return
        setStages(data.stages)
        setSource(data.source === 'edge-config' ? 'edge-config' : 'default')
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  return { stages, source, ready }
}
