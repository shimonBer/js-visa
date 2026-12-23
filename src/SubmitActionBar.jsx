import { useEffect, useRef } from 'react'
import { MissingFieldsList } from './MissingFieldsPanel.jsx'
import { SHOW_MISSING_FIELDS_LABEL } from './lib/missingFieldJump.js'

export default function SubmitActionBar({
  mode = 'edit',
  saveLabel = 'שמור טיוטה',
  saveDisabled = false,
  onSave,
  primaryLabel = '',
  primaryDisabled = false,
  onPrimary,
  readiness = { ready: false, text: '' },
  chooseHint = '',
  missingFields = [],
  missingOpen = false,
  missingFocus = '',
  onIndicatorClick,
  onMissingClose,
  onMissingJump,
}) {
  const choosing = mode === 'choose'
  const barRef = useRef(null)
  const hasMissing = missingFields.length > 0
  const indicatorText = choosing && !hasMissing
    ? (chooseHint || 'כדי להמשיך, בחרו תיקון או הגשה מחדש בראש הטופס.')
    : readiness.text
  const indicatorOpensList = hasMissing

  useEffect(() => {
    if (!missingOpen) return undefined
    function onKey(event) {
      if (event.key === 'Escape') (onMissingClose || onIndicatorClick)?.()
    }
    function onPointer(event) {
      if (!barRef.current?.contains(event.target)) (onMissingClose || onIndicatorClick)?.()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onPointer)
    }
  }, [missingOpen, onIndicatorClick, onMissingClose])

  return (
    <div
      ref={barRef}
      data-submit-bar
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 shadow-[0_-4px_16px_rgba(18,32,51,0.06)] backdrop-blur"
      dir="rtl"
    >
      {missingOpen && hasMissing && (
        <div className="absolute inset-x-0 bottom-full z-40">
          <div className="mx-auto w-full max-w-3xl px-3 pb-1 md:px-4">
            <MissingFieldsList
              id="missing-fields-list"
              fields={missingFields}
              activeField={missingFocus}
              onJump={onMissingJump}
            />
          </div>
        </div>
      )}
      <div className="mx-auto flex w-full max-w-3xl flex-nowrap items-center gap-2 px-3 py-1.5 md:px-4">
        <div className="min-w-0 flex-1">
          {indicatorOpensList || !readiness.ready ? (
            <button
              type="button"
              onClick={onIndicatorClick}
              aria-expanded={indicatorOpensList ? missingOpen : undefined}
              aria-controls={indicatorOpensList ? 'missing-fields-list' : undefined}
              aria-label={indicatorOpensList ? `${SHOW_MISSING_FIELDS_LABEL}: ${indicatorText}` : indicatorText}
              title={indicatorText}
              className="block w-full truncate text-start text-sm font-semibold text-amber-800 underline decoration-amber-300 underline-offset-2"
            >
              {indicatorText}
            </button>
          ) : (
            <span className="block truncate text-sm font-semibold text-brand-dark" title={indicatorText}>
              {indicatorText}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onSave}
            disabled={saveDisabled}
            className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saveLabel}
          </button>
          {!choosing && (
            <button
              type="button"
              onClick={onPrimary}
              disabled={primaryDisabled}
              className="h-9 rounded-lg bg-brand px-3 text-sm font-semibold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-40"
            >
              {primaryLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
