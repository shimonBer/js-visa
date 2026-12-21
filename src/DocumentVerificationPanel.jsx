import { useEffect, useState } from 'react'
import { missingRequiredValues } from './lib/documentVerification.js'

export default function DocumentVerificationPanel({
  documentKey,
  title,
  file,
  rows = [],
  values = {},
  loading = false,
  notice = '',
  onValue,
  onApprove,
}) {
  const [previewUrl, setPreviewUrl] = useState('')
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)

  useEffect(() => {
    if (!file) {
      setPreviewUrl('')
      return undefined
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    setZoom(1)
    setRotation(0)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const isPdf = file?.type === 'application/pdf'
  const missing = missingRequiredValues(rows, values)
  const imageStyle = {
    transform: `rotate(${rotation}deg)`,
    width: `${Math.round(zoom * 100)}%`,
    maxWidth: 'none',
  }

  return (
    <div id={`document-check-${documentKey}`} className="mt-3 rounded-2xl border border-line bg-white p-3 shadow-sm" dir="rtl">
      <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-4">
        <div className="sticky top-24 z-20 mb-3 overflow-hidden rounded-xl border border-line bg-paper lg:static lg:top-auto lg:z-auto lg:mb-0">
          <div className="flex items-center justify-between gap-2 border-b border-line bg-white px-2 py-1.5">
            <span className="text-xs font-semibold text-slate-600">צילום המסמך</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setZoom((value) => Math.max(0.6, Number((value - 0.2).toFixed(2))))} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-slate-700 hover:bg-paper" aria-label="הקטנה">הקטנה</button>
              <button type="button" onClick={() => setZoom((value) => Math.min(2.4, Number((value + 0.2).toFixed(2))))} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-slate-700 hover:bg-paper" aria-label="הגדלה">הגדלה</button>
              <button type="button" onClick={() => setRotation((value) => (value + 90) % 360)} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-slate-700 hover:bg-paper" aria-label="סיבוב">סיבוב</button>
            </div>
          </div>
          <div className="flex max-h-40 items-center justify-center overflow-auto p-2 lg:max-h-[32rem] lg:min-h-80">
            {previewUrl && isPdf && (
              <iframe title={title || 'מסמך'} src={previewUrl} className="h-36 w-full lg:h-[30rem]" />
            )}
            {previewUrl && !isPdf && (
              <img src={previewUrl} alt={title || 'מסמך'} style={imageStyle} className="h-auto max-h-36 object-contain lg:max-h-[30rem]" />
            )}
            {!previewUrl && <p className="text-sm text-slate-500">אין תצוגה של המסמך</p>}
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <h3 className="text-base font-bold text-ink">{title}</h3>
            <p className="mt-1 text-sm leading-6 text-slate-600">
              כדי שנוכל להעתיק בדיוק את פרטי המסמך לטופס השגרירות בלי עיכובים
            </p>
          </div>
          {loading && <p className="text-sm text-brand">מזהים את הפרטים מהמסמך…</p>}
          {notice && !loading && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-950">{notice}</p>
          )}
          {!loading && rows.map((row) => (
            <label key={row.key} className="block">
              <span className="mb-1 block text-sm font-semibold text-slate-700">
                {row.label}
                {row.required ? <span className="text-red-500"> *</span> : null}
              </span>
              <input
                value={values[row.key] ?? ''}
                onChange={(event) => onValue?.(row.key, event.target.value)}
                dir="ltr"
                className="min-h-11 w-full rounded-xl border border-slate-200 bg-white p-2 font-mono text-base text-ink focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
              {row.warning && <span className="mt-1 block text-xs text-amber-800">{row.warning}</span>}
            </label>
          ))}
          <button
            type="button"
            disabled={loading || missing || rows.length === 0}
            onClick={onApprove}
            className="min-h-11 w-full rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            אישור פרטים
          </button>
        </div>
      </div>
    </div>
  )
}
