import { handleTranslateStart } from '../../../lib/ds160TranslateHandlers.js'

export const config = {
  maxDuration: 60,
}

export default function handler(req, res) {
  return handleTranslateStart(req, res)
}
