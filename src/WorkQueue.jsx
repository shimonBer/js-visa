/**
 * WorkQueue — full-width work queue table.
 * Replaces the narrow FormLanding sidebar when no form is open.
 * Shows individual applicants and traveller-groups with expand/collapse.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Fuse from 'fuse.js'
import ErrorNotice from './ErrorNotice.jsx'
import { listFormBlobsFromApi, fetchFormBlobPayload, fetchPipelineStatuses, renameGroup } from './lib/formBlob.js'
import { DeleteFormButton, GroupNameEditor } from './GroupActions.jsx'
import { groupAutofillTargets, translateFormOnly } from './lib/groupAutofill.js'
import { buildFormRows, groupKeyFor } from './lib/leadGroups.js'
import { compareFormsByLastModifiedDesc, formLastModifiedMs } from '../lib/formTimestamps.js'
import MondayLogo from './MondayLogo.jsx'
import PerformingAgentTag, { groupAgentLabel } from './PerformingAgentTag.jsx'
import { can, currentUserId } from './lib/auth.js'
import { authHeaders } from './lib/auth.js'
import { useFlowConfig } from './lib/useFlowConfig.js'
import { workStageIssue, workStageOf, workStageTabs, workStageTag } from './lib/workQueueStages.js'
import { hebrewAgo } from './lib/relativeTime.js'

// Temporary: hide assignment filters until there is enough volume and enough agent assignments.
// Flip to true to restore the row. Assignment data and permissions stay in place.
const SHOW_AGENT_ASSIGNMENT_FILTERS = false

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
  if (mins < 60) return hebrewAgo(mins, 'minute')
  const hours = Math.floor(mins / 60)
  if (hours < 24) return hebrewAgo(hours, 'hour')
  const days = Math.floor(hours / 24)
  if (days < 7) return hebrewAgo(days, 'day')
  return new Intl.DateTimeFormat('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem' }).format(date)
}

function shortId(id) {
  return id ? String(id).slice(-6).toUpperCase() : ''
}

const GROUP_SUMMARY_COPY = {
  filling: 'ממתינים למבקש',
  translation: 'מוכנים לתרגום',
  'ds-160': 'מוכנים למילוי DS-160',
  signup: 'מוכנים להרשמה',
}

/** Summary text for a group row. */
function groupSummary(members, stageOf) {
  const people = (members || []).filter((m) => !m?.familyShell)
  const counts = {}
  for (const m of people) {
    const { stage } = stageOf(m)
    counts[stage] = (counts[stage] || 0) + 1
  }
  if (counts.done === people.length) return 'כל הבקשות הושלמו'
  return Object.entries(GROUP_SUMMARY_COPY)
    .filter(([stage]) => counts[stage] > 0)
    .map(([stage, text]) => `${counts[stage]} ${text}`)
    .join(' · ')
}

