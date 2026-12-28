/**
 * Archive — ארכיון
 * Shows closed/completed cases. Manual archival is handled via FormLanding / WorkQueue actions.
 * This view shows already-archived records for review and restore.
 */
import { useEffect, useMemo, useState } from 'react'
import Fuse from 'fuse.js'
import { listFormBlobsFromApi, fetchFormBlobPayload } from './lib/formBlob.js'
import { DeleteFormButton } from './GroupActions.jsx'
import { resolveShownFillStatus } from '../lib/applicantFillStatus.js'
import ErrorNotice from './ErrorNotice.jsx'

function relativeDate(iso) {
  if (!iso) return ''
  const raw = String(iso).trim()
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw)
  const date = new Date(dateOnly ? `${raw}T00:00:00+03:00` : raw)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('he-IL', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem',
  }).format(date)
}

/** A form is "done" (archivable) if the fill finished or it was explicitly archived. */
function isCompleted(form) {
  const fill = resolveShownFillStatus(form)
  return fill === 'finished_success' || fill === 'sent_to_monday' || form?.archived === true
}

export default function Archive({ onOpenForm, onSaveBeforeLeave }) {
  const [forms, setForms] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [openingPathname, setOpeningPathname] = useState('')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError('')
      try {
        const data = await listFormBlobsFromApi()
        if (!cancelled && data.forms) setForms(data.forms)
      } catch (e) {
        if (!cancelled) {
          setError(e?.message || 'לא ניתן לטעון ארכיון')
          setForms([])
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [])

  const archivedForms = useMemo(() => forms.filter((f) => !f.familyShell && isCompleted(f)), [forms])

  const fuse = useMemo(() => new Fuse(archivedForms, {
    keys: ['displayName', 'formId'],
    threshold: 0.4,
    ignoreLocation: true,
  }), [archivedForms])

  const filteredForms = useMemo(() => {
    const q = searchQuery.trim()
    if (!q) return archivedForms
    return fuse.search(q).map((r) => r.item)
  }, [searchQuery, archivedForms, fuse])

  async function handleOpen(form) {
    if (typeof onSaveBeforeLeave === 'function') {
      const ok = await onSaveBeforeLeave()
      if (!ok) return
    }
    setOpeningPathname(form.pathname)
    try {
      const { payload } = await fetchFormBlobPayload(form.pathname)
      onOpenForm(form.pathname, payload)
    } catch (e) {
      setError(e?.message || 'טעינת הטופס נכשלה')
    } finally {
      setOpeningPathname('')
    }
  }

  return (
    <div dir="rtl" className="flex h-full min-h-0 flex-col bg-surface font-sans text-right">
      <ErrorNotice message={error} onClose={() => setError('')} />

      <div className="shrink-0 border-b border-line bg-surface px-6 py-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-ink">ארכיון</h1>
            {!loading && (
              <p className="mt-0.5 text-sm text-ink-secondary">{archivedForms.length} תיקים</p>
            )}
          </div>
        </div>
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="חיפוש לפי שם או מזהה…"
          className="w-full min-h-10 rounded-xl border border-line bg-white px-3 py-2 text-right text-sm focus:border-brand focus:ring-2 focus:ring-brand/20"
          disabled={loading}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
        {loading && (
          <div className="flex items-center justify-center py-20">
            <span className="text-sm text-ink-secondary">טוען ארכיון…</span>
          </div>
        )}
        {!loading && archivedForms.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 gap-2">
            <p className="text-base font-semibold text-ink">הארכיון ריק</p>
            <p className="text-sm text-ink-secondary">בקשות מוגמרות יופיעו כאן</p>
          </div>
        )}
        {!loading && archivedForms.length > 0 && filteredForms.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 gap-2">
            <p className="text-sm text-ink-secondary">לא נמצאו תוצאות לחיפוש</p>
            <button type="button" onClick={() => setSearchQuery('')} className="text-sm text-brand hover:underline">נקה חיפוש</button>
          </div>
        )}
        {!loading && filteredForms.length > 0 && (
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-surface border-b border-line">
              <tr>
                <th className="py-2.5 px-6 text-right font-semibold text-ink-secondary text-xs">מבקש</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs hidden md:table-cell">מצב</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs hidden md:table-cell">תאריך סיום</th>
                <th className="py-2.5 pl-6 pr-3 text-left font-semibold text-ink-secondary text-xs"> </th>
              </tr>
            </thead>
            <tbody>
              {filteredForms.map((form) => {
                const fill = resolveShownFillStatus(form)
                const isOpening = openingPathname === form.pathname
                const fillLabel = fill === 'finished_success' || fill === 'sent_to_monday' ? 'DS-160 הוגש' : 'הושלם'
                return (
                  <tr
                    key={form.pathname}
                    onClick={() => { if (!openingPathname) void handleOpen(form) }}
                    className="cursor-pointer border-t border-line hover:bg-slate-50 transition-colors"
                  >
                    <td className="py-3 px-6 text-right">
                      <span className="font-semibold text-ink">{form.displayName}</span>
                      {isOpening && <span className="mr-2 text-xs text-slate-400">טוען…</span>}
                      {form.formId && (
                        <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                          JV{String(form.formId).slice(-6).toUpperCase()}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right hidden md:table-cell">
                      <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold bg-success-soft text-success">
                        {fillLabel}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right hidden md:table-cell">
                      <span className="text-sm text-ink-secondary">{relativeDate(form.fillStatusAt || form.updatedAt)}</span>
                    </td>
                    <td className="py-3 pl-6 pr-3 text-left" onClick={(event) => event.stopPropagation()}>
                      <DeleteFormButton
                        form={form}
                        busy={Boolean(openingPathname)}
                        onDeleted={(deleted) => {
                          setForms((prev) => prev.filter((item) => item.pathname !== deleted.pathname))
                        }}
                        onError={setError}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
