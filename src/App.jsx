import { useCallback, useEffect, useRef, useState } from 'react'
import ErrorNotice from './ErrorNotice.jsx'
import BrandMark from './BrandMark.jsx'
import DS160IsraelForm from './DS160IsraelForm.jsx'
import FormLanding from './FormLanding.jsx'
import LoginPage from './LoginPage.jsx'
import MiniFormGuest from './MiniFormGuest.jsx'
import SessionExpiryGuard from './SessionExpiryGuard.jsx'
import { activeStageCountPhrase, numberedStageIndex, visibleFlowStageDefs } from './lib/flowStages.js'
import { useFlowConfig } from './lib/useFlowConfig.js'
import MondayLogo from './MondayLogo.jsx'
import { generateFormUUID } from './lib/formId.js'
import { listFormBlobsFromApi, fetchFormBlobPayload } from './lib/formBlob.js'
import { isAuthenticated, clearToken } from './lib/auth.js'

/** Extract UUID from a blob pathname like forms/שם_שם_<uuid>.json */
function extractUUIDFromPathname(pathname) {
  if (!pathname) return null
  const uuidRe = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/i
  const m = pathname.match(uuidRe)
  return m ? m[1] : null
}

/** Parse /forms/<id> from a URL pathname, return id or null. */
function parseFormRoute(path) {
  const m = path.match(/^\/forms\/([a-zA-Z0-9_-]+)$/)
  return m ? m[1] : null
}

/** Parse /fill/<token> from a URL pathname, return token or null. */
function parseFillRoute(path) {
  const m = path.match(/^\/fill\/([a-zA-Z0-9_-]+)$/)
  return m ? m[1] : null
}

