/**
 * POST /api/lookup-address
 * In-form institution street or applicant postal-code lookup.
 * OPENAI_API_KEY stays on the server.
 */

import { handlePortalAddressLookup } from '../lib/portalAddressLookup.js'

export const config = {
  maxDuration: 60,
}

export default function handler(req, res) {
  return handlePortalAddressLookup(req, res)
}
