import { useEffect, useMemo, useState } from 'react'

export default function OcrReviewDialog({ review, onApprove, onDiscard }) {
  const [values, setValues] = useState({})
  const [previewUrl, setPreviewUrl] = useState('')

  useEffect(() => {
    if (!review) return
    setValues(review.approved || {})
  }, [review])

  useEffect(() => {
    if (!review?.file) {
      setPreviewUrl('')
      return undefined
    }
    const url = URL.createObjectURL(review.file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [review])

  const reviewRows = useMemo(
    () => review?.rows?.filter((row) => row.requiresReview) || [],
    [review],
  )
  const missingRequired = reviewRows.some(
    (row) => row.required && !String(values[row.key] ?? '').trim(),
  )

  if (!review) return null

  const isPdf = review.file?.type === 'application/pdf'

  return (
    <div className="fixed inset-0 z-[80] overflow-y-auto bg-ink/50 p-4" dir="rtl">
      <div className="mx-auto max-w-6xl overflow-hidden rounded-2xl border border-line bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line bg-paper p-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">נדרשת בדיקה — {review.title}</h2>
            <p className="mt-1 text-sm text-slate-600">
              שתי קריאות לא הסכימו או שאחד הערכים נכשל בבדיקה. יש לאשר את הערכים לפני התרגום.
            </p>
          </div>
          <button
            type="button"
            onClick={onDiscard}
            aria-label="סגור"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-2xl leading-none text-slate-600 hover:bg-white hover:text-ink"
          >
            ×
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
          <div className="min-h-80 overflow-hidden rounded-xl border border-line bg-paper">
            {previewUrl && isPdf && (
              <iframe title="מסמך לבדיקה" src={previewUrl} className="h-[70vh] w-full" />
            )}
            {previewUrl && !isPdf && (
              <img src={previewUrl} alt="מסמך לבדיקה" className="max-h-[70vh] w-full object-contain" />
            )}
          </div>

          <div className="space-y-4">
            {review.reasons?.length > 0 && (
              <ul className="space-y-1 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                {review.reasons.map((reason) => <li key={reason}>• {reason}</li>)}
              </ul>
            )}

            {reviewRows.map((row) => (
              <div key={row.key} className="space-y-2 rounded-xl border border-line p-3">
                <p className="font-semibold text-ink">{row.label}</p>
                <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2" dir="ltr">
                  <div className="rounded-xl bg-brand-soft p-2">
                    <span className="block text-xs font-medium text-brand">קריאה 1</span>
                    <span className="font-mono break-all text-ink">{row.firstValue || '—'}</span>
                  </div>
                  <div className="rounded-xl bg-paper p-2">
                    <span className="block text-xs font-medium text-slate-600">קריאה 2</span>
                    <span className="font-mono break-all text-ink">{row.secondValue || '—'}</span>
                  </div>
                </div>
                {row.warning && <p className="text-xs text-red-600">{row.warning}</p>}
                <label className="block text-sm font-medium text-slate-700">ערך מאושר</label>
                <input
                  value={values[row.key] ?? ''}
                  onChange={(event) => setValues((current) => ({
                    ...current,
                    [row.key]: event.target.value,
                  }))}
                  className="min-h-11 w-full rounded-xl border border-slate-200 p-2 font-mono text-base focus:border-brand focus:ring-2 focus:ring-brand/20"
                  dir="ltr"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-line p-4 sm:flex-row sm:justify-between">
          <button
            type="button"
            onClick={onDiscard}
            className="min-h-11 rounded-xl border border-line px-4 py-2 text-slate-700 hover:bg-paper"
          >
            בטל את תוצאות ה-OCR והזן ידנית
          </button>
          <button
            type="button"
            disabled={missingRequired}
            onClick={() => onApprove(values)}
            className="min-h-11 rounded-xl bg-brand px-4 py-2 font-semibold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-50"
          >
            אשר והמשך
          </button>
        </div>
      </div>
    </div>
  )
}
