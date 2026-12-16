import { handleTranslateStatus } from '../../../lib/ds160TranslateHandlers.js'

export default function handler(req, res) {
  return handleTranslateStatus(req, res)
}
