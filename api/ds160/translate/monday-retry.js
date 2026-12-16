import { handleMondayRetry } from '../../../lib/ds160TranslateHandlers.js'

export const config = {
  maxDuration: 60,
}

export default function handler(req, res) {
  return handleMondayRetry(req, res)
}
