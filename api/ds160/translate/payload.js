import { handleTranslatePayload } from '../../../lib/ds160TranslateHandlers.js'

export default function handler(req, res) {
  return handleTranslatePayload(req, res)
}
