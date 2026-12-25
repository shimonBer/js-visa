import { useEffect, useMemo, useState } from 'react'
import ErrorNotice from './ErrorNotice.jsx'
import Fuse from 'fuse.js'
import { listFormBlobsFromApi, fetchFormBlobPayload, deleteFormFromCloud, fetchPipelineStatuses, setApplicantStatus } from './lib/formBlob.js'
import { startGrokBotFill } from './lib/grokBotFill.js'
import { missingFieldsInReviewText } from '../lib/ds160ReviewGate.js'
import { authHeaders } from './lib/auth.js'
import FlowPipeline from './FlowPipeline.jsx'
import { useFlowConfig } from './lib/useFlowConfig.js'
import { MondayText } from './MondayLogo.jsx'
import { groupAutofillTargets, translateAndSubmitForm } from './lib/groupAutofill.js'
import { assignGroupTab, buildFormRows, formsMatchingQuery } from './lib/leadGroups.js'
import { compareFormsByLastModifiedDesc, formLastModifiedMs } from '../lib/formTimestamps.js'

function formatWhen(iso) {
  if (!iso) return ''
  const raw = String(iso).trim()
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw)
  const date = new Date(dateOnly ? `${raw}T00:00:00+03:00` : raw)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(dateOnly ? {} : { hour: '2-digit', minute: '2-digit' }),
  }).format(date)
}

