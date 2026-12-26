import { useCallback, useEffect, useRef, useState } from 'react'
import ErrorNotice from './ErrorNotice.jsx'
import BrandMark from './BrandMark.jsx'
import DS160IsraelForm from './DS160IsraelForm.jsx'
import WorkQueue from './WorkQueue.jsx'
import GroupsArea from './GroupsArea.jsx'
import Archive from './Archive.jsx'
import Settings from './Settings.jsx'
import LoginPage from './LoginPage.jsx'
import ActivatePage from './ActivatePage.jsx'
import MiniFormGuest from './MiniFormGuest.jsx'
import SessionExpiryGuard from './SessionExpiryGuard.jsx'
import { generateFormUUID } from './lib/formId.js'
import { listFormBlobsFromApi, fetchFormBlobPayload } from './lib/formBlob.js'
import { isAuthenticated, clearToken, refreshStaffSession, authHeaders, isAdmin } from './lib/auth.js'

/** @typedef {'requests'|'groups'|'archive'|'settings'} PortalTab */

const PORTAL_TABS = [
  { id: 'requests', label: 'בקשות' },
  { id: 'groups', label: 'קבוצות נוסעים' },
  { id: 'archive', label: 'ארכיון' },
  { id: 'settings', label: 'הגדרות' },
]

const PAGE_GUTTER = 'px-4 sm:px-8 lg:px-12 xl:px-16'

