import { useState } from 'react'
import ClientJourney from './ClientJourney.jsx'
import { scrollElementIntoView } from './lib/missingFieldJump.js'
import { clientJourneyStep, describeChangedFields, formatSubmissionDate, submissionStatusLabel } from './lib/submissionRounds.js'

const CHECKS = [
  { id: 'travel', label: 'תאריכי הנסיעה המתוכננים', target: 'field-plannedArrivalDate' },
  { id: 'work', label: 'עבודה או לימודים נוכחיים', target: 'section-employment' },
  { id: 'passport', label: 'תוקף הדרכון ותאריך התפוגה', target: 'field-passportExpirationDate' },
]

function scrollToTarget(id) {
  scrollElementIntoView(document.getElementById(id), { block: 'center', mark: true, focus: true })
}

function StatusPill({ status }) {
  const ready = status === 'ds160_ready'
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ready ? 'bg-brand-soft text-brand-dark' : 'bg-amber-50 text-amber-900'}`}>
      {submissionStatusLabel(status)}
    </span>
  )
}

export default function ReturningClientCard({
  submissions,
  mode,
  changedPaths = [],
  downloadingField = '',
  onCorrect,
  onRefusal,
  onDownload,
}) {
  const list = Array.isArray(submissions) ? submissions : []
  const latest = list[list.length - 1]
  const [historyOpen, setHistoryOpen] = useState(list.length <= 3)
  const [checks, setChecks] = useState({})
  if (!latest) return null

  const changed = mode === 'correction' ? describeChangedFields(changedPaths) : null
  const shownLabels = changed ? changed.labels.slice(0, 8) : []
  const hiddenCount = changed ? Math.max(0, changed.labels.length - shownLabels.length) + changed.unlabeled : 0

  return (
    <section className="rounded-2xl border border-line bg-white p-4 shadow-sm" dir="rtl" aria-label="סטטוס הגשה">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-brand">הגשה קיימת</p>
          <h2 className="mt-1 text-lg font-bold text-ink">הסטטוס הנוכחי: {submissionStatusLabel(latest.status)}</h2>
          <p className="mt-1 text-sm text-slate-600">
            סבב {latest.round}
            {formatSubmissionDate(latest.submittedAt) ? ` · ${formatSubmissionDate(latest.submittedAt)}` : ''}
          </p>
        </div>
        <StatusPill status={latest.status} />
      </div>

      <div className="mt-4 overflow-x-auto">
        <ClientJourney step={clientJourneyStep(list)} compact />
      </div>

      <div className="mt-4">
        <button
          type="button"
          onClick={() => setHistoryOpen((open) => !open)}
          className="text-sm font-semibold text-brand-dark underline decoration-brand/30 underline-offset-4"
          aria-expanded={historyOpen}
        >
          {historyOpen ? 'הסתרת היסטוריית הגשות' : `היסטוריית הגשות (${list.length})`}
        </button>
        {historyOpen && (
          <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
            {[...list].reverse().map((row) => (
              <li key={`${row.round}-${row.submittedAt}`} className="space-y-2 px-3 py-2.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">סבב {row.round}</span>
                  <StatusPill status={row.status} />
                </div>
                <p className="text-slate-600">
                  {formatSubmissionDate(row.submittedAt) || 'התאריך לא נשמר'}
                  {row.confirmationNumber ? (
                    <>
                      {' · '}
                      <span dir="ltr" className="font-mono text-ink">{row.confirmationNumber}</span>
                    </>
                  ) : null}
                </p>
                <div className="flex flex-wrap gap-2">
                  {row.confirmationPdf?.key && (
                    <button
                      type="button"
                      disabled={downloadingField === row.confirmationPdf.field}
                      onClick={() => onDownload?.(row.confirmationPdf)}
                      className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold text-ink hover:bg-brand-soft disabled:opacity-50"
                    >
                      {downloadingField === row.confirmationPdf.field ? 'מוריד…' : 'אישור DS-160'}
                    </button>
                  )}
                  {row.applicationPdf?.key && (
                    <button
                      type="button"
                      disabled={downloadingField === row.applicationPdf.field}
                      onClick={() => onDownload?.(row.applicationPdf)}
                      className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold text-ink hover:bg-brand-soft disabled:opacity-50"
                    >
                      {downloadingField === row.applicationPdf.field ? 'מוריד…' : 'טופס DS-160'}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={onCorrect}
          className={`min-h-11 rounded-xl px-3 py-2 text-sm font-semibold ${
            mode === 'correction'
              ? 'bg-brand text-white'
              : 'border border-brand bg-white text-brand-dark hover:bg-brand-soft'
          }`}
        >
          תיקון והגשה מחדש
        </button>
        <button
          type="button"
          onClick={onRefusal}
          className={`min-h-11 rounded-xl px-3 py-2 text-sm font-semibold ${
            mode === 'refusal'
              ? 'bg-amber-700 text-white'
              : 'border border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100'
          }`}
        >
          הגשה חוזרת אחרי סירוב
        </button>
      </div>

      {mode === 'correction' && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <p className="font-semibold">מצב תיקון על סבב #{latest.round}</p>
          <p className="mt-1 leading-6">
            {changed?.total
              ? `עודכנו ${changed.total} פרטים מאז ההגשה האחרונה. שאר הפרטים נשארים כפי שהיו.`
              : 'עדיין אין שינוי לעומת ההגשה האחרונה. עדכנו רק את מה שצריך לתקן.'}
          </p>
          {shownLabels.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {shownLabels.map((label) => (
                <li key={label} className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-amber-950 ring-1 ring-amber-200">
                  {label}
                </li>
              ))}
              {hiddenCount > 0 && (
                <li className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-amber-950 ring-1 ring-amber-200">
                  ועוד {hiddenCount}
                </li>
              )}
            </ul>
          )}
        </div>
      )}

      {mode === 'refusal' && (
        <div className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <p className="font-semibold">הגשה מחדש אחרי סירוב</p>
          <p className="leading-6">סימנו שהייתה דחייה לוויזה אמריקאית. עדכנו את הסבר הסירוב, ובדקו את הפרטים שנוטים להשתנות.</p>
          <ul className="space-y-1.5">
            {CHECKS.map((item) => (
              <li key={item.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-white px-2 py-1.5 ring-1 ring-amber-100">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-brand"
                    checked={checks[item.id] === true}
                    onChange={(event) => {
                      const checked = event.target.checked
                      setChecks((current) => ({ ...current, [item.id]: checked }))
                      if (checked) scrollToTarget(item.target)
                    }}
                  />
                  <span>{item.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