const TAG_TONES = {
  waiting: 'bg-amber-50 text-amber-800',
  ready: 'bg-brand-soft text-brand-dark',
  live: 'bg-blue-50 text-blue-800',
  danger: 'bg-danger-soft text-danger',
  done: 'bg-success-soft text-success',
}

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
  const [agentFilter, setAgentFilter] = useState('all')
  const [expandedGroups, setExpandedGroups] = useState(new Set())
  const [currentPage, setCurrentPage] = useState(1)
  const [openingPathname, setOpeningPathname] = useState('')
  const [translatingGroup, setTranslatingGroup] = useState('')
  const [guestPanels, setGuestPanels] = useState({})
  const [copiedPathname, setCopiedPathname] = useState('')
  const { stages: flowConfig } = useFlowConfig()
  const workTabs = useMemo(() => [{ id: 'all', label: 'כל הפעילות' }, ...workStageTabs(flowConfig)], [flowConfig])
  const stageOf = useCallback((form) => workStageOf(form, flowConfig), [flowConfig])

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
          if (!row) return form
          const next = {
            fillStatus: row.fillStatus,
            fillStatusAt: row.fillStatusAt,
            fillDetail: row.fillDetail || '',
            i94Status: row.i94Status || '',
            signupStatus: row.signupStatus || '',
            signupDetail: row.signupDetail || '',
            translationRunning: row.translationRunning === true,
            hasTranslation: row.hasTranslation === true,
          }
          const same = Object.keys(next).every((key) => (form[key] ?? '') === (next[key] ?? ''))
          return same ? form : { ...form, ...next }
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

  const searching = searchQuery.trim() !== ''

  // Groups stay out of the activity list; a search that hits a group member brings its group in.
  const searchedForms = useMemo(() => {
    const q = searchQuery.trim()
    if (!q) return activeForms.filter((f) => !groupKeyFor(f, activeForms))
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

  const agentFilteredForms = useMemo(() => {
    const me = currentUserId()
    const filter = SHOW_AGENT_ASSIGNMENT_FILTERS ? agentFilter : 'all'
    if (filter === 'all') return searchedForms
    if (filter === 'mine') return searchedForms.filter((form) => form.performingAgentUserId === me)
    if (filter === 'none') return searchedForms.filter((form) => !form.performingAgentUserId)
    return searchedForms.filter((form) => form.performingAgentUserId === filter)
  }, [agentFilter, searchedForms])

  const tabFilteredForms = useMemo(() => {
    if (activeTab === 'all') return agentFilteredForms
    return agentFilteredForms.filter((f) => {
      if (f.familyShell) {
        // Show shell if any child matches the tab
        const childKey = String(f.formId || '').trim()
        const children = agentFilteredForms.filter((c) => String(c.parentId || '').trim() === childKey)
        return children.some((c) => stageOf(c).stage === activeTab)
      }
      return stageOf(f).stage === activeTab
    })
  }, [activeTab, agentFilteredForms, stageOf])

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
    const people = searchedForms.filter((f) => !f.familyShell)
    const counts = { all: people.length }
    for (const f of people) {
      const { stage } = stageOf(f)
      counts[stage] = (counts[stage] || 0) + 1
    }
    return counts
  }, [searchedForms, stageOf])

  useEffect(() => {
    if (!workTabs.some((tab) => tab.id === activeTab)) setActiveTab('all')
  }, [workTabs, activeTab])

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const pagedRows = rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  useEffect(() => { setCurrentPage(1) }, [activeTab, searchQuery])
  useEffect(() => { setExpandedGroups(new Set()) }, [searching])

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

  const handleClientFillLink = useCallback(async (f, e) => {
    e?.stopPropagation()
    const existing = guestPanels[f.pathname]?.link
    const copy = async (link) => {
      try { await navigator.clipboard.writeText(link) } catch { window.prompt('הקישור:', link) }
      setCopiedPathname(f.pathname)
      setTimeout(() => setCopiedPathname((p) => p === f.pathname ? '' : p), 2000)
    }
    if (existing) { void copy(existing); return }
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
      void copy(json.guestLink)
    } catch (err) {
      setGuestPanels((prev) => ({ ...prev, [f.pathname]: { loading: false, link: '', error: err?.message || 'שגיאה' } }))
    }
  }, [guestPanels])

  const handleRenameGroup = useCallback(async (parentId, name) => {
    try {
      await renameGroup(parentId, name)
      setForms((prev) => prev.map((form) => (
        form.formId === parentId ? { ...form, groupName: name } : form
      )))
    } catch (e) {
      setError(e?.message || 'שינוי השם נכשל')
      throw e
    }
  }, [])

  const handleFormDeleted = useCallback((form) => {
    setForms((prev) => prev.filter((item) => item.pathname !== form.pathname))
    window.dispatchEvent(new CustomEvent('ds160-forms-changed'))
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

  function StatusTag({ status }) {
    const { text, tone } = workStageTag(status)
    return (
      <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TAG_TONES[tone]}`}>
        {text}
      </span>
    )
  }

  function ApplicantRow({ form, inGroup = false }) {
    const isSelected = form.pathname === selectedPathname
    const isOpening = openingPathname === form.pathname
    const status = stageOf(form)
    const issue = workStageIssue(form, status)
    const panel = guestPanels[form.pathname]
    const lastUpdate = form.updatedAt || form.createdAt || ''
    const linkedMonday = Boolean(String(form.mondayItemId || '').trim())
    const fid = shortId(form.formId)

    const isCopied = copiedPathname === form.pathname

    return (
      <tr
        className={`cursor-pointer transition-colors ${isSelected ? 'bg-brand-soft' : 'hover:bg-slate-50'} ${inGroup ? 'border-t border-line/50' : 'border-t border-line'}`}
        onClick={() => { if (!busy) void handleOpenForm(form.pathname) }}
      >
        {/* Name + ID */}
        <td className={`py-3 ${inGroup ? 'pl-4 pr-12' : 'px-6'} text-right`}>
          <div className="flex items-center gap-2">
            <span className="min-w-0 font-semibold text-ink truncate max-w-[180px] group-hover/row:text-brand">
              {form.displayName}
            </span>
            {fid && <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">JV{fid}</span>}
            {isOpening && <span className="text-xs text-slate-400">טוען…</span>}
          </div>
        </td>

        {/* Status */}
        <td className="py-3 px-3 text-right">
          <div className="flex flex-col items-start gap-1">
            <StatusTag status={status} />
            <PerformingAgentTag email={form.performingAgentEmail} label={form.performingAgentLabel} compact />
          </div>
        </td>

        {/* Issue */}
        <td className="py-3 px-3 text-right hidden lg:table-cell">
          <span className="text-sm text-ink-secondary line-clamp-1">{issue}</span>
        </td>

        {/* Last update */}
        <td className="py-3 px-3 text-right hidden md:table-cell">
          <span className="text-sm text-ink-secondary whitespace-nowrap">{relativeTime(lastUpdate)}</span>
        </td>

        {/* Actions */}
        <td className="py-3 pl-6 pr-3 text-left" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-1 justify-end">
            {/* Client fill link — generate + copy in one step */}
            {!form.isComplete && (
              <button
                type="button"
                disabled={panel?.loading}
                onClick={(e) => { void handleClientFillLink(form, e) }}
                className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 whitespace-nowrap ${
                  isCopied
                    ? 'border-success/30 bg-success-soft text-success'
                    : 'border-line text-ink-secondary hover:bg-slate-50'
                }`}
              >
                {panel?.loading ? 'יוצר…' : isCopied ? '✓ הועתק' : 'מילוי טופס על ידי הלקוח'}
              </button>
            )}
            {/* Monday card link */}
            {linkedMonday && (
              <a
                href={String(form.mondayItemUrl || '')}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="shrink-0 rounded-lg border border-line p-1.5 text-ink-secondary hover:bg-slate-50"
                title="כרטיס Monday"
                aria-label="פתח כרטיס Monday"
              >
                <MondayLogo size={14} />
              </a>
            )}
            <DeleteFormButton
              form={form}
              busy={busy}
              onDeleted={handleFormDeleted}
              onError={(message) => setError(message)}
            />
          </div>
        </td>
      </tr>
    )
  }

  function GroupRow({ row }) {
    // A group only shows up for a search hit, so it opens expanded; the toggle collapses it.
    const isExpanded = searching ? !expandedGroups.has(row.key) : expandedGroups.has(row.key)
    const people = row.members.filter((m) => !m?.familyShell)
    const readyCount = groupAutofillTargets(row.members).length
    const summary = groupSummary(row.members, stageOf)
    const lastUpdate = Math.max(0, ...row.members.map(formLastModifiedMs))
    const groupName = row.familyName || row.surname
      ? `${row.familyName || row.surname}`
      : 'קבוצת נוסעים'

    return (
      <>
        <tr
          className="border-t border-line bg-slate-50/60 hover:bg-slate-100/60 transition-colors cursor-pointer"
          onClick={() => { if (typeof onOpenGroup === 'function') onOpenGroup(row.parentId) }}
        >
          {/* Group name + expand toggle */}
          <td className="py-3 px-6 text-right" colSpan={1} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleGroup(row.key)}
                aria-expanded={isExpanded}
                aria-label={isExpanded ? 'כווץ קבוצה' : 'הרחב קבוצה'}
                className="flex shrink-0 items-center gap-1.5"
              >
                <span className={`text-ink-secondary transition-transform ${isExpanded ? '' : '-rotate-90'}`} aria-hidden>▾</span>
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-white" aria-hidden>👥</span>
              </button>
              <GroupNameEditor
                name={groupName}
                canRename={can('groupUpdate')}
                onSave={(name) => handleRenameGroup(row.parentId, name)}
                className="min-w-0 truncate font-semibold text-ink max-w-[160px]"
              />
              <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-xs text-ink-secondary">
                {people.length} נוסעים
              </span>
              <PerformingAgentTag {...groupAgentLabel(people)} compact />
              {/* Row click opens group — no extra button needed */}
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
          <td className="py-3 pl-6 pr-3 text-left" onClick={(e) => e.stopPropagation()}>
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
    <div dir="rtl" className="flex h-full min-h-0 flex-col bg-surface font-sans text-right">
      <ErrorNotice message={error} onClose={() => setError('')} />

      {/* Header: title + new button */}
      <div className="shrink-0 border-b border-line bg-surface px-6 pt-5 pb-0">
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

        {SHOW_AGENT_ASSIGNMENT_FILTERS && (
          <div className="mb-3 flex flex-wrap gap-2">
            {[
              { id: 'all', label: 'כל הבקשות' },
              { id: 'mine', label: 'בטיפולי' },
              { id: 'none', label: 'ללא סוכן משויך' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setAgentFilter(item.id)}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${agentFilter === item.id ? 'bg-brand text-white' : 'bg-slate-100 text-ink-secondary'}`}
              >
                {item.label}
              </button>
            ))}
            <select
              value={['all', 'mine', 'none'].includes(agentFilter) ? '' : agentFilter}
              onChange={(e) => setAgentFilter(e.target.value || 'all')}
              className="rounded-full border border-line bg-white px-3 py-1 text-xs"
            >
              <option value="">בחירה לפי עובד</option>
              {[...new Map(forms.filter((form) => form.performingAgentUserId).map((form) => [form.performingAgentUserId, form.performingAgentEmail || form.performingAgentName])).entries()].map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </div>
        )}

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
          {workTabs.map((tab) => {
            const count = tabCounts[tab.id] ?? 0
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-brand text-brand'
                    : 'border-transparent text-ink-secondary hover:text-ink hover:border-line'
                }`}
              >
                <span>{tab.label}</span>
                {count > 0 && (
                  <span className={`rounded-full px-1.5 py-0.5 text-xs ${active ? 'bg-brand-soft text-brand' : 'bg-slate-100 text-slate-500'}`}>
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
        <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-6 py-2 text-sm text-amber-900" role="status">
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
              {searchQuery.trim() ? 'לא נמצאו תוצאות לחיפוש.' : `אין בקשות בלשונית "${workTabs.find((t) => t.id === activeTab)?.label}".`}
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
                <th className="py-2.5 px-6 text-right font-semibold text-ink-secondary text-xs uppercase tracking-wide">מבקש / קבוצה</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs uppercase tracking-wide">מצב</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs uppercase tracking-wide hidden lg:table-cell">דורש טיפול</th>
                <th className="py-2.5 px-3 text-right font-semibold text-ink-secondary text-xs uppercase tracking-wide hidden md:table-cell">עדכון</th>
                <th className="py-2.5 pl-6 pr-3 text-left font-semibold text-ink-secondary text-xs uppercase tracking-wide">פעולה</th>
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
        <div className="flex shrink-0 items-center justify-between border-t border-line bg-surface px-6 py-2">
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
