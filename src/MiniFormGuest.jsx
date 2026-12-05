import { useEffect, useState } from 'react'
import ErrorNotice from './ErrorNotice.jsx'
import BrandMark from './BrandMark.jsx'
import FlowPipeline from './FlowPipeline.jsx'
import { MondayText } from './MondayLogo.jsx'
import { toHebrewError } from './lib/hebrewError.js'

/**
 * Renders a single editable form field.
 */
function GuestField({ field, label, type, options, value, onChange, isFilled }) {
  const baseInput =
    'w-full rounded-xl border bg-white px-3 py-2.5 text-right text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 ' +
    (isFilled ? 'border-brand/40 bg-brand-soft' : 'border-line')

  const savedBadge = isFilled ? (
    <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand-dark">
      נשמר
    </span>
  ) : null

  if (type === 'radio' && Array.isArray(options)) {
    return (
      <fieldset>
        <legend className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-700">
          {label} {savedBadge}
        </legend>
        <div className="flex gap-4 flex-wrap">
          {options.map((opt) => (
            <label key={opt} className="flex cursor-pointer items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5 text-sm text-ink has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
              <input
                type="radio"
                name={field}
                value={opt}
                checked={value === opt}
                onChange={(e) => onChange(e.target.value)}
                className="accent-brand"
              />
              {opt}
            </label>
          ))}
        </div>
      </fieldset>
    )
  }

  if (type === 'select' && Array.isArray(options)) {
    return (
      <div>
        <label className="mb-1 flex items-center gap-2 text-sm font-medium text-slate-700">
          {label} {savedBadge}
        </label>
        <select value={value} onChange={(e) => onChange(e.target.value)} className={baseInput}>
          <option value="">— בחר —</option>
          {options.map((opt) => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
      </div>
    )
  }

  if (type === 'textarea') {
    return (
      <div>
        <label className="mb-1 flex items-center gap-2 text-sm font-medium text-slate-700">
          {label} {savedBadge}
        </label>
        <textarea
          rows={3}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={baseInput}
        />
      </div>
    )
  }

  return (
    <div>
      <label className="mb-1 flex items-center gap-2 text-sm font-medium text-slate-700">
        {label} {savedBadge}
      </label>
      <input
        type={
          type === 'number' ? 'number'
          : type === 'date' ? 'date'
          : type === 'email' ? 'email'
          : 'text'
        }
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={baseInput}
      />
    </div>
  )
}

export default function MiniFormGuest({ guestToken }) {
  const [phase, setPhase] = useState('loading') // loading | form | submitting | success | error
  const [formContext, setFormContext] = useState(null)
  /** All fields the client was originally invited to fill, annotated with currentValue + isFilled */
  const [guestFields, setGuestFields] = useState([])
  const [answers, setAnswers] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    if (!guestToken) {
      setLoadError('קישור לא תקף')
      setPhase('error')
      return
    }

    fetch(`/api/guest-form?token=${encodeURIComponent(guestToken)}`)
      .then((r) => r.json().then((j) => ({ ok: r.ok, json: j })))
      .then(({ ok, json }) => {
        if (!ok) {
          setLoadError(json.error || 'קישור לא תקף')
          setPhase('error')
          return
        }
        setFormContext(json.formContext)

        const fields = json.guestFields || json.missingFields || []
        setGuestFields(fields)

        // Pre-populate with current saved values (empty string for unfilled)
        const initial = {}
        for (const f of fields) {
          initial[f.field] = f.currentValue ?? ''
        }
        setAnswers(initial)
        setPhase('form')
      })
      .catch((e) => {
        setLoadError(e?.message || 'שגיאת רשת')
        setPhase('error')
      })
  }, [guestToken])

  function setAnswer(field, value) {
    setAnswers((prev) => ({ ...prev, [field]: value }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSubmitError('')
    setPhase('submitting')
    try {
      const res = await fetch(`/api/guest-form?token=${encodeURIComponent(guestToken)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      })
      const json = await res.json()
      if (!res.ok) {
        setSubmitError(json.error || 'שגיאה בשליחה')
        setPhase('form')
        return
      }
      setPhase('success')
    } catch (e) {
      setSubmitError(e?.message || 'שגיאת רשת')
      setPhase('form')
    }
  }

  if (phase === 'loading') {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-paper font-sans">
        <p className="text-sm text-slate-500">טוען…</p>
      </div>
    )
  }

  if (phase === 'error') {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-paper px-4 font-sans">
        <div className="w-full max-w-sm space-y-3 rounded-2xl border border-line bg-white p-8 text-center">
          <BrandMark subtitle="" />
          <p className="font-semibold text-ink">הקישור אינו תקף</p>
          <p className="text-sm text-slate-500">{toHebrewError(loadError)}</p>
        </div>
      </div>
    )
  }

  if (phase === 'success') {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-paper px-4 font-sans">
        <div className="w-full max-w-sm space-y-3 rounded-2xl border border-line bg-white p-8 text-center">
          <BrandMark subtitle="" />
          <p className="text-xl font-semibold text-ink">הפרטים נשמרו</p>
          <p className="text-sm leading-6 text-slate-600">
            <MondayText>תודה. הסוכנות תמשיך לתרגום, למילוי הרשמי ולשליחה ל-Monday.</MondayText>
          </p>
        </div>
      </div>
    )
  }

  const isSubmitting = phase === 'submitting'
  const filledCount = guestFields.filter((f) => f.isFilled).length
  const pendingCount = guestFields.length - filledCount
  const allDone = pendingCount === 0

  return (
    <div dir="rtl" className="min-h-screen bg-paper px-4 py-8 font-sans">
      <div className="mx-auto max-w-lg space-y-6 rounded-2xl border border-line bg-white p-5 shadow-sm sm:p-8">
        <BrandMark />
        <div>
          <h1 className="text-xl font-semibold text-ink">
            השלמת פרטים — {formContext?.name}
          </h1>
          <p className="mt-1 text-sm leading-6 text-slate-500">
            זה שלב המילוי. מלאו את מה שנשאר כדי שהסוכנות תוכל להמשיך את בקשת הוויזה.
          </p>
          <div className="mt-4">
            <FlowPipeline
              record={{ fillStatus: 'draft', missingCount: pendingCount }}
              focus="guest"
            />
          </div>
          {guestFields.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {filledCount > 0 && (
                <span className="rounded-full bg-brand-soft px-2 py-1 font-medium text-brand-dark">
                  {filledCount} שדות נשמרו
                </span>
              )}
              {pendingCount > 0 && (
                <span className="rounded-full bg-amber-50 px-2 py-1 font-medium text-amber-800">
                  {pendingCount} שדות ממתינים
                </span>
              )}
            </div>
          )}
        </div>

        {allDone ? (
          <p className="rounded-xl border border-brand/20 bg-brand-soft px-3 py-2 text-sm text-brand-dark">
            כל הפרטים שהתבקשת למלא כבר נשמרו. אפשר לעדכן אותם ולשלוח שוב.
          </p>
        ) : null}

        {guestFields.length === 0 ? (
          <p className="text-sm text-slate-500">אין שדות להשלמה.</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {guestFields.map((f) => (
              <GuestField
                key={f.field}
                field={f.field}
                label={f.label}
                type={f.type}
                options={f.options}
                value={answers[f.field] ?? ''}
                onChange={(v) => setAnswer(f.field, v)}
                isFilled={f.isFilled}
              />
            ))}

            <ErrorNotice message={submitError} onClose={() => setSubmitError('')} />

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-xl bg-brand px-4 py-3 font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              {isSubmitting ? 'שולח…' : allDone ? 'עדכן פרטים' : 'שלח פרטים'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
