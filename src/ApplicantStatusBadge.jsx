import { FILL_STATUS_META, normalizeFillStatus, resolveShownFillStatus } from '../lib/applicantFillStatus.js'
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

function StatusChip({ id, detail, children }) {
  const meta = FILL_STATUS_META[id] || FILL_STATUS_META.draft
  const note = String(detail || '').trim()
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none ${TONE[id] || TONE.draft}`}
      title={note || meta.label}
    >
      {children}
    </span>
  )
}

export default function ApplicantStatusBadge({
  status,
  record,
  detail = '',
  signupStatus = '',
  signupDetail = '',
  paymentStatus = '',
  paymentDetail = '',
}) {
  const source = record || { fillStatus: status }
  const id = resolveShownFillStatus(source)
  const meta = FILL_STATUS_META[id] || FILL_STATUS_META.draft
  const note = String(detail || source.fillDetail || '').trim()
  const signupId = normalizeFillStatus(source.signupStatus || signupStatus)
  const signupMeta = signupId ? FILL_STATUS_META[signupId] : null
  const signupNote = String(signupDetail || source.signupDetail || '').trim()
  const paymentId = normalizeFillStatus(source.paymentStatus || paymentStatus)
  const paymentMeta = paymentId ? FILL_STATUS_META[paymentId] : null
  const paymentNote = String(paymentDetail || source.paymentDetail || '').trim()

  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
      <StatusChip id={id} detail={note}>
        <MondayText logoSize={12}>{meta.label}</MondayText>
      </StatusChip>
      {signupMeta ? (
        <StatusChip id={signupId} detail={signupNote}>
          <span>הרשמה לשגרירות</span>
          <MondayText logoSize={12}>{signupMeta.label}</MondayText>
        </StatusChip>
      ) : null}
      {paymentMeta ? (
        <StatusChip id={paymentId} detail={paymentNote}>
          <span>תשלום אגרה</span>
          <MondayText logoSize={12}>{paymentMeta.label}</MondayText>
        </StatusChip>
      ) : null}
    </span>
  )
}
