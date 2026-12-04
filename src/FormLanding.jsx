import { useEffect, useMemo, useState } from 'react'
import ErrorNotice from './ErrorNotice.jsx'
import Fuse from 'fuse.js'
import { listFormBlobsFromApi, fetchFormBlobPayload, deleteFormFromCloud, fetchPipelineStatuses, setApplicantStatus } from './lib/formBlob.js'
import { startGrokBotFill } from './lib/grokBotFill.js'
import { authHeaders } from './lib/auth.js'
import ApplicantStatusBadge from './ApplicantStatusBadge.jsx'
import { assignGroupTab, buildFormRows, formsMatchingQuery } from './lib/leadGroups.js'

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
  onLogout,
  selectedPathname = null,
  onCanLeave,
}) {
  const [forms, setForms] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [deletingPathname, setDeletingPathname] = useState('')
  const [rerunPathname, setRerunPathname] = useState('')
  const [guestPanels, setGuestPanels] = useState({})
  const [currentPage, setCurrentPage] = useState(1)
  const [openingPathname, setOpeningPathname] = useState('')
  /** 'incomplete' | 'completed' */
  const [activeTab, setActiveTab] = useState('incomplete')
  const PAGE_SIZE = 12

  const completedPool = useMemo(
    () => forms.filter((form) => assignGroupTab(form, forms) === 'completed'),
    [forms],
  )
  const incompletePool = useMemo(
    () => forms.filter((form) => assignGroupTab(form, forms) === 'incomplete'),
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
          if (!row?.fillStatus || (form.fillStatus === row.fillStatus && form.fillStatusAt === row.fillStatusAt)) {
            return form
          }
          return { ...form, fillStatus: row.fillStatus, fillStatusAt: row.fillStatusAt, fillDetail: row.fillDetail || '' }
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
    if (typeof onCanLeave === 'function' && !onCanLeave()) return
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

  function handleNewForm() {
    if (typeof onCanLeave === 'function' && !onCanLeave()) return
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
      const result = await startGrokBotFill({
        formId: form.formId,
        reviewText,
        firstName: data.firstNameEnglish || data.firstName,
        lastName: data.lastNameEnglish || data.lastName,
      })
      if (!result.started) {
        setError(result.error || 'ההרצה מחדש לא התחילה.')
        return
      }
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
  const activeRows = useMemo(() => buildFormRows(activeList), [activeList])
  const totalCompleted = completedPool.length
  const totalIncomplete = incompletePool.length
  const totalPages = Math.max(1, Math.ceil(activeRows.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const pagedRows = activeRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const busy = !!deletingPathname || !!openingPathname || !!rerunPathname
  const guestFailure = Object.entries(guestPanels).find(([, panel]) => panel?.error)

  function renderApplicantCard(f) {
    const panel = guestPanels[f.pathname]
    const isCompleted = f.isComplete === true
    const selected = f.pathname === selectedPathname
    const opening = openingPathname === f.pathname
    return (
      <li key={f.pathname} className="space-y-1">
        <div className="flex items-stretch gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleContinue(f.pathname)}
            className={`flex min-w-0 flex-1 flex-col gap-0.5 rounded-md border bg-white px-2.5 py-2 text-right disabled:opacity-40 ${
              selected
                ? 'border-blue-400 bg-blue-50'
                : 'border-gray-200 hover:bg-gray-50'
            }`}
          >
            <span className="flex items-center gap-1.5 font-medium text-gray-900">
              <span className="truncate">{f.displayName}</span>
              <ApplicantStatusBadge record={f} />
            </span>
            <span className="font-mono text-[11px] text-gray-500" dir="ltr">
              {opening ? 'טוען…' : (f.formId || '—')}
            </span>
            {(f.createdAt || f.updatedAt) && (
              <span className="text-[11px] leading-snug text-gray-500">
                {f.createdAt ? <span>נוצר {formatWhen(f.createdAt)}</span> : null}
                {f.createdAt && f.updatedAt ? <span> · </span> : null}
                {f.updatedAt ? <span>עודכן {formatWhen(f.updatedAt)}</span> : null}
              </span>
            )}
            {!isCompleted && f.isComplete === false && (
              <span className="text-[11px] text-red-600">
                חסרים {f.missingCount ?? '?'} שדות
              </span>
            )}
          </button>

          {f.fillStatus === 'finished_failure' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => { void handleRerun(f) }}
              className="shrink-0 rounded-md border border-red-300 bg-white px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40"
            >
              {rerunPathname === f.pathname ? '…' : 'הרץ שוב'}
            </button>
          )}

          {!isCompleted && (
            <button
              type="button"
              disabled={busy || panel?.loading}
              onClick={() => void handleGenerateGuestLink(f)}
              title="צור קישור אישי ללקוח"
              className="flex shrink-0 flex-col items-center justify-center rounded-md border border-blue-200 bg-white px-2 py-1 text-blue-700 hover:bg-blue-50 disabled:opacity-40"
            >
              <span className="text-sm">{panel?.loading ? '…' : '📤'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDeleteForm(f)}
            className="shrink-0 rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40"
            aria-label={`מחק ${f.displayName}`}
          >
            {deletingPathname === f.pathname ? '…' : 'מחק'}
          </button>
        </div>

        {panel?.guestLink && (
          <div className="space-y-1.5 rounded-md border border-blue-100 bg-blue-50 px-2.5 py-2 text-sm">
            <p className="text-xs font-medium text-blue-800">קישור אישי ללקוח:</p>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate rounded border border-blue-200 bg-white px-2 py-1 font-mono text-xs text-gray-600" dir="ltr">
                {panel.guestLink}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyLink(panel.guestLink)}
                className="shrink-0 rounded bg-blue-600 px-2 py-1 text-xs font-medium text-white hover:bg-blue-700"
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
      <div className="shrink-0 space-y-3 border-b border-gray-200 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-gray-900">טפסי DS-160</h1>
            <p className="mt-1 text-xs text-gray-500">
              לחיצה פותחת את הטופס בצד השני.
            </p>
          </div>
          <div className="mt-0.5 flex shrink-0 items-center gap-2">
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="text-xs text-gray-500 underline hover:text-gray-800"
              >
                יציאה
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleNewForm}
          disabled={busy}
          className="w-full rounded-lg bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
        >
          מלא טופס חדש
        </button>

        <div>
          <label htmlFor="form-search" className="mb-1 block text-sm font-medium text-gray-700">
            חיפוש לפי שם
          </label>
          <input
            id="form-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="הקלד שם…"
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-right focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            disabled={loading}
          />
        </div>

        <div className="-mx-4 -mb-4 flex px-4">
          <button
            type="button"
            onClick={() => setActiveTab('incomplete')}
            className={`flex-1 py-2 text-sm font-medium transition-colors ${
              activeTab === 'incomplete'
                ? 'border-b-2 border-blue-600 text-blue-600'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            🔴 לא הושלמו
            {!loading && (
              <span className="mr-1.5 text-xs bg-gray-100 text-gray-600 rounded-full px-1.5 py-0.5">
                {searchQuery.trim() ? incompleteForms.length : totalIncomplete}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('completed')}
            className={`flex-1 py-2 text-sm font-medium transition-colors ${
              activeTab === 'completed'
                ? 'border-b-2 border-green-600 text-green-600'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            🟢 הושלמו
            {!loading && (
              <span className="mr-1.5 text-xs bg-gray-100 text-gray-600 rounded-full px-1.5 py-0.5">
                {searchQuery.trim() ? completedForms.length : totalCompleted}
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {loading && <p className="text-sm text-gray-500">טוען רשימה…</p>}
        {notice && (
          <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">
            {notice}
          </p>
        )}
        {!loading && forms.length === 0 && !error && (
          <p className="text-sm text-gray-500">אין טפסים שמורים עדיין.</p>
        )}
        {!loading && forms.length > 0 && activeList.length === 0 && (
          <p className="text-sm text-gray-500">
            {searchQuery.trim()
              ? 'לא נמצאו תוצאות לחיפוש בלשונית זו.'
              : activeTab === 'completed'
                ? 'אין טפסים שהושלמו עדיין.'
                : 'אין טפסים שלא הושלמו.'}
          </p>
        )}

        <ul className="space-y-2">
          {pagedRows.map((row) => {
            if (row.type === 'group') {
              return (
                <li key={row.key} className="space-y-1 rounded-md border border-indigo-200 bg-indigo-50/50 p-1.5">
                  <div className="flex items-start justify-between gap-2 px-1 py-0.5">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-indigo-950">
                        {row.surname || 'טפסים מקושרים'}
                      </p>
                      <p className="text-[11px] text-indigo-700">
                        {row.mondaySent}/{row.members.length} נשלחו ל-Monday
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (typeof onCanLeave === 'function' && !onCanLeave()) return
                        const leader = row.members.find((member) => member.formId === row.parentId)
                        onNewForm(row.parentId, leader?.displayName || '')
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50 disabled:opacity-40"
                    >
                      <span aria-hidden className="text-sm leading-none">+</span>
                      קשר טופס חדש
                    </button>
                  </div>
                  <ul className="space-y-1">
                    {row.members.map((member) => renderApplicantCard(member))}
                  </ul>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (typeof onCanLeave === 'function' && !onCanLeave()) return
                      const leader = row.members.find((member) => member.formId === row.parentId)
                      onNewForm(row.parentId, leader?.displayName || '')
                    }}
                    className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50 disabled:opacity-40"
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
        <div className="flex shrink-0 items-center justify-between border-t border-gray-100 px-3 py-2">
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={safePage === 1}
            className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ← הקודם
          </button>
          <span className="text-xs text-gray-500">
            {safePage} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={safePage === totalPages}
            className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            הבא →
          </button>
        </div>
      )}
    </div>
  )
}
