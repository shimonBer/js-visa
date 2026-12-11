import { stripMoneyFields } from '../../lib/moneyDisplay.js'
import { firstFile } from './uploadFormDocuments.js'

/**
 * Strips File inputs and adds lightweight file metadata for JSON / localStorage.
 */
export function serializeFormValuesForJson(values) {
  const data = { ...values }
  const fileMeta = {}

  for (const key of [
    'passportScan',
    'photoScan',
    'existingVisaScan',
    'socialSecurityScan',
    'americanLicenseScan',
    'extraDocumentScan1',
    'extraDocumentScan2',
    'extraDocumentScan3',
  ]) {
    const f = firstFile(data[key])
    delete data[key]
    fileMeta[key] = f
      ? { name: f.name, size: f.size, type: f.type || null }
      : null
  }

  stripMoneyFields(data)
  return { data, fileMeta }
}