export default function App() {
  const { stages: flowStages } = useFlowConfig()
  const [screen, setScreen] = useState('loading')
  const [guestToken, setGuestToken] = useState('')
  const [formMountKey, setFormMountKey] = useState(0)
  const [loadedBlob, setLoadedBlob] = useState(null)
  const [loadedBlobKey, setLoadedBlobKey] = useState(null)
  const [formUUID, setFormUUID] = useState(null)
  const [formOpen, setFormOpen] = useState(false)
  const [openingPathname, setOpeningPathname] = useState('')
  const [portalError, setPortalError] = useState('')
  const [seedParentId, setSeedParentId] = useState('')
  const [seedParentName, setSeedParentName] = useState('')
  const didInitRef = useRef(false)
  const unsavedCheckRef = useRef(() => false)
  const saveFormRef = useRef(async () => true)
  const leaveGuardRef = useRef(async () => true)

  const bindUnsavedCheck = useCallback((fn) => {
    unsavedCheckRef.current = typeof fn === 'function' ? fn : () => false
  }, [])

  const bindSaveForm = useCallback((fn) => {
    saveFormRef.current = typeof fn === 'function' ? fn : async () => true
  }, [])

  const bindLeaveGuard = useCallback((fn) => {
    leaveGuardRef.current = typeof fn === 'function' ? fn : async () => true
  }, [])

  const confirmLeave = useCallback(async (options) => {
    if (!formOpen) return true
    try {
      const saved = await saveFormRef.current({ quiet: true, ...options })
      if (saved === false) return false
    } catch {
      return false
    }
    try {
      return (await leaveGuardRef.current()) !== false
    } catch {
      return false
    }
  }, [formOpen])

  const applyLoadedForm = useCallback((pathname, payload, uuid) => {
    setLoadedBlob(payload)
    setLoadedBlobKey(pathname)
    setFormUUID(uuid)
    setFormMountKey((k) => k + 1)
    setFormOpen(true)
    if (uuid) {
      window.history.pushState({}, '', `/forms/${uuid}`)
    }
  }, [])

  // On mount: determine which screen to show based on URL + auth state
  useEffect(() => {
    if (didInitRef.current) return
    didInitRef.current = true

    const path = window.location.pathname

    if (path === '/login') {
      setScreen('login')
      return
    }

    const fillToken = parseFillRoute(path)
    if (fillToken) {
      setGuestToken(fillToken)
      setScreen('fill')
      return
    }

    if (!isAuthenticated()) {
      window.history.replaceState({}, '', '/login')
      setScreen('login')
      return
    }

    const formId = parseFormRoute(path)
    if (formId) {
      setScreen('portal')
      setOpeningPathname(formId)
      ;(async () => {
        try {
          const data = await listFormBlobsFromApi()
          const found = Array.isArray(data.forms)
            ? data.forms.find((f) => f.pathname.includes(`_${formId}.`) || f.formId === formId)
            : null

          if (found) {
            const { payload } = await fetchFormBlobPayload(found.pathname)
            applyLoadedForm(found.pathname, payload, formId)
          } else {
            applyLoadedForm(null, null, formId)
          }
        } catch (e) {
          setFormOpen(false)
          setPortalError(e?.message || 'טעינת הטופס נכשלה')
        } finally {
          setOpeningPathname('')
        }
      })()
      return
    }

    setScreen('portal')
  }, [applyLoadedForm])

  const handleLogin = useCallback(() => {
    setScreen('portal')
    window.history.replaceState({}, '', '/')
  }, [])

  const handleLogout = useCallback(async () => {
    if (formOpen) {
      const ok = await confirmLeave()
      if (!ok) return
    }
    clearToken()
    window.history.replaceState({}, '', '/login')
    setScreen('login')
    setFormOpen(false)
  }, [formOpen, confirmLeave])

  const openNewForm = useCallback((parentId, parentName) => {
    setSeedParentId(String(parentId || '').trim())
    setSeedParentName(String(parentName || '').trim())
    const uuid = generateFormUUID()
    applyLoadedForm(null, null, uuid)
  }, [applyLoadedForm])

  const openLinkedForm = useCallback(async (parentId, parentName) => {
    const ok = await confirmLeave({ force: true })
    if (!ok) return
    openNewForm(parentId, parentName)
  }, [confirmLeave, openNewForm])

  const openFormFromBlob = useCallback((pathname, payload) => {
    setSeedParentId('')
    setSeedParentName('')
    const uuid =
      (typeof payload?.data?.formUUID === 'string' && payload.data.formUUID.trim()
        ? payload.data.formUUID.trim()
        : null) ||
      extractUUIDFromPathname(pathname) ||
      (typeof payload?.formId === 'string' && payload.formId.trim() ? payload.formId.trim() : null)

    applyLoadedForm(pathname, payload, uuid)
  }, [applyLoadedForm])

  const openFamilyMember = useCallback(async (pathname) => {
    if (!pathname || pathname === loadedBlobKey) return
    const ok = await confirmLeave()
    if (!ok) return
    try {
      const { payload } = await fetchFormBlobPayload(pathname)
      openFormFromBlob(pathname, payload)
    } catch (e) {
      setPortalError(e?.message || 'טעינת הטופס נכשלה')
    }
  }, [loadedBlobKey, confirmLeave, openFormFromBlob])

  const clearSelectedForm = useCallback(async () => {
    const ok = await confirmLeave()
    if (!ok) return
    setFormOpen(false)
    setLoadedBlob(null)
    setLoadedBlobKey(null)
    setFormUUID(null)
    unsavedCheckRef.current = () => false
    window.history.pushState({}, '', '/')
  }, [confirmLeave])

  const confirmLeaveRef = useRef(confirmLeave)
  confirmLeaveRef.current = confirmLeave
  const formOpenRef = useRef(formOpen)
  formOpenRef.current = formOpen
  const formPathRef = useRef('')
  useEffect(() => {
    if (formUUID) formPathRef.current = `/forms/${formUUID}`
  }, [formUUID])

  // Handle browser back/forward
  useEffect(() => {
    const handler = () => {
      const path = window.location.pathname

      const fillToken = parseFillRoute(path)
      if (fillToken) {
        setGuestToken(fillToken)
        setScreen('fill')
        return
      }

      if (path === '/login') {
        setScreen('login')
        return
      }

      if (!isAuthenticated()) {
        window.history.replaceState({}, '', '/login')
        setScreen('login')
        return
      }

      setScreen('portal')
      const formId = parseFormRoute(path)
      if (formOpenRef.current && !formId) {
        const formUrl = formPathRef.current
        if (formUrl) window.history.pushState({}, '', formUrl)
        void confirmLeaveRef.current().then((ok) => {
          if (!ok) return
          setFormOpen(false)
          setLoadedBlob(null)
          setLoadedBlobKey(null)
          setFormUUID(null)
          unsavedCheckRef.current = () => false
          window.history.pushState({}, '', path || '/')
        })
        return
      }
      if (!formId) {
        setFormOpen(false)
        setLoadedBlob(null)
        setLoadedBlobKey(null)
        setFormUUID(null)
      }
    }
    window.addEventListener('popstate', handler)
    return () => window.removeEventListener('popstate', handler)
  }, [])

  useEffect(() => {
    if (screen !== 'portal') return undefined
    const html = document.documentElement
    const { body } = document
    const prevHtml = html.style.overflow
    const prevBody = body.style.overflow
    html.style.overflow = 'hidden'
    body.style.overflow = 'hidden'
    window.scrollTo(0, 0)
    return () => {
      html.style.overflow = prevHtml
      body.style.overflow = prevBody
    }
  }, [screen])

  if (screen === 'loading') {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-paper font-sans">
        <p className="text-sm text-slate-500">טוען…</p>
      </div>
    )
  }

  if (screen === 'login') {
    return <LoginPage onLogin={handleLogin} />
  }

  if (screen === 'fill') {
    return <MiniFormGuest guestToken={guestToken} />
  }

  return (
    <>
      <ErrorNotice message={portalError} onClose={() => setPortalError('')} />
      <SessionExpiryGuard onExpiredLogout={handleLogout} />
      <div dir="rtl" className="flex h-dvh max-h-dvh flex-col overflow-hidden overscroll-none bg-paper font-sans text-ink">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-ink px-4 text-white">
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark light />
            {formOpen && (
              <>
                <span className="h-4 w-px shrink-0 bg-white/15" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => { void clearSelectedForm() }}
                  className="truncate text-xs font-medium text-white/80 hover:text-white"
                >
                  <span className="sm:hidden">→ לרשימה</span>
                  <span className="hidden sm:inline">→ חזרה לרשימת המבקשים</span>
                </button>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="shrink-0 rounded-lg px-2 py-1 text-xs text-white/80 hover:bg-white/10 hover:text-white"
          >
            יציאה
          </button>
        </header>
        <div className="relative flex min-h-0 flex-1">
          <aside
            className={`${
              formOpen
                ? 'hidden 2xl:flex 2xl:w-[28rem] 2xl:max-w-[28rem] 2xl:border-e'
                : 'flex w-full md:w-[26rem] md:max-w-[28rem] md:border-e lg:w-[28rem]'
            } h-full min-h-0 shrink-0 flex-col overflow-hidden overscroll-contain border-line bg-white`}
          >
            <FormLanding
              onNewForm={openNewForm}
              onOpenForm={openFormFromBlob}
              selectedPathname={loadedBlobKey}
              onSaveBeforeLeave={confirmLeave}
            />
          </aside>
          <main className={`${formOpen ? 'block' : 'hidden md:block'} min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain`}>
            {openingPathname && !formOpen ? (
              <div className="flex min-h-[40vh] items-center justify-center text-sm text-slate-500">
                טוען טופס…
              </div>
            ) : formOpen ? (
              <DS160IsraelForm
                key={formMountKey}
                initialBlob={loadedBlob}
                initialBlobKey={loadedBlobKey}
                formUUID={formUUID}
                initialParentId={seedParentId}
                initialParentName={seedParentName}
                onAddLinkedForm={openLinkedForm}
                onExitToHome={clearSelectedForm}
                exitInShell
                onBindUnsavedCheck={bindUnsavedCheck}
                onBindSave={bindSaveForm}
                onBindLeaveGuard={bindLeaveGuard}
                onOpenFamilyMember={openFamilyMember}
              />
            ) : (
              <div className="mx-auto flex min-h-full max-w-lg flex-col justify-center gap-6 px-6 py-16">
                <div>
                  <p className="text-xs font-semibold tracking-wide text-brand">איך בקשה מתקדמת</p>
                  <h2 className="mt-1 text-2xl font-semibold text-ink">בחרו בקשה כדי לראות איפה היא עומדת</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-600">
                    כל בקשה עוברת {activeStageCountPhrase(flowStages)}. הרשימה מימין מראה מה כבר נעשה ומה השלב הבא.
                  </p>
                </div>
                <ol className="space-y-3">
                  {visibleFlowStageDefs(flowStages).map((stage) => (
                    <li key={stage.id} className={`flex items-start gap-3 rounded-2xl border border-line bg-white px-4 py-3 ${stage.disabled ? 'opacity-60' : ''}`}>
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                        stage.background ? 'bg-slate-100 text-slate-500' : 'bg-brand-soft text-brand'
                      }`}>
                        {numberedStageIndex(stage.id, flowStages) ?? '·'}
                      </span>
                      <span>
                        <span className="flex items-center gap-1 text-sm font-semibold text-ink">
                          {stage.id === 'monday' ? <MondayLogo size={14} /> : null}
                          {stage.title}
                          {stage.disabled ? <span className="text-xs font-medium text-slate-500">כבוי</span> : null}
                        </span>
                        <span className="mt-0.5 block text-sm leading-5 text-slate-600">{stage.description}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </main>
        </div>
      </div>
    </>
  )
}
