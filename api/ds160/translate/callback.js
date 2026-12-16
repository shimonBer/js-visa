import { handleTranslateCallback } from '../../../lib/ds160TranslateHandlers.js'

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '4.5mb',
    },
  },
  maxDuration: 60,
}

export default function handler(req, res) {
  return handleTranslateCallback(req, res)
}
