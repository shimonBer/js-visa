/**
 * WorkQueue — full-width work queue table.
 * Replaces the narrow FormLanding sidebar when no form is open.
 * Shows individual applicants and traveller-groups with expand/collapse.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Fuse from 'fuse.js'
import ErrorNotice from './ErrorNotice.jsx'
import { listFormBlobsFromApi, fetchFormBlobPayload, fetchPipelineStatuses } from './lib/formBlob.js'
import { groupAutofillTargets, translateFormOnly } from './lib/groupAutofill.js'
import { buildFormRows, assignGroupTab, membersOfGroup, groupKeyFor } from './lib/leadGroups.js'
import { compareFormsByLastModifiedDesc, formLastModifiedMs } from '../lib/formTimestamps.js'
import { resolveShownFillStatus } from '../lib/applicantFillStatus.js'
import { MondayText } from './MondayLogo.jsx'
import { authHeaders } from './lib/auth.js'

// ── Helpers ──────────────────────────────────────────────────────────────────

function relativeTime(iso) {
  if (!iso) return ''
  const raw = String(iso).trim()
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw)
  const date = new Date(dateOnly ? `${raw}T00:00:00+03:00` : raw)
  if (Number.isNaN(date.getTime())) return ''
  const diff = Date.now() - date.getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'עכשיו'
  if (mins < 60) return `${mins} דקות לפני`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} שעות לפני`
  const days = Math.floor(hours / 24)
  if (days < 7) return `לפני ${days} ימים`
  return new Intl.DateTimeFormat('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem' }).format(date)
}

function shortId(id) {
  return id ? String(id).slice(-6).toUpperCase() : ''
}

/** Work tab category for a single non-shell form. */
function formWorkCategory(form) {
  if (form?.familyShell) return null
  const fill = resolveShownFillStatus(form)
  if (fill === 'finished_success' || fill === 'sent_to_monday') return 'done'
  if (fill === 'submitted_for_autofill' || fill === 'querying_request' || fill === 'starting_request') return 'in-fill'
  if (fill === 'finished_failure') return 'needs-review'
  if (form?.translationRunning) return 'in-translation'
  if (form?.isComplete === true) return 'ready-for-translation'
  return 'needs-info'
}

/** Derives what needs attention for a single form row. */
function formIssueText(form) {
  if (form?.familyShell) return ''
  const fill = resolveShownFillStatus(form)
  if (fill === 'finished_failure') return form.fillDetail || 'המילוי הרשמי נכשל'
  if (form?.translationRunning) return 'התרגום רץ ברקע'
  if (form?.missingCount > 0) return `${form.missingCount === 1 ? 'שדה אחד חסר' : `${form.missingCount} שדות חסרים`}`
  if (form?.isComplete === true) return 'כל הפרטים אושרו'
  if (!fill || fill === 'draft') return 'ממתין להשלמת פרטים'
  return ''
}

/** Primary action label for a single form row. */
function primaryActionLabel(form) {
  const fill = resolveShownFillStatus(form)
  if (fill === 'finished_failure') return 'לבדיקת הכישלון'
  if (form?.translationRunning) return 'בדיקת תרגום'
  if (!form?.isComplete) return 'השלמת פרטים'
  return 'פתיחת שאלון'
}

/** Summary text for a group row (shown when collapsed). */
function groupSummary(members) {
  const people = (members || []).filter((m) => !m?.familyShell)
  const counts = { 'ready-for-translation': 0, 'in-translation': 0, 'needs-info': 0, 'needs-review': 0, 'in-fill': 0, done: 0 }
  for (const m of people) {
    const cat = formWorkCategory(m)
    if (cat && counts[cat] !== undefined) counts[cat]++
  }
  const total = people.length
  const parts = []
  if (counts['ready-for-translation'] > 0) parts.push(`${counts['ready-for-translation']} מתוך ${total} מוכנים לתרגום`)
  if (counts['in-translation'] > 0) parts.push(`${counts['in-translation']} בבדיקת תרגום`)
  if (counts['needs-info'] > 0) parts.push(`${counts['needs-info']} ממתינים למידע`)
  if (counts['needs-review'] > 0) parts.push(`${counts['needs-review']} דורשים בדיקה`)
  if (counts['in-fill'] > 0) parts.push(`${counts['in-fill']} במילוי רשמי`)
  if (!parts.length && counts.done === total) return 'כל הבקשות הושלמו'
  return parts.slice(0, 3).join(' · ')
}

