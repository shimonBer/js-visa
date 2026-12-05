import { FILL_STATUS_META, resolveShownFillStatus } from '../lib/applicantFillStatus.js'
import { MondayText } from './MondayLogo.jsx'

const TONE = {
  draft: 'bg-slate-100 text-slate-700',
  submitted_for_autofill: 'bg-amber-50 text-amber-800',
  querying_request: 'bg-amber-50 text-amber-800',
  starting_request: 'bg-amber-50 text-amber-800',
  finished_success: 'bg-brand-soft text-brand-dark',
  finished_failure: 'bg-red-50 text-red-800',
  sent_to_monday: 'bg-brand-soft text-brand-dark',
}

export default function ApplicantStatusBadge({ status, record, detail = '' }) {
  const id = resolveShownFillStatus(record || { fillStatus: status })
  const meta = FILL_STATUS_META[id] || FILL_STATUS_META.draft
  const note = String(detail || record?.fillDetail || '').trim()

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none ${TONE[id] || TONE.draft}`}
      title={note || meta.label}
    >
      <span><MondayText logoSize={12}>{meta.label}</MondayText></span>
    </span>
  )
}