export default function FormLanding({
  onNewForm,
  onOpenForm,
  selectedPathname = null,
  onSaveBeforeLeave,
}) {
  const { stages: flowStages } = useFlowConfig()
  const [forms, setForms] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [fillBlock, setFillBlock] = useState([])
  const [deletingPathname, setDeletingPathname] = useState('')
  const [rerunPathname, setRerunPathname] = useState('')
  const [groupRunKey, setGroupRunKey] = useState('')
  const [guestPanels, setGuestPanels] = useState({})
  const [currentPage, setCurrentPage] = useState(1)
  const [openingPathname, setOpeningPathname] = useState('')
  /** 'incomplete' | 'completed' */
  const [activeTab, setActiveTab] = useState('incomplete')
  const PAGE_SIZE = 12

  const completedPool = useMemo(
    () => forms.filter((form) => assignGroupTab(form, forms) === 'completed').sort(compareFormsByLastModifiedDesc),
    [forms],
  )
  const incompletePool = useMemo(
    () => forms.filter((form) => assignGroupTab(form, forms) === 'incomplete').sort(compareFormsByLastModifiedDesc),
    [forms],
  )

  const filterPool = useMemo(() => {
    return (pool) => {
      const q = searchQuery.trim()
      if (!q) return pool
      const fuse = new Fuse(pool, {
        keys: ['displayName'],
        threshold: 0.4,
        ignoreLocation: true,
      })
      const matched = fuse.search(q).map((result) => result.item)
      return formsMatchingQuery(pool, matched)
    }
  }, [searchQuery])

  const completedForms = useMemo(() => filterPool(completedPool), [filterPool, completedPool])
  const incompleteForms = useMemo(() => filterPool(incompletePool), [filterPool, incompletePool])

  useEffect(() => {
    if (!searchQuery.trim()) return
    const hasInCurrent = activeTab === 'completed' ? completedForms.length > 0 : incompleteForms.length > 0
    const hasInOther = activeTab === 'completed' ? incompleteForms.length > 0 : completedForms.length > 0
    if (!hasInCurrent && hasInOther) {
      setActiveTab((t) => (t === 'completed' ? 'incomplete' : 'completed'))
    }
  }, [searchQuery, completedForms.length, incompleteForms.length, activeTab])

  useEffect(() => { setCurrentPage(1) }, [activeTab, searchQuery])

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
          setError(e?.message || 'לא ניתן לטעון רשימת טפסים')
          setForms([])
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    function refresh() {
      listFormBlobsFromApi()
        .then((data) => {
          if (data.forms) setForms(data.forms)
        })
        .catch(() => {})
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
          if (!row?.fillStatus && !row?.i94Status && !row?.signupStatus && !row?.paymentStatus && row?.translationRunning !== true) return form
          const sameFill = form.fillStatus === row.fillStatus
            && form.fillStatusAt === row.fillStatusAt
            && (form.fillDetail || '') === (row.fillDetail || '')
          const sameSignup = (form.signupStatus || '') === (row.signupStatus || '')
            && (form.signupStatusAt || null) === (row.signupStatusAt || null)
            && (form.signupDetail || '') === (row.signupDetail || '')
          const samePayment = (form.paymentStatus || '') === (row.paymentStatus || '')
            && (form.paymentStatusAt || null) === (row.paymentStatusAt || null)
            && (form.paymentDetail || '') === (row.paymentDetail || '')
          const sameI94 = (form.i94Status || '') === (row.i94Status || '')
            && (form.i94StatusAt || null) === (row.i94StatusAt || null)
            && (form.i94Detail || '') === (row.i94Detail || '')
          const sameTranslation = Boolean(form.translationRunning) === (row.translationRunning === true)
          if (sameFill && sameSignup && samePayment && sameI94 && sameTranslation) return form
          return {
            ...form,
            fillStatus: row.fillStatus,
            fillStatusAt: row.fillStatusAt,
            fillDetail: row.fillDetail || '',
            signupStatus: row.signupStatus || '',
            signupStatusAt: row.signupStatusAt || null,
            signupDetail: row.signupDetail || '',
            paymentStatus: row.paymentStatus || '',
            paymentStatusAt: row.paymentStatusAt || null,
            paymentDetail: row.paymentDetail || '',
            i94Status: row.i94Status || '',
            i94StatusAt: row.i94StatusAt || null,
            i94Detail: row.i94Detail || '',
            translationRunning: row.translationRunning === true,
          }
        }))
      } catch {
        /* keep the last list */
      }
    }
    const timer = setInterval(refreshPipeline, 10000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  async function handleContinue(pathname) {
    if (pathname === selectedPathname) return
    if (typeof onSaveBeforeLeave === 'function') {
      const ok = await onSaveBeforeLeave()
      if (!ok) return
    }
    setError('')
    setNotice('')
    setOpeningPathname(pathname)
    try {
      const { payload } = await fetchFormBlobPayload(pathname)
      onOpenForm(pathname, payload)
    } catch (e) {
      setError(e?.message || 'טעינת הטופס נכשלה')
    } finally {
      setOpeningPathname('')
    }
  }

  async function handleNewForm() {
    if (typeof onSaveBeforeLeave === 'function') {
      const ok = await onSaveBeforeLeave()
      if (!ok) return
    }
    onNewForm()
  }

  async function handleRerun(form) {
    if (form.fillStatus !== 'finished_failure' || !form.formId) return
    setError('')
    setNotice('')
    setRerunPathname(form.pathname)
    try {
      const { payload } = await fetchFormBlobPayload(form.pathname)
      const reviewText = String(payload?.translation?.translated || '').trim()
      const data = payload?.data && typeof payload.data === 'object' ? payload.data : {}
      if (!reviewText) {
        setError('אין תרגום שמור להרצה מחדש. פתחו את הטופס ושלחו אותו שוב.')
        return
      }
      const missingFields = missingFieldsInReviewText(reviewText)
      if (missingFields.length) {
        setFillBlock(missingFields)
        setError('')
        return
      }
      const result = await startGrokBotFill({
        formId: form.formId,
        reviewText,
        firstName: data.firstNameEnglish || data.firstName,
        lastName: data.lastNameEnglish || data.lastName,
      })
      if (!result.started) {
        if (result.missingFields?.length) {
          setFillBlock(result.missingFields)
          setError('')
          return
        }
        setError(result.error || 'ההרצה מחדש לא התחילה.')
        return
      }
      setFillBlock([])
      const saved = await setApplicantStatus(form.formId, 'submitted_for_autofill', { restart: true })
      setForms((prev) => prev.map((item) => (
        item.pathname === form.pathname
          ? {
            ...item,
            fillStatus: saved.fillStatus || 'submitted_for_autofill',
            fillStatusAt: saved.fillStatusAt || new Date().toISOString(),
            fillDetail: '',
          }
          : item
      )))
      setNotice('נשלח שוב למילוי אוטומטי.')
    } catch (e) {
      setError(e?.message || 'ההרצה מחדש נכשלה.')
    } finally {
      setRerunPathname('')
    }
  }

  async function handleTranslateGroup(row) {
    const targets = groupAutofillTargets(row.members)
    if (!targets.length || groupRunKey) return
    if (typeof onSaveBeforeLeave === 'function') {
      const ok = await onSaveBeforeLeave()
      if (!ok) return
    }
    setError('')
    setNotice('')
    setGroupRunKey(row.key)
    const sent = []
    const queued = []
    const failed = []
    try {
      for (const member of targets) {
        const label = member.displayName || 'טופס'
        setNotice(`מתרגם ושולח את ${label}…`)
        try {
          const saved = await translateAndSubmitForm(member)
          if (saved?.queued) {
            queued.push(label)
            continue
          }
          sent.push(label)
          setForms((prev) => prev.map((item) => (
            item.pathname === member.pathname
              ? {
                ...item,
                fillStatus: saved.fillStatus,
                fillStatusAt: saved.fillStatusAt,
                fillDetail: '',
              }
              : item
          )))
        } catch (e) {
          failed.push(`${label}: ${e?.message || 'השליחה נכשלה'}`)
        }
      }
    } finally {
      setGroupRunKey('')
    }
    const notices = []
    if (sent.length) notices.push(`נשלחו למילוי אוטומטי: ${sent.join(', ')}.`)
    if (queued.length) notices.push(`התרגום התחיל ברקע: ${queued.join(', ')}. פתחו כל טופס כדי להמשיך כשהבדיקה מסתיימת.`)
    setNotice(notices.join(' '))
    if (failed.length) setError(failed.join(' · '))
  }

  async function handleDeleteForm(f) {
    const label = f.displayName || f.pathname
    if (!window.confirm(`למחוק לצמיתות את "${label}"?`)) {
      return
    }
    setError('')
    setNotice('')
    setDeletingPathname(f.pathname)
    try {
      const result = await deleteFormFromCloud(f.pathname)
      setForms((prev) => prev.filter((x) => x.pathname !== f.pathname))
      if (Array.isArray(result.s3Errors) && result.s3Errors.length > 0) {
        setNotice(
          `הטופס נמחק. לא נמחקו ${result.s3Errors.length} קבצי סריקה (בדוק הרשאות).`,
        )
      }
    } catch (e) {
      setError(e?.message || 'מחיקה נכשלה')
    } finally {
      setDeletingPathname('')
    }
  }

  async function handleGenerateGuestLink(f) {
    setGuestPanels((prev) => ({
      ...prev,
      [f.pathname]: { loading: true, guestLink: '', error: '' },
    }))
    try {
      const res = await fetch('/api/guest-form?action=generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ pathname: f.pathname }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'שגיאה')
      setGuestPanels((prev) => ({
        ...prev,
        [f.pathname]: { loading: false, guestLink: json.guestLink, error: '' },
      }))
      setForms((prev) =>
        prev.map((x) =>
          x.pathname === f.pathname ? { ...x, guestToken: json.guestToken } : x,
        ),
      )
    } catch (e) {
      setGuestPanels((prev) => ({
        ...prev,
        [f.pathname]: { loading: false, guestLink: '', error: e?.message || 'שגיאה' },
      }))
    }
  }

  async function handleCopyLink(link) {
    try {
      await navigator.clipboard.writeText(link)
    } catch {
      window.prompt('העתק את הקישור:', link)
    }
  }

  const activeList = activeTab === 'completed' ? completedForms : incompleteForms
  const activeRows = useMemo(() => {
    const rows = buildFormRows(activeList)
    return rows.sort((a, b) => {
      const aMs = a.type === 'group' ? Math.max(0, ...a.members.map(formLastModifiedMs)) : formLastModifiedMs(a.form)
      const bMs = b.type === 'group' ? Math.max(0, ...b.members.map(formLastModifiedMs)) : formLastModifiedMs(b.form)
      return bMs - aMs
    })
  }, [activeList])
  const totalCompleted = completedPool.filter((form) => !form.familyShell).length
  const totalIncomplete = incompletePool.filter((form) => !form.familyShell).length
  const totalPages = Math.max(1, Math.ceil(activeRows.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const pagedRows = activeRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const busy = !!deletingPathname || !!openingPathname || !!rerunPathname || !!groupRunKey
  const guestFailure = Object.entries(guestPanels).find(([, panel]) => panel?.error)

  function renderApplicantCard(f) {
    const panel = guestPanels[f.pathname]
    const isCompleted = f.isComplete === true
    const selected = f.pathname === selectedPathname
    const opening = openingPathname === f.pathname
    const linkedMonday = Boolean(String(f.mondayItemId || '').trim())
    return (
      <li key={f.pathname} className="space-y-2">
        <div className={`overflow-hidden rounded-xl border bg-white ${
          selected ? 'border-brand ring-2 ring-brand/15' : 'border-line'
        }`}>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleContinue(f.pathname)}
            className="flex w-full flex-col gap-1.5 px-3 py-3 text-right disabled:opacity-40"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate font-semibold text-ink">{f.displayName}</span>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold leading-none ${
                  linkedMonday ? 'bg-brand-soft text-brand-dark' : 'bg-slate-100 text-slate-500'
                }`}
                title={linkedMonday ? 'מחובר ל-Monday' : 'לא מחובר ל-Monday'}
              >
                {linkedMonday
                  ? <MondayText logoSize={12}>Monday</MondayText>
                  : <span className="inline-flex items-center gap-1">ללא <MondayText logoSize={12}>Monday</MondayText></span>}
              </span>
            </span>
            <FlowPipeline variant="compact" record={f} config={flowStages} />
            {opening && <span className="text-xs text-slate-600">טוען…</span>}
            {(f.createdAt || f.updatedAt) && (
              <span className="text-xs leading-snug text-slate-500">
                {f.createdAt ? <span>נוצר <span dir="ltr">{formatWhen(f.createdAt)}</span></span> : null}
                {f.createdAt && f.updatedAt ? <span> · </span> : null}
                {f.updatedAt ? <span>עודכן <span dir="ltr">{formatWhen(f.updatedAt)}</span></span> : null}
              </span>
            )}
            {!isCompleted && f.isComplete === false && (
              <span className="text-xs font-medium text-red-600">
                חסרים {f.missingCount ?? '?'} שדות בשאלון
              </span>
            )}
          </button>

          <div className="flex flex-wrap items-center gap-1 border-t border-line px-2 py-1.5">
            {f.fillStatus === 'finished_failure' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => { void handleRerun(f) }}
                className="inline-flex min-h-9 items-center rounded-lg px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40"
              >
                {rerunPathname === f.pathname ? 'שולח…' : 'הרץ שוב'}
              </button>
            )}
            {/^https?:\/\//i.test(String(f.mondayItemUrl || '')) && (
              <a
                href={String(f.mondayItemUrl)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-9 items-center rounded-lg px-2.5 text-xs font-semibold text-brand hover:bg-brand-soft"
              >
                כרטיס Monday
              </a>
            )}
            {!isCompleted && (
              <button
                type="button"
                disabled={busy || panel?.loading}
                onClick={() => void handleGenerateGuestLink(f)}
                className="inline-flex min-h-9 items-center rounded-lg px-2.5 text-xs font-semibold text-brand hover:bg-brand-soft disabled:opacity-40"
              >
                {panel?.loading ? 'יוצר קישור…' : 'קישור למבקש'}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDeleteForm(f)}
              className="mr-auto inline-flex min-h-9 items-center rounded-lg px-2.5 text-xs font-medium text-slate-500 hover:bg-red-50 hover:text-red-700 focus-visible:bg-red-50 focus-visible:text-red-700 disabled:opacity-40"
              aria-label={`מחיקה ${f.displayName}`}
            >
              {deletingPathname === f.pathname ? 'מוחק…' : 'מחיקה'}
            </button>
          </div>
        </div>

        {panel?.guestLink && (
          <div className="space-y-1.5 rounded-xl border border-brand/20 bg-brand-soft px-3 py-2 text-sm">
            <p className="text-xs font-medium text-brand-dark">קישור אישי למבקש, לשלב המילוי:</p>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate rounded-lg border border-line bg-white px-2 py-1 font-mono text-xs text-slate-600" dir="ltr">
                {panel.guestLink}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyLink(panel.guestLink)}
                className="shrink-0 rounded-lg bg-brand px-2 py-1 text-xs font-semibold text-white hover:bg-brand-dark"
              >
                העתק
              </button>
            </div>
          </div>
        )}
      </li>
    )
  }

  return (
    <div dir="rtl" className="flex h-full min-h-0 flex-col bg-white font-sans text-right">
      <ErrorNotice
        message={error || guestFailure?.[1]?.error || ''}
        onClose={() => {
          if (error) {
            setError('')
            return
          }
          if (!guestFailure) return
          const pathname = guestFailure[0]
          setGuestPanels((prev) => ({
            ...prev,
            [pathname]: { ...prev[pathname], error: '' },
          }))
        }}
      />
      <div className="shrink-0 space-y-3 border-b border-line p-4">
        <div>
          <h1 className="text-lg font-semibold text-ink">בקשות</h1>
        </div>

        <button
          type="button"
          onClick={handleNewForm}
          disabled={busy}
          className="w-full rounded-xl bg-brand px-3 py-2.5 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-40"
        >
          טופס חדש
        </button>

        <div>
          <label htmlFor="form-search" className="mb-1 block text-sm font-medium text-slate-700">
            חיפוש לפי שם
          </label>
          <input
            id="form-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="הקלד שם…"
            className="w-full min-h-11 rounded-xl border border-line bg-white px-3 py-2 text-right text-base focus:border-brand focus:ring-2 focus:ring-brand/20 md:text-sm"
            disabled={loading}
          />
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('incomplete')}
            aria-pressed={activeTab === 'incomplete'}
            className={`rounded-lg px-2 py-1.5 text-sm font-medium ${
              activeTab === 'incomplete' ? 'bg-white text-ink shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            למילוי
            {!loading && (
              <span className="mr-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                {searchQuery.trim() ? incompleteForms.length : totalIncomplete}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('completed')}
            aria-pressed={activeTab === 'completed'}
            className={`rounded-lg px-2 py-1.5 text-sm font-medium ${
              activeTab === 'completed' ? 'bg-white text-ink shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            שאלון מלא
            {!loading && (
              <span className="mr-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                {searchQuery.trim() ? completedForms.length : totalCompleted}
              </span>
            )}
          </button>
        </div>
        <p className="-mt-1 text-xs leading-4 text-slate-600">
          הלשוניות לפי מצב השאלון. ההתקדמות המלאה מופיעה על כל בקשה.
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {loading && <p className="text-sm text-slate-500">טוען בקשות…</p>}
        {notice && (
          <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
            {notice}
          </p>
        )}
        {fillBlock.length > 0 && (
          <div role="alert" className="mb-3 rounded-xl border border-red-300 bg-red-50 px-3 py-3 text-sm text-red-800">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold">אי אפשר להתחיל מילוי DS-160 עד שיושלמו השדות החסרים:</p>
              <button type="button" onClick={() => setFillBlock([])} className="shrink-0 text-xs font-semibold text-red-700 hover:underline">
                סגירה
              </button>
            </div>
            <ul className="mt-2 list-disc space-y-1 pr-5">
              {fillBlock.map((field, index) => (
                <li key={`${field}-${index}`}>{field}</li>
              ))}
            </ul>
          </div>
        )}
        {!loading && forms.length === 0 && !error && (
          <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center">
            <p className="text-sm font-semibold text-ink">עדיין אין בקשות</p>
            <p className="mx-auto mt-1 max-w-[16rem] text-sm leading-5 text-slate-500">
              טופס חדש מתחיל בשלב המילוי. אחר כך מגיעים תרגום, מילוי רשמי, ושליחה.
            </p>
          </div>
        )}
        {!loading && forms.length > 0 && activeList.length === 0 && (
          <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-slate-500">
            {searchQuery.trim()
              ? 'לא נמצאו תוצאות לחיפוש בלשונית זו.'
              : activeTab === 'completed'
                ? 'אין שאלונים מלאים עדיין.'
                : 'אין בקשות שממתינות למילוי.'}
          </p>
        )}

        <ul className="space-y-2">
          {pagedRows.map((row) => {
            if (row.type === 'group') {
              const readyCount = groupAutofillTargets(row.members).length
              return (
                <li key={row.key} className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/60 p-2">
                  <div className="px-1">
                    <p className="truncate text-sm font-semibold text-indigo-950">
                      {row.familyName || row.surname || 'טפסים מקושרים'}
                    </p>
                    <p className="text-xs text-indigo-700">
                      {row.mondaySent}/{row.applicantCount || row.members.length} נשלחו
                    </p>
                  </div>
                  <ul className="space-y-2">
                    {row.members
                      .filter((member) => !member.familyShell)
                      .slice()
                      .sort(compareFormsByLastModifiedDesc)
                      .map((member) => renderApplicantCard(member))}
                  </ul>
                  <button
                    type="button"
                    disabled={busy || readyCount === 0}
                    title={
                      readyCount === 0
                        ? 'אין בקשות מוכנות לתרגום'
                        : 'תרגם ושלח את כל הבקשות המוכנות למילוי אוטומטי'
                    }
                    onClick={() => { void handleTranslateGroup(row) }}
                    className="inline-flex w-full items-center justify-center rounded-lg bg-indigo-600 px-2 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                  >
                    {groupRunKey === row.key ? 'מתרגם ושולח…' : 'תרגם ושלח למילוי'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void (async () => {
                        if (typeof onSaveBeforeLeave === 'function') {
                          const ok = await onSaveBeforeLeave()
                          if (!ok) return
                        }
                        const leader = row.members.find((member) => member.formId === row.parentId)
                        onNewForm(row.parentId, leader?.displayName || '')
                      })()
                    }}
                    className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-white px-2 py-1.5 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50 disabled:opacity-40"
                  >
                    <span aria-hidden className="text-sm leading-none">+</span>
                    קשר טופס חדש
                  </button>
                </li>
              )
            }
            return renderApplicantCard(row.form)
          })}
        </ul>
      </div>

      {totalPages > 1 && (
        <div className="flex shrink-0 items-center justify-between border-t border-line px-3 py-2">
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={safePage === 1}
            className="inline-flex min-h-11 items-center rounded-lg border border-line px-3 text-xs text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            הקודם
          </button>
          <span className="text-xs text-slate-600" dir="ltr">
            {safePage} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={safePage === totalPages}
            className="inline-flex min-h-11 items-center rounded-lg border border-line px-3 text-xs text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            הבא
          </button>
        </div>
      )}
    </div>
  )
}
