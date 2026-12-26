import { handleStaffApi } from '../lib/staffActions.js'

export default function handler(req, res) {
  return handleStaffApi(req, res)
}