const WORK_TABS = [
  { id: 'all', label: 'כל הפעילות' },
  { id: 'needs-info', label: 'ממתינות למבקש' },
  { id: 'needs-review', label: 'דורשות בדיקה' },
  { id: 'ready-for-translation', label: 'מוכנות לתרגום' },
  { id: 'in-translation', label: 'בבדיקת תרגום' },
  { id: 'in-fill', label: 'מוכנות למילוי רשמי' },
]

// ── Component ─────────────────────────────────────────────────────────────────

const PAGE_SIZE = 15

export default function WorkQueue({
  onOpenForm,
  onNewForm,
  onOpenGroup,
  selectedPathname = null,
  onSaveBeforeLeave,
}) {
  const [forms, setForms] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [activeTab, setActiveTab] = useState('all')
  const [expandedGroups, setExpandedGroups] = useState(new Set())
  const [currentPage, setCurrentPage] = useState(1)
  const [openingPathname, setOpeningPathname] = useState('')
  const [translatingGroup, setTranslatingGroup] = useState('')
  const [guestPanels, setGuestPanels] = useState({})

  // ── Data loading ────────────────────────────────────────────────────────────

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
          setError(e?.message || 'לא ניתן לטעון רשימת בקשות')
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
      listFormBlobsFromApi().then((data) => { if (data.forms) setForms(data.forms) }).catch(() => {})
    }
    window.addEventListener('ds160-forms-changed', refresh)
    return () => window.removeEventListener('ds160-forms-changed', refresh)
  }, [])

  useEffect(() => {
    let cancelled = false
    async function refreshPipeline() {
      try {
        const data = await fetchPipelineStatuses()
        if (cancelled || !data?.statuses) return
        setForms((prev) => prev.map((form) => {
          const row = data.statuses[form.pathname]
          if (!row?.fillStatus && !row?.i94Status && row?.translationRunning !== true) return form
          const sameFill = form.fillStatus === row.fillStatus && form.fillStatusAt === row.fillStatusAt
          const sameI94 = (form.i94Status || '') === (row.i94Status || '')
          const sameTranslation = Boolean(form.translationRunning) === (row.translationRunning === true)
          if (sameFill && sameI94 && sameTranslation) return form
          return { ...form, fillStatus: row.fillStatus, fillStatusAt: row.fillStatusAt, fillDetail: row.fillDetail || '', i94Status: row.i94Status || '', translationRunning: row.translationRunning === true }
        }))
      } catch { /* keep last list */ }
    }
    const timer = setInterval(refreshPipeline, 10000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [])

  // ── Filtering & building rows ──────────────────────────────────────────────

  const activeForms = useMemo(() => forms.filter((f) => !f?.familyShell || forms.some((c) => c.parentId === f.formId)), [forms])

  const fuse = useMemo(() => new Fuse(activeForms, {
    keys: ['displayName', 'formId', 'mondayItemId', 'phoneNumber'],
    threshold: 0.35,
    ignoreLocation: true,
  }), [activeForms])

  const searchedForms = useMemo(() => {
    const q = searchQuery.trim()
    if (!q) return activeForms
    // Normalize phone queries
    const matched = fuse.search(q).map((r) => r.item)
    // Also include group siblings of matched members
    const paths = new Set(matched.map((f) => f.pathname))
    const keys = new Set()
    for (const f of matched) {
      const key = groupKeyFor(f, activeForms)
      if (key) keys.add(key)
    }
    return activeForms.filter((f) => {
      const key = groupKeyFor(f, activeForms)
      return paths.has(f.pathname) || (key && keys.has(key))
    })
  }, [searchQuery, activeForms, fuse])

  const tabFilteredForms = useMemo(() => {
    if (activeTab === 'all') return searchedForms
    return searchedForms.filter((f) => {
      if (f.familyShell) {
        // Show shell if any child matches the tab
        const childKey = String(f.formId || '').trim()
        const children = searchedForms.filter((c) => String(c.parentId || '').trim() === childKey)
        return children.some((c) => formWorkCategory(c) === activeTab)
      }
      return formWorkCategory(f) === activeTab
    })
  }, [activeTab, searchedForms])

  const rows = useMemo(() => {
    const built = buildFormRows(tabFilteredForms)
    return built.sort((a, b) => {
      const aMs = a.type === 'group' ? Math.max(0, ...a.members.map(formLastModifiedMs)) : formLastModifiedMs(a.form)
      const bMs = b.type === 'group' ? Math.max(0, ...b.members.map(formLastModifiedMs)) : formLastModifiedMs(b.form)
      return bMs - aMs
    })
  }, [tabFilteredForms])

  // Case count = number of rows; applicant count = all non-shell individuals
  const totalCases = rows.length
  const totalApplicants = useMemo(() => {
    return tabFilteredForms.filter((f) => !f.familyShell).length
  }, [tabFilteredForms])

  // Tab counts (over all searchedForms)
  const tabCounts = useMemo(() => {
    const counts = {}
    for (const tab of WORK_TABS) {
      if (tab.id === 'all') { counts.all = searchedForms.filter((f) => !f.familyShell).length; continue }
      counts[tab.id] = searchedForms.filter((f) => !f.familyShell && formWorkCategory(f) === tab.id).length
    }
    return counts
  }, [searchedForms])

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const pagedRows = rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  useEffect(() => { setCurrentPage(1) }, [activeTab, searchQuery])

  // ── Actions ─────────────────────────────────────────────────────────────────

  const handleOpenForm = useCallback(async (pathname) => {
    if (pathname === selectedPathname) return
    if (typeof onSaveBeforeLeave === 'function') {
      const ok = await onSaveBeforeLeave()
      if (!ok) return
    }
    setError('')
    setOpeningPathname(pathname)
    try {
      const { payload } = await fetchFormBlobPayload(pathname)
      onOpenForm(pathname, payload)
    } catch (e) {
      setError(e?.message || 'טעינת הטופס נכשלה')
    } finally {
      setOpeningPathname('')
    }
  }, [selectedPathname, onOpenForm, onSaveBeforeLeave])

  const handleNewForm = useCallback(async () => {
    if (typeof onSaveBeforeLeave === 'function') {
      const ok = await onSaveBeforeLeave()
      if (!ok) return
    }
    onNewForm()
  }, [onSaveBeforeLeave, onNewForm])

  const handleTranslateGroup = useCallback(async (row) => {
    const targets = groupAutofillTargets(row.members)
    if (!targets.length || translatingGroup) return
    if (typeof onSaveBeforeLeave === 'function') {
      const ok = await onSaveBeforeLeave()
      if (!ok) return
    }
    setError('')
    setNotice('')
    setTranslatingGroup(row.key)
    const queued = []
    const done = []
    const failed = []
    try {
      for (const member of targets) {
        const label = member.displayName || 'טופס'
        setNotice(`מתרגם את ${label}…`)
        try {
          const result = await translateFormOnly(member)
          if (result?.queued) { queued.push(label); continue }
          done.push(label)
          // Refresh this form's status
          setForms((prev) => prev.map((f) => f.pathname === member.pathname ? { ...f, translationRunning: false } : f))
        } catch (e) {
          failed.push(`${label}: ${e?.message || 'התרגום נכשל'}`)
        }
      }
    } finally {
      setTranslatingGroup('')
    }
    const notices = []
    if (done.length) notices.push(`התרגום הסתיים: ${done.join(', ')}. יש לבדוק לפני המשך למילוי רשמי.`)
    if (queued.length) notices.push(`תור תרגום: ${queued.join(', ')}.`)
    setNotice(notices.join(' '))
    if (failed.length) setError(failed.join(' · '))
  }, [translatingGroup, onSaveBeforeLeave])

  const handleGenerateGuestLink = useCallback(async (f) => {
    setGuestPanels((prev) => ({ ...prev, [f.pathname]: { loading: true, link: '', error: '' } }))
    try {
      const res = await fetch('/api/guest-form?action=generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ pathname: f.pathname }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'שגיאה')
      setGuestPanels((prev) => ({ ...prev, [f.pathname]: { loading: false, link: json.guestLink, error: '' } }))
    } catch (e) {
      setGuestPanels((prev) => ({ ...prev, [f.pathname]: { loading: false, link: '', error: e?.message || 'שגיאה' } }))
    }
  }, [])

  const toggleGroup = useCallback((key) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const busy = !!openingPathname || !!translatingGroup

  // ── Rendering helpers ───────────────────────────────────────────────────────

  function StatusTag({ form }) {
    const fill = resolveShownFillStatus(form)
    const cat = formWorkCategory(form)
    const labels = {
      'needs-info': ['bg-amber-50 text-amber-800', 'ממתין למידע'],
      'needs-review': ['bg-danger-soft text-danger', 'דורש בדיקה'],
      'ready-for-translation': ['bg-brand-soft text-brand-dark', 'מוכן לתרגום'],
      'in-translation': ['bg-blue-50 text-blue-800', 'בתרגום'],
      'in-fill': ['bg-indigo-50 text-indigo-800', 'במילוי רשמי'],
      done: ['bg-success-soft text-success', 'הושלם'],
    }
    const [tone, text] = labels[cat] || ['bg-slate-100 text-slate-600', fill || 'לא ידוע']
    return (
      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>
        {text}
      </span>
    )
  }

  function ApplicantRow({ form, inGroup = false }) {
    const isSelected = form.pathname === selectedPathname
    const isOpening = openingPathname === form.pathname
    const issue = formIssueText(form)
    const action = primaryActionLabel(form)
    const panel = guestPanels[form.pathname]
    const lastUpdate = form.updatedAt || form.createdAt || ''
    const linkedMonday = Boolean(String(form.mondayItemId || '').trim())
    const fid = shortId(form.formId)

    return (
      <>
        <tr
          className={`group/row transition-colors ${isSelected ? 'bg-brand-soft' : 'hover:bg-slate-50'} ${inGroup ? 'border-t border-line/50' : 'border-t border-line'}`}
        >
          {/* Name + ID */}
          <td className={`py-3 ${inGroup ? 'pl-4 pr-10' : 'px-4'} text-right`}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { void handleOpenForm(form.pathname) }}
                disabled={busy}
                className="min-w-0 text-right font-semibold text-ink hover:text-brand hover:underline disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="block truncate max-w-[180px]">{form.displayName}</span>
              </button>
              {fid && <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">JV{fid}</span>}
              {isOpening && <span className="text-xs text-slate-400">טוען…</span>}
            </div>
          </td>

          {/* Status */}
          <td className="py-3 px-3 text-right">
            <StatusTag form={form} />
          </td>

          {/* Issue */}
          <td className="py-3 px-3 text-right hidden lg:table-cell">
            <span className="text-sm text-ink-secondary line-clamp-1">{issue}</span>
          </td>

          {/* Last update */}
          <td className="py-3 px-3 text-right hidden md:table-cell">
            <span className="text-sm text-ink-secondary whitespace-nowrap">{relativeTime(lastUpdate)}</span>
          </td>

          {/* Action */}
          <td className="py-3 px-3 text-left">
            <div className="flex items-center gap-1 justify-end">
              <button
                type="button"
                onClick={() => { void handleOpenForm(form.pathname) }}
                disabled={busy}
                className="shrink-0 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-40 whitespace-nowrap"
              >
                {action}
              </button>
              {linkedMonday && (
                <a
                  href={String(form.mondayItemUrl || '')}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 rounded-lg border border-line px-2 py-1.5 text-xs text-ink-secondary hover:bg-slate-50"
                  title="כרטיס Monday"
                >
                  <MondayText logoSize={11}>M</MondayText>
                </a>
              )}
              {!form.isComplete && (
                <button
                  type="button"
                  disabled={busy || panel?.loading}
                  onClick={() => { void handleGenerateGuestLink(form) }}
                  className="shrink-0 rounded-lg border border-line px-2 py-1.5 text-xs text-ink-secondary hover:bg-slate-50 disabled:opacity-40"
                  title="קישור למבקש"
                >
                  🔗
                </button>
              )}
            </div>
          </td>
        </tr>
        {/* Guest link panel */}
        {panel?.link && (
          <tr>
            <td colSpan={5} className="pb-2 px-4">
              <div className="flex items-center gap-2 rounded-lg border border-brand/20 bg-brand-soft px-3 py-2 text-sm">
                <span className="text-xs font-medium text-brand-dark shrink-0">קישור למבקש:</span>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-600 ltr" dir="ltr">{panel.link}</span>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(panel.link).catch(() => window.prompt('', panel.link))}
                  className="shrink-0 rounded bg-brand px-2 py-0.5 text-xs font-semibold text-white"
                >העתק</button>
              </div>
            </td>
          </tr>
        )}
      </>
    )
  }

  function GroupRow({ row }) {
    const isExpanded = expandedGroups.has(row.key)
    const people = row.members.filter((m) => !m?.familyShell)
    const readyCount = groupAutofillTargets(row.members).length
    const summary = groupSummary(row.members)
    const lastUpdate = Math.max(0, ...row.members.map(formLastModifiedMs))
    const groupName = row.familyName || row.surname
      ? `${row.familyName || row.surname}`
      : 'קבוצת נוסעים'

    return (
      <>
        <tr className="border-t border-line bg-slate-50/60 hover:bg-slate-100/60 transition-colors">
          {/* Group name + toggle */}
          <td className="py-3 px-4 text-right" colSpan={1}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleGroup(row.key)}
                aria-expanded={isExpanded}
                className="flex items-center gap-1.5 min-w-0"
              >
                <span className={`text-ink-secondary transition-transform ${isExpanded ? '' : '-rotate-90'}`} aria-hidden>▾</span>
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-white" aria-hidden>👥</span>
                <span className="font-semibold text-ink truncate max-w-[160px]">{groupName}</span>
              </button>
              <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-xs text-ink-secondary">
                {people.length} נוסעים
              </span>
              {typeof onOpenGroup === 'function' && (
                <button
                  type="button"
                  onClick={() => onOpenGroup(row.parentId)}
                  className="shrink-0 text-xs text-brand hover:underline hidden sm:inline"
                >
                  פתיחת קבוצה
                </button>
              )}
            </div>
          </td>

          {/* Summary */}
          <td className="py-3 px-3 text-right" colSpan={2}>
            <span className="text-sm text-ink-secondary hidden md:inline">{summary}</span>
          </td>

          {/* Last update */}
          <td className="py-3 px-3 text-right hidden md:table-cell">
            <span className="text-sm text-ink-secondary">{lastUpdate ? relativeTime(new Date(lastUpdate).toISOString()) : ''}</span>
          </td>

          {/* Actions */}
          <td className="py-3 px-3 text-left">
            <div className="flex items-center gap-1 justify-end">
              {readyCount > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => { void handleTranslateGroup(row) }}
                  title={`תרגם ${readyCount} שאלונים מוכנים`}
                  className="shrink-0 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-40 whitespace-nowrap"
                >
                  {translatingGroup === row.key ? 'מתרגם…' : `תרגום (${readyCount})`}
                </button>
              )}
              {typeof onOpenGroup === 'function' && (
                <button
                  type="button"
                  onClick={() => onOpenGroup(row.parentId)}
                  className="shrink-0 rounded-lg border border-line px-2 py-1.5 text-xs text-ink-secondary hover:bg-slate-50 sm:hidden"
                >
                  פתיחה
                </button>
              )}
            </div>
          </td>
        </tr>

        {/* Expanded members */}
        {isExpanded && row.members
          .filter((m) => !m?.familyShell)
          .sort(compareFormsByLastModifiedDesc)
          .map((member) => (
            <ApplicantRow key={member.pathname} form={member} inGroup />
          ))}
      </>
    )
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div dir="rtl" className="flex h-full min-h-0 flex-col bg-paper font-sans text-right">
      <ErrorNotice message={error} onClose={() => setError('')} />

      {/* Header: title + new button */}
      <div className="shrink-0 border-b border-line bg-surface px-4 pt-4 pb-0">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-ink">בקשות</h1>
            {!loading && (
              <p className="mt-0.5 text-sm text-ink-secondary">
                {totalCases} {totalCases === 1 ? 'תיק' : 'תיקים'} · {totalApplicants} {totalApplicants === 1 ? 'מבקש' : 'מבקשים'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleNewForm}
            disabled={busy}
            className="shrink-0 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-40"
          >
            + בקשה חדשה
          </button>
        </div>

        {/* Search */}
        <div className="mb-3">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="חיפוש לפי שם, קבוצה, מזהה תיק או טלפון…"
            className="w-full min-h-10 rounded-xl border border-line bg-white px-3 py-2 text-right text-sm focus:border-brand focus:ring-2 focus:ring-brand/20"
            disabled={loading}
          />
        </div>

        {/* Work tabs */}
        <div className="flex gap-0 overflow-x-auto -mb-px">
          {WORK_TABS.map((tab) => {
            const count = tabCounts[tab.id] ?? 0
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-brand text-brand'
                    : 'border-transparent text-ink-secondary hover:text-ink hover:border-line'
                }`}
              >
                {tab.label}
                {count > 0 && (
                  <span className={`mr-1.5 rounded-full px-1.5 py-0.5 text-xs ${active ? 'bg-brand-soft text-brand' : 'bg-slate-100 text-slate-500'}`}>
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* Notice */}
      {notice && (
        <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900" role="status">
          <div className="flex items-center justify-between gap-2">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} className="text-xs font-semibold hover:underline shrink-0">סגירה</button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
        {loading && (
          <div className="flex items-center justify-center py-20">
            <div className="text-sm text-ink-secondary">טוען בקשות…</div>
          </div>
        )}

        {!loading && forms.length === 0 && !error && (
          <div className="flex flex-col items-center justify-center py-20 gap-3">
            <p className="text-base font-semibold text-ink">עדיין אין בקשות</p>
            <p className="text-sm text-ink-secondary">ניתן ליצור בקשה ידנית או לחבר ל-Monday</p>
            <button
              type="button"
              onClick={handleNewForm}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark"
            >
              + בקשה חדשה
            </button>
          </div>
        )}

        {!loading && forms.length > 0 && rows.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 gap-2">
            <p className="text-sm text-ink-secondary">
              {searchQuery.trim() ? 'לא נמצאו תוצאות לחיפוש.' : `אין בקשות בלשונית "${WORK_TABS.find((t) => t.id === activeTab)?.label}".`}
            </p>
            {searchQuery.trim() && (
              <button type="button" onClick={() => setSearchQuery('')} className="text-sm text-brand hover:underline">
                נקה חיפוש
              </button>
            )}
          </div>
        )}

        {!loading && pagedRows.length > 0 && (
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-surface border-b border-line">
              <tr>
                <th className="py-2.5 px-4 text-right font-semibold text-ink-secondary text-xs uppercase tracking-wide">מבקש / קבוצה</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs uppercase tracking-wide">מצב</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs uppercase tracking-wide hidden lg:table-cell">דורש טיפול</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs uppercase tracking-wide hidden md:table-cell">עדכון</th>
                <th className="py-2.5 px-3 text-left font-semibold text-ink-secondary text-xs uppercase tracking-wide">פעולה</th>
              </tr>
            </thead>
            <tbody>
              {pagedRows.map((row) => {
                if (row.type === 'group') return <GroupRow key={row.key} row={row} />
                return <ApplicantRow key={row.form.pathname} form={row.form} />
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex shrink-0 items-center justify-between border-t border-line bg-surface px-4 py-2">
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={safePage === 1}
            className="rounded-lg border border-line px-3 py-1.5 text-xs text-ink-secondary hover:bg-slate-50 disabled:opacity-40"
          >
            הקודם
          </button>
          <span className="text-xs text-ink-secondary" dir="ltr">{safePage} / {totalPages}</span>
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={safePage === totalPages}
            className="rounded-lg border border-line px-3 py-1.5 text-xs text-ink-secondary hover:bg-slate-50 disabled:opacity-40"
          >
            הבא
          </button>
        </div>
      )}
    </div>
  )
}
