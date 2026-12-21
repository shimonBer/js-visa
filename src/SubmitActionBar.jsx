import { useState } from 'react'
import { JourneyDetails } from './ClientJourney.jsx'

export default function SubmitActionBar({
  mode = 'edit',
  saveLabel = 'שמור טיוטה',
  saveDisabled = false,
  onSave,
  primaryLabel = '',
  primaryDisabled = false,
  onPrimary,
  readiness = { ready: false, text: '' },
  onReadiness,
  journeyStep = 1,
  showReassurance = true,
}) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const choosing = mode === 'choose'

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 shadow-[0_-8px_24px_rgba(18,32,51,0.06)] backdrop-blur" dir="rtl">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2 px-4 py-3 md:px-6">
        {choosing ? (
          <p className="text-sm leading-6 text-slate-600">
            כדי להמשיך, בחרו תיקון או הגשה מחדש בכרטיס שבראש הטופס.
          </p>
        ) : (
          <>
            {showReassurance && (
              <div className="text-sm leading-6 text-slate-600">
                <p>הפרטים נשלחים לבדיקה ותרגום, ועדיין לא מוגשים לשגרירות — אפשר לעדכן לפני ההגשה</p>
                <button
                  type="button"
                  onClick={() => setDetailsOpen((open) => !open)}
                  className="mt-0.5 font-semibold text-brand-dark underline decoration-brand/30 underline-offset-4"
                  aria-expanded={detailsOpen}
                >
                  פירוט השלבים
                </button>
                {detailsOpen && (
                  <div className="mt-2 rounded-xl border border-line bg-paper p-3">
                    <JourneyDetails step={journeyStep} />
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={onReadiness}
              className={`w-fit text-sm font-semibold ${readiness.ready ? 'text-brand-dark' : 'text-amber-800 underline decoration-amber-300 underline-offset-4'}`}
            >
              {readiness.text}
            </button>
          </>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onSave}
            disabled={saveDisabled}
            className="min-h-11 rounded-xl border border-line bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saveLabel}
          </button>
          {!choosing && (
            <button
              type="button"
              onClick={onPrimary}
              disabled={primaryDisabled}
              className="min-h-11 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-40"
            >
              {primaryLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
