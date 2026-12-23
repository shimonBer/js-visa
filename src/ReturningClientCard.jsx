import { formatSubmissionDate, officialSubmissions } from './lib/submissionRounds.js'

export default function ReturningClientCard({
  submissions,
  downloadingField = '',
  onDownload,
}) {
  const filed = officialSubmissions(Array.isArray(submissions) ? submissions : [])
  if (!filed.length) return null

  return (
    <section className="rounded-2xl border border-line bg-white p-4 shadow-sm" dir="rtl" aria-label="הגשות קודמות">
      <h2 className="text-lg font-bold text-ink">הגשות קודמות</h2>
      <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
        {[...filed].reverse().map((row) => (
          <li key={`${row.round}-${row.submittedAt}`} className="space-y-2 px-3 py-2.5 text-sm">
            <p className="font-semibold text-ink">סבב {row.round}</p>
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
    </section>
  )
}
