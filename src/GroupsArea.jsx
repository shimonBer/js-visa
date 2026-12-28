/**
 * GroupsArea — "קבוצות נוסעים" tab.
 * Shows a list of all traveller groups and a detail view for each.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Fuse from 'fuse.js'
import { listFormBlobsFromApi, fetchFormBlobPayload, renameGroup } from './lib/formBlob.js'
import { DeleteFormButton, GroupNameEditor } from './GroupActions.jsx'
import { can } from './lib/auth.js'
import { buildFormRows, membersOfGroup } from './lib/leadGroups.js'
import { compareFormsByLastModifiedDesc, formLastModifiedMs } from '../lib/formTimestamps.js'
import { resolveShownFillStatus } from '../lib/applicantFillStatus.js'
import { groupAutofillTargets, translateFormOnly } from './lib/groupAutofill.js'
import ErrorNotice from './ErrorNotice.jsx'
import { MondayText } from './MondayLogo.jsx'
import PerformingAgentTag, { groupAgentLabel } from './PerformingAgentTag.jsx'
import { hebrewAgo } from './lib/relativeTime.js'

function relativeTime(iso) {
  if (!iso) return ''
  const raw = String(iso).trim()
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw)
  const date = new Date(dateOnly ? `${raw}T00:00:00+03:00` : raw)
  if (Number.isNaN(date.getTime())) return ''
  const diff = Date.now() - date.getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'עכשיו'
  if (mins < 60) return hebrewAgo(mins, 'minute')
  const hours = Math.floor(mins / 60)
  if (hours < 24) return hebrewAgo(hours, 'hour')
  return hebrewAgo(Math.floor(hours / 24), 'day')
}

function memberStatus(form) {
  const fill = resolveShownFillStatus(form)
  if (fill === 'finished_success' || fill === 'sent_to_monday') return { text: 'הושלם', tone: 'bg-success-soft text-success' }
  if (fill === 'submitted_for_autofill' || fill === 'querying_request' || fill === 'starting_request') return { text: 'במילוי רשמי', tone: 'bg-indigo-50 text-indigo-800' }
  if (fill === 'finished_failure') return { text: 'נכשל', tone: 'bg-danger-soft text-danger' }
  if (form?.translationRunning) return { text: 'בתרגום', tone: 'bg-blue-50 text-blue-800' }
  if (form?.isComplete) return { text: 'מוכן לתרגום', tone: 'bg-brand-soft text-brand-dark' }
  const miss = form?.missingCount ?? 0
  return { text: miss > 0 ? `חסרים ${miss} שדות` : 'ממתין למידע', tone: 'bg-amber-50 text-amber-800' }
}

// ── Group detail view ─────────────────────────────────────────────────────────

function GroupDetail({ groupKey, forms, onOpenForm, onBack, onSaveBeforeLeave, onRenameGroup, onFormDeleted, onError }) {
  const members = useMemo(() => membersOfGroup(groupKey, forms), [groupKey, forms])
  const shell = members.find((m) => m?.familyShell)
  const people = members.filter((m) => !m?.familyShell)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [translating, setTranslating] = useState(false)
  const [openingPathname, setOpeningPathname] = useState('')

  const parent = members.find((member) => member.formId === groupKey)
  const groupName = parent?.groupName || shell?.displayName || people.map((p) => p.displayName?.split(' ').pop()).filter(Boolean)[0] || 'קבוצת נוסעים'
  const lastUpdate = Math.max(0, ...members.map(formLastModifiedMs))
  const readyForTranslation = groupAutofillTargets(members)
  const linkedMonday = shell?.mondayItemUrl || people[0]?.mondayParentItemUrl || people[0]?.mondayItemUrl || ''

  const handleOpenMember = useCallback(async (pathname) => {
    if (typeof onSaveBeforeLeave === 'function') {
      const ok = await onSaveBeforeLeave()
      if (!ok) return
    }
    setOpeningPathname(pathname)
    try {
      const { payload } = await fetchFormBlobPayload(pathname)
      onOpenForm(pathname, payload)
    } catch (e) {
      setError(e?.message || 'טעינת הטופס נכשלה')
    } finally {
      setOpeningPathname('')
    }
  }, [onOpenForm, onSaveBeforeLeave])

  const handleTranslateAll = useCallback(async () => {
    if (!readyForTranslation.length || translating) return
    if (typeof onSaveBeforeLeave === 'function') {
      const ok = await onSaveBeforeLeave()
      if (!ok) return
    }
    setTranslating(true)
    setError('')
    setNotice('')
    const done = []
    const failed = []
    try {
      for (const member of readyForTranslation) {
        const label = member.displayName || 'טופס'
        try {
          const result = await translateFormOnly(member)
          if (!result?.queued) done.push(label)
        } catch (e) {
          failed.push(`${label}: ${e?.message || 'שגיאה'}`)
        }
      }
    } finally {
      setTranslating(false)
    }
    if (done.length) setNotice(`התרגום הסתיים: ${done.join(', ')}. יש לבדוק לפני המשך.`)
    if (failed.length) setError(failed.join(' · '))
  }, [readyForTranslation, translating, onSaveBeforeLeave])

  return (
    <div className="flex h-full flex-col">
      <ErrorNotice message={error} onClose={() => setError('')} />

      {/* Header */}
      <div className="shrink-0 border-b border-line bg-surface px-6 py-4">
        <div className="mb-1 flex items-center gap-2 text-sm text-ink-secondary">
          <button type="button" onClick={onBack} className="hover:text-brand hover:underline">
            קבוצות נוסעים
          </button>
          <span aria-hidden>›</span>
          <span className="font-medium text-ink">{groupName}</span>
        </div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-ink">
              <GroupNameEditor
                name={groupName}
                canRename={can('groupUpdate')}
                onSave={(name) => onRenameGroup(groupKey, name)}
                className="text-xl font-bold text-ink"
              />
            </h2>
            <p className="mt-0.5 text-sm text-ink-secondary">
              {people.length} {people.length === 1 ? 'מבקש' : 'מבקשים'}
              {lastUpdate ? ` · עודכן ${relativeTime(new Date(lastUpdate).toISOString())}` : ''}
            </p>
            {linkedMonday && (
              <a href={String(linkedMonday)} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-brand hover:underline">
                <MondayText logoSize={11}>כרטיס Monday</MondayText>
              </a>
            )}
          </div>
          {readyForTranslation.length > 0 && (
            <button
              type="button"
              disabled={translating}
              onClick={handleTranslateAll}
              className="shrink-0 rounded-xl bg-brand px-6 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-40"
            >
              {translating ? 'מתרגם…' : `תרגום ${readyForTranslation.length} שאלונים`}
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-6 py-2 text-sm text-amber-900">
          <div className="flex justify-between gap-2">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} className="text-xs font-semibold hover:underline shrink-0">סגירה</button>
          </div>
        </div>
      )}

      {/* Members table */}
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-surface border-b border-line">
            <tr>
              <th className="py-2.5 px-6 text-right font-semibold text-ink-secondary text-xs">מבקש</th>
              <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs">מצב הבקשה</th>
              <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs hidden md:table-cell">מה דורש טיפול</th>
              <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs">מקור</th>
              <th className="py-2.5 pl-6 pr-3 text-left font-semibold text-ink-secondary text-xs"> </th>
            </tr>
          </thead>
          <tbody>
            {people.sort(compareFormsByLastModifiedDesc).map((member) => {
              const { text, tone } = memberStatus(member)
              const isOpening = openingPathname === member.pathname
              const issue = member.isComplete ? 'כל הפרטים אושרו' : member.missingCount > 0 ? `${member.missingCount} שדות חסרים` : 'ממתין למידע'
              const source = member.mondayItemId ? 'Subitem' : 'ידני'

              return (
                <tr
                  key={member.pathname}
                  onClick={() => { if (!openingPathname) void handleOpenMember(member.pathname) }}
                  className="cursor-pointer border-t border-line hover:bg-slate-50 transition-colors"
                >
                  <td className="py-3 px-6 text-right">
                    <span className="font-semibold text-ink">{member.displayName}</span>
                    {isOpening && <span className="mr-2 text-xs text-slate-400">טוען…</span>}
                  </td>
                  <td className="py-3 px-3 text-right">
                    <div className="flex flex-col items-start gap-1">
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{text}</span>
                      <PerformingAgentTag email={member.performingAgentEmail} label={member.performingAgentLabel} compact />
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right hidden md:table-cell">
                    <span className="text-sm text-ink-secondary">{issue}</span>
                  </td>
                  <td className="py-3 px-3 text-right">
                    <span className="text-xs text-ink-secondary">{source}</span>
                  </td>
                  <td className="py-3 pl-6 pr-3 text-left" onClick={(event) => event.stopPropagation()}>
                    <DeleteFormButton
                      form={member}
                      busy={Boolean(openingPathname)}
                      onDeleted={onFormDeleted}
                      onError={onError}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>

        {people.length === 0 && (
          <div className="flex items-center justify-center py-20">
            <p className="text-sm text-ink-secondary">אין מבקשים בקבוצה זו</p>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Groups list view ──────────────────────────────────────────────────────────

export default function GroupsArea({ onOpenForm, onSaveBeforeLeave, initialGroupKey = null }) {
  const [forms, setForms] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedGroupKey, setSelectedGroupKey] = useState(initialGroupKey)

  useEffect(() => {
    if (initialGroupKey) setSelectedGroupKey(initialGroupKey)
  }, [initialGroupKey])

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
          setError(e?.message || 'לא ניתן לטעון קבוצות')
          setForms([])
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    function refresh() {
      listFormBlobsFromApi().then((d) => { if (d.forms) setForms(d.forms) }).catch(() => {})
    }
    window.addEventListener('ds160-forms-changed', refresh)
    return () => window.removeEventListener('ds160-forms-changed', refresh)
  }, [])

  const groupRows = useMemo(() => {
    const rows = buildFormRows(forms)
    return rows.filter((r) => r.type === 'group').sort((a, b) => {
      const aMs = Math.max(0, ...a.members.map(formLastModifiedMs))
      const bMs = Math.max(0, ...b.members.map(formLastModifiedMs))
      return bMs - aMs
    })
  }, [forms])

  const fuse = useMemo(() => new Fuse(groupRows, {
    keys: ['familyName', 'surname'],
    threshold: 0.4,
    ignoreLocation: true,
  }), [groupRows])

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim()
    if (!q) return groupRows
    return fuse.search(q).map((r) => r.item)
  }, [searchQuery, groupRows, fuse])

  async function renameGroupById(parentId, name) {
    try {
      await renameGroup(parentId, name)
      setForms((prev) => prev.map((form) => (
        form.formId === parentId ? { ...form, groupName: name } : form
      )))
    } catch (e) {
      setError(e?.message || 'שינוי השם נכשל')
      throw e
    }
  }

  function removeForm(form) {
    setForms((prev) => prev.filter((item) => item.pathname !== form.pathname))
    window.dispatchEvent(new CustomEvent('ds160-forms-changed'))
  }

  if (selectedGroupKey) {
    return (
      <GroupDetail
        groupKey={selectedGroupKey}
        forms={forms}
        onOpenForm={onOpenForm}
        onBack={() => setSelectedGroupKey(null)}
        onSaveBeforeLeave={onSaveBeforeLeave}
        onRenameGroup={renameGroupById}
        onFormDeleted={removeForm}
        onError={setError}
      />
    )
  }

  return (
    <div dir="rtl" className="flex h-full min-h-0 flex-col bg-surface font-sans text-right">
      <ErrorNotice message={error} onClose={() => setError('')} />

      <div className="shrink-0 border-b border-line bg-surface px-6 py-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold text-ink">קבוצות נוסעים</h1>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-sm text-ink-secondary">{filteredRows.length}</span>
        </div>
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="חיפוש לפי שם קבוצה…"
          className="w-full min-h-10 rounded-xl border border-line bg-white px-3 py-2 text-right text-sm focus:border-brand focus:ring-2 focus:ring-brand/20"
          disabled={loading}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
        {loading && (
          <div className="flex items-center justify-center py-20">
            <span className="text-sm text-ink-secondary">טוען קבוצות…</span>
          </div>
        )}
        {!loading && filteredRows.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 gap-2">
            <p className="text-sm text-ink-secondary">
              {searchQuery.trim() ? 'לא נמצאו קבוצות' : 'עדיין אין קבוצות נוסעים'}
            </p>
          </div>
        )}
        {!loading && filteredRows.length > 0 && (
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-surface border-b border-line">
              <tr>
                <th className="py-2.5 px-6 text-right font-semibold text-ink-secondary text-xs">שם הקבוצה</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs">מבקשים</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs hidden md:table-cell">סיכום</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs hidden md:table-cell">עדכון</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => {
                const people = row.members.filter((m) => !m?.familyShell)
                const name = row.familyName || row.surname || 'קבוצת נוסעים'
                const lastUpdate = Math.max(0, ...row.members.map(formLastModifiedMs))
                const done = people.filter((m) => { const f = resolveShownFillStatus(m); return f === 'finished_success' || f === 'sent_to_monday' }).length
                const summary = done === people.length ? 'כל הבקשות הושלמו' : `${people.length - done} פעילות · ${done} הושלמו`

                return (
                  <tr key={row.key} className="border-t border-line hover:bg-slate-50 transition-colors cursor-pointer" onClick={() => setSelectedGroupKey(row.parentId)}>
                    <td className="py-3 px-6 text-right">
                      <GroupNameEditor
                        name={name}
                        canRename={can('groupUpdate')}
                        onSave={(next) => renameGroupById(row.parentId, next)}
                        className="font-semibold text-ink"
                      />
                      <div className="mt-1"><PerformingAgentTag {...groupAgentLabel(people)} compact /></div>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-ink-secondary">{people.length}</span>
                    </td>
                    <td className="py-3 px-3 text-right hidden md:table-cell">
                      <span className="text-sm text-ink-secondary">{summary}</span>
                    </td>
                    <td className="py-3 px-3 text-right hidden md:table-cell">
                      <span className="text-sm text-ink-secondary">{lastUpdate ? relativeTime(new Date(lastUpdate).toISOString()) : ''}</span>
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
