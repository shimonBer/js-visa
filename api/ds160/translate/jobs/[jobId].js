import { handleTranslateJob } from '../../../../lib/ds160TranslateHandlers.js'

export default function handler(req, res) {
  return handleTranslateJob(req, res)
}
