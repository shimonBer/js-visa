function issueClass(severity) {
  return severity === 'warning'
    ? 'border-amber-200 bg-amber-50 text-amber-950'
    : 'border-red-200 bg-red-50 text-red-900'
}

function IssueList({ items, onJumpToField }) {
  if (!items?.length) return null
  return (
    <ul className="space-y-2" dir="rtl">
      {items.map((issue, index) => {
        const field = String(issue?.field || '')
        const body = (
          <>
            <span className="block font-semibold">{issue.label || field}</span>
            <span className="mt-0.5 block text-sm">{issue.message}</span>
          </>
        )
        return (
          <li key={`${field}-${index}`} className={`rounded-xl border px-3 py-2 text-right ${issueClass(issue.severity)}`}>
            {field && onJumpToField ? (
              <button type="button" className="w-full text-right" onClick={() => onJumpToField(field)}>
                {body}
              </button>
            ) : body}
          </li>
        )
      })}
    </ul>
  )
}

function mondayLine(mondayUpload, mondayUploadError) {
  if (mondayUpload === 'pending') return 'מעלה את ה-PDF ל-Monday…'
  if (mondayUpload === 'done') return 'ה-PDF עלה ל-Monday'
  if (mondayUpload === 'skipped') return 'אין כרטיס Monday מקושר'
  if (mondayUpload === 'failed') return mondayUploadError || 'העלאת ה-PDF ל-Monday נכשלה'
  return ''
}

export default function TranslateJobPanel({
  phase,
  issues,
  warnings,
  detail,
  pdfUrl,
  pdfStatus,
  mondayUpload,
  mondayUploadError,
  busy,
  onRetry,
  onJumpToField,
  onRetryMonday,
  onOpenReview,
  hideActions = false,
}) {
  if (phase === 'running') {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-10 text-center" dir="rtl">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-brand border-t-transparent" />
        <p className="text-sm text-slate-700">בודקים ומתרגמים את הטופס… זה לוקח בדרך כלל 2–6 דקות</p>
      </div>
    )
  }

  if (phase === 'invalid') {
    return (
      <div className="space-y-3 px-4 py-4">
        <IssueList items={issues} onJumpToField={onJumpToField} />
        {!hideActions && onRetry && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={onRetry}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              תיקנתי, לבדוק שוב
            </button>
          </div>
        )}
      </div>
    )
  }

  if (phase === 'error' || phase === 'timeout') {
    return (
      <div className="space-y-3 px-4 py-4" dir="rtl">
        <p className="text-sm text-red-800">{detail || 'התרגום נכשל.'}</p>
        {!hideActions && onRetry && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={onRetry}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              נסו שוב
            </button>
          </div>
        )}
      </div>
    )
  }

  if (phase === 'valid') {
    const monday = mondayLine(mondayUpload, mondayUploadError)
    return (
      <div className="space-y-3 border-b border-line px-4 py-3">
        <IssueList items={warnings} />
        <div className="flex flex-wrap items-center justify-between gap-2" dir="rtl">
          <div className="text-sm text-slate-600">{monday}</div>
          {!hideActions && <div className="flex gap-2">
            {mondayUpload === 'failed' && (
              <button
                type="button"
                disabled={busy}
                onClick={onRetryMonday}
                className="rounded-lg border border-line px-3 py-1.5 text-sm text-slate-700 hover:bg-paper disabled:opacity-50"
              >
                נסו שוב להעלות ל-Monday
              </button>
            )}
            {pdfStatus === 'pending' && !pdfUrl ? (
              <span className="text-sm text-slate-500">מכינים את ה-PDF…</span>
            ) : null}
            {onOpenReview ? (
              <button
                type="button"
                onClick={onOpenReview}
                className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-dark"
              >
                פתח את בדיקת התרגום
              </button>
            ) : null}
            {pdfUrl ? (
              <a
                href={pdfUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-lg border border-brand px-3 py-1.5 text-sm font-semibold text-brand hover:bg-brand-soft"
              >
                הורדת PDF
              </a>
            ) : null}
          </div>}
        </div>
      </div>
    )
  }

  return null
}