function ListFrame({ children }) {
  return (
    <div className={`h-full min-h-0 w-full py-4 sm:py-6 ${PAGE_GUTTER}`}>
      <div className="mx-auto h-full min-h-0 max-w-7xl overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
        {children}
      </div>
    </div>
  )
}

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
  /** @type {[PortalTab, React.Dispatch<PortalTab>]} */
  const [activeTab, setActiveTab] = useState('requests')
  const [staffIsAdmin, setStaffIsAdmin] = useState(() => isAdmin())
  const [pendingGroupKey, setPendingGroupKey] = useState(null)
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

    if (path === '/activate' || path === '/reset') {
      setScreen(path === '/reset' ? 'reset' : 'activate')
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
      void refreshStaffSession().then((session) => {
        if (session) setStaffIsAdmin(session.role === 'ADMIN' && session.shared !== true)
      })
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
    void refreshStaffSession().then((session) => {
      if (session) setStaffIsAdmin(session.role === 'ADMIN' && session.shared !== true)
    })
  }, [applyLoadedForm])

  const handleLogin = useCallback(() => {
    setScreen('portal')
    window.history.replaceState({}, '', '/')
    setStaffIsAdmin(isAdmin())
    void refreshStaffSession().then((session) => {
      if (session) setStaffIsAdmin(session.role === 'ADMIN' && session.shared !== true)
    })
  }, [])

  const handleLogout = useCallback(async () => {
    if (formOpen) {
      const ok = await confirmLeave()
      if (!ok) return
    }
    try {
      await fetch('/api/staff?action=logout', { method: 'POST', headers: authHeaders(), credentials: 'include' })
    } catch {
      // Keep local logout even if the session revoke call fails.
    }
    clearToken()
    window.history.replaceState({}, '', '/login')
    setScreen('login')
    setFormOpen(false)
    setStaffIsAdmin(false)
    setActiveTab('requests')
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
    // Switch to requests tab when opening a form from groups/archive/etc
    setActiveTab('requests')
  }, [applyLoadedForm])

  useEffect(() => {
    if (activeTab === 'settings' && !staffIsAdmin) setActiveTab('requests')
  }, [activeTab, staffIsAdmin])

  const handleSwitchTab = useCallback(async (/** @type {PortalTab} */ tabId) => {
    if (tabId === 'settings' && !staffIsAdmin) return
    if (tabId === activeTab && !formOpen) return
    if (formOpen) {
      const ok = await confirmLeave()
      if (!ok) return
      setFormOpen(false)
      setLoadedBlob(null)
      setLoadedBlobKey(null)
      setFormUUID(null)
      unsavedCheckRef.current = () => false
      window.history.pushState({}, '', '/')
    }
    setActiveTab(tabId)
  }, [activeTab, formOpen, confirmLeave, staffIsAdmin])

  const handleOpenGroup = useCallback(async (groupKey) => {
    if (formOpen) {
      const ok = await confirmLeave()
      if (!ok) return
      setFormOpen(false)
      setLoadedBlob(null)
      setLoadedBlobKey(null)
      setFormUUID(null)
      unsavedCheckRef.current = () => false
      window.history.pushState({}, '', '/')
    }
    setPendingGroupKey(groupKey)
    setActiveTab('groups')
  }, [formOpen, confirmLeave])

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

      if (path === '/activate' || path === '/reset') {
        setScreen(path === '/reset' ? 'reset' : 'activate')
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

  if (screen === 'activate' || screen === 'reset') {
    return <ActivatePage purpose={screen === 'reset' ? 'reset' : 'activate'} />
  }

  if (screen === 'fill') {
    return <MiniFormGuest guestToken={guestToken} />
  }

  // ── Tab content helpers ──────────────────────────────────────────────────────

  /** Renders the work area on the requests tab (form open → full-width, else → WorkQueue) */
  const renderRequestsContent = () => (
    <div className="relative flex min-h-0 flex-1">
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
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
          <ListFrame>
            <WorkQueue
              onOpenForm={openFormFromBlob}
              onNewForm={openNewForm}
              onOpenGroup={handleOpenGroup}
              selectedPathname={loadedBlobKey}
              onSaveBeforeLeave={confirmLeave}
            />
          </ListFrame>
        )}
      </main>
    </div>
  )

  return (
    <>
      <ErrorNotice message={portalError} onClose={() => setPortalError('')} />
      <SessionExpiryGuard onExpiredLogout={handleLogout} />
      <div dir="rtl" className="flex h-dvh max-h-dvh flex-col overflow-hidden overscroll-none bg-paper font-sans text-ink">

        {/* ── App header ──────────────────────────────────────────────────── */}
        <header className="shrink-0 bg-header text-white">
          {/* Top bar: brand + logout */}
          <div className={`flex h-11 items-center justify-between border-b border-white/10 ${PAGE_GUTTER}`}>
            <div className="flex min-w-0 items-center gap-3">
              <BrandMark light />
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="shrink-0 rounded-lg px-2 py-1 text-xs text-white/80 hover:bg-white/10 hover:text-white"
            >
              יציאה
            </button>
          </div>

          {/* Tab nav — hidden when a form is open on mobile */}
          <nav aria-label="ניווט ראשי" className={`${formOpen ? 'hidden md:flex' : 'flex'} h-10 items-end gap-0.5 overflow-x-auto ${PAGE_GUTTER} scrollbar-none`}>
            {PORTAL_TABS.filter((tab) => tab.id !== 'settings' || staffIsAdmin).map((tab) => {
              const isActive = activeTab === tab.id && !formOpen
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => { void handleSwitchTab(tab.id) }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`min-w-fit shrink-0 rounded-t-lg px-4 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-paper text-ink shadow-sm'
                      : 'text-white/70 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}
          </nav>
        </header>

        {/* ── Page body ───────────────────────────────────────────────────── */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {activeTab === 'requests' || formOpen
            ? renderRequestsContent()
            : activeTab === 'groups'
              ? (
                <ListFrame>
                  <GroupsArea
                    onOpenForm={openFormFromBlob}
                    onSaveBeforeLeave={confirmLeave}
                    initialGroupKey={pendingGroupKey}
                  />
                </ListFrame>
              )
              : activeTab === 'archive'
                ? (
                  <ListFrame>
                    <Archive
                      onOpenForm={openFormFromBlob}
                      onSaveBeforeLeave={confirmLeave}
                    />
                  </ListFrame>
                )
                : activeTab === 'settings' && staffIsAdmin
                  ? (
                    <div className="min-h-0 w-full flex-1 overflow-y-auto">
                      <Settings />
                    </div>
                  )
                  : null}
        </div>
      </div>
    </>
  )
}
