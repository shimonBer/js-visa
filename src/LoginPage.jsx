import { useEffect, useState } from 'react'
import ErrorNotice from './ErrorNotice.jsx'
import BrandMark from './BrandMark.jsx'
import { setStaffSession, setToken } from './lib/auth.js'
import { numberedStageIndex, visibleFlowStageDefs } from './lib/flowStages.js'
import { useFlowConfig } from './lib/useFlowConfig.js'
import MondayLogo from './MondayLogo.jsx'

const inputClass = 'min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base text-right focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:opacity-50'

export default function LoginPage({ onLogin }) {
  const { stages: flowStages } = useFlowConfig()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [mode, setMode] = useState('login')
  const [firstStep, setFirstStep] = useState('email')
  const [linkMessage, setLinkMessage] = useState('')
  const [doneMessage, setDoneMessage] = useState('')
  const [emailCodeLogin, setEmailCodeLogin] = useState(false)
  const [loginMethod, setLoginMethod] = useState('password')
  const [codeStep, setCodeStep] = useState('email')
  const [codeNotice, setCodeNotice] = useState('')
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetch('/api/staff?action=login-options')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || data?.emailCodeLogin !== true) return
        setEmailCodeLogin(true)
        setLoginMethod('code')
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (cooldown <= 0) return undefined
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  function resetMessages() {
    setError('')
    setLinkMessage('')
    setDoneMessage('')
    setCodeNotice('')
  }

  function finishLogin(json) {
    setToken(json.token)
    setStaffSession(json)
    onLogin()
  }

  async function handleSubmit(e) {
    e.preventDefault()
    resetMessages()
    setLoading(true)
    try {
      const res = await fetch('/api/staff?action=login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: email.trim(), userId: email.trim(), password }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'שגיאת התחברות')
        return
      }
      finishLogin(json)
    } catch (err) {
      setError(err?.message || 'שגיאת רשת')
    } finally {
      setLoading(false)
    }
  }

  async function sendEmailCode() {
    resetMessages()
    setLoading(true)
    try {
      const res = await fetch('/api/staff?action=request-email-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'לא ניתן לשלוח קוד')
        return
      }
      setCodeNotice(json.message || 'אם הכתובת רשומה והחשבון זמין, נשלח קוד בן 6 ספרות')
      setCooldown(Number(json.cooldownSeconds) || 60)
      setCodeStep('code')
    } catch (err) {
      setError(err?.message || 'שגיאת רשת')
    } finally {
      setLoading(false)
    }
  }

  async function handleEmailCodeRequest(e) {
    e.preventDefault()
    await sendEmailCode()
  }

  async function handleEmailCodeVerify(e) {
    e.preventDefault()
    resetMessages()
    setLoading(true)
    try {
      const res = await fetch('/api/staff?action=verify-email-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: email.trim(), code: code.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'הקוד שגוי או שפג תוקפו')
        return
      }
      finishLogin(json)
    } catch (err) {
      setError(err?.message || 'שגיאת רשת')
    } finally {
      setLoading(false)
    }
  }

  async function handleRequestLink(e) {
    e.preventDefault()
    resetMessages()
    setLoading(true)
    try {
      const res = await fetch('/api/staff?action=request-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      setLinkMessage(json.message || 'אם הכתובת רשומה והחשבון זמין, נשלח אליך קישור להמשך')
    } catch (err) {
      setError(err?.message || 'שגיאת רשת')
    } finally {
      setLoading(false)
    }
  }

  async function handleFirstEmail(e) {
    e.preventDefault()
    resetMessages()
    setLoading(true)
    try {
      const res = await fetch('/api/staff?action=first-password-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) {
        setError(json.error || 'לא ניתן לקבוע סיסמה ראשונה לכתובת זו')
        return
      }
      setFirstStep('password')
    } catch (err) {
      setError(err?.message || 'שגיאת רשת')
    } finally {
      setLoading(false)
    }
  }

  async function handleFirstPassword(e) {
    e.preventDefault()
    resetMessages()
    if (password !== confirm) {
      setError('הסיסמאות אינן זהות')
      return
    }
    setLoading(true)
    try {
      const res = await fetch('/api/staff?action=first-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password, confirm }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'לא ניתן לשמור סיסמה')
        return
      }
      setPassword('')
      setConfirm('')
      setMode('login')
      setFirstStep('email')
      setDoneMessage(json.message || 'הסיסמה נשמרה. אפשר להתחבר כעת')
    } catch (err) {
      setError(err?.message || 'שגיאת רשת')
    } finally {
      setLoading(false)
    }
  }

  const usingEmailCode = mode === 'login' && emailCodeLogin && loginMethod === 'code'
  const onSubmit = mode === 'forgot'
    ? handleRequestLink
    : mode === 'first' && firstStep === 'email'
      ? handleFirstEmail
      : mode === 'first'
        ? handleFirstPassword
        : usingEmailCode && codeStep === 'email'
          ? handleEmailCodeRequest
          : usingEmailCode
            ? handleEmailCodeVerify
            : handleSubmit

  return (
    <div dir="rtl" className="flex min-h-screen flex-col-reverse bg-paper font-sans md:grid md:grid-cols-[minmax(0,22rem)_1fr]">
      <ErrorNotice message={error} onClose={() => setError('')} />
      <section className="flex flex-col justify-between bg-ink px-6 py-8 text-white md:px-8 md:py-10">
        <BrandMark light />
        <div className="mt-10 md:mt-0">
          <h1 className="text-2xl font-semibold leading-snug">הגשת ויזה, שלב אחרי שלב</h1>
          <ol className="mt-6 space-y-3">
            {visibleFlowStageDefs(flowStages).map((stage) => (
              <li key={stage.id} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold">
                  {numberedStageIndex(stage.id, flowStages) ?? '·'}
                </span>
                <span>
                  <span className="flex items-center gap-1 text-sm font-semibold">
                    {stage.id === 'monday' ? <MondayLogo size={14} /> : null}
                    {stage.title}
                    {stage.disabled ? <span className="text-xs font-medium text-white/55">כבוי</span> : null}
                  </span>
                  <span className="mt-0.5 block text-xs leading-5 text-white/65">{stage.description}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="flex items-center justify-center px-4 py-10">
        <form onSubmit={onSubmit} className="w-full max-w-sm space-y-5">
          <div>
            <h2 className="text-xl font-semibold text-ink">
              {mode === 'first' ? 'קביעת סיסמה ראשונה' : mode === 'forgot' ? 'שכחתי סיסמה' : 'כניסה לצוות'}
            </h2>
          </div>

          <div>
            <label htmlFor="email" className="mb-1 block text-sm font-medium text-slate-700">
              כתובת אימייל
            </label>
            <input
              id="email"
              type="text"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={loading || (mode === 'first' && firstStep === 'password') || (usingEmailCode && codeStep === 'code')}
              className={inputClass}
              placeholder="agent@example.com"
            />
          </div>

          {usingEmailCode && codeStep === 'code' && (
            <div>
              <p className="mb-3 text-sm text-slate-700">הקלידו את הקוד בן 6 הספרות שנשלח לכתובת.</p>
              <label htmlFor="login-code" className="mb-1 block text-sm font-medium text-slate-700">
                קוד כניסה
              </label>
              <input
                id="login-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                disabled={loading}
                className={`${inputClass} tracking-[0.4em]`}
                dir="ltr"
              />
            </div>
          )}

          {mode === 'login' && !usingEmailCode && (
            <div>
              <label htmlFor="password" className="mb-1 block text-sm font-medium text-slate-700">
                סיסמה
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                className={inputClass}
              />
            </div>
          )}

          {mode === 'first' && firstStep === 'password' && (
            <>
              <div>
                <label htmlFor="new-password" className="mb-1 block text-sm font-medium text-slate-700">
                  סיסמה חדשה
                </label>
                <input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={loading}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="confirm-password" className="mb-1 block text-sm font-medium text-slate-700">
                  אימות סיסמה
                </label>
                <input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  disabled={loading}
                  className={inputClass}
                />
              </div>
            </>
          )}

          {linkMessage && <p className="text-sm text-ink">{linkMessage}</p>}
          {doneMessage && <p className="text-sm text-ink">{doneMessage}</p>}
          {codeNotice && <p className="text-sm text-ink">{codeNotice}</p>}

          <button
            type="submit"
            disabled={loading}
            className="min-h-11 w-full rounded-xl bg-brand px-4 py-3 text-base font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
          >
            {loading
              ? 'שולח…'
              : mode === 'forgot'
                ? 'שליחת קישור'
                : mode === 'first' && firstStep === 'email'
                  ? 'המשך'
                  : mode === 'first'
                    ? 'שמירת סיסמה'
                    : usingEmailCode && codeStep === 'email'
                      ? 'שליחת קוד'
                      : 'כניסה'}
          </button>

          {usingEmailCode && codeStep === 'code' && (
            <div className="space-y-2">
              <button
                type="button"
                className="w-full text-sm font-semibold text-brand disabled:opacity-50"
                disabled={loading || cooldown > 0}
                onClick={() => { void sendEmailCode() }}
              >
                {cooldown > 0 ? `שלח שוב בעוד ${cooldown} שניות` : 'שלח שוב'}
              </button>
              <button
                type="button"
                className="w-full text-sm font-semibold text-brand"
                onClick={() => {
                  setCodeStep('email')
                  setCode('')
                  resetMessages()
                }}
              >
                שינוי כתובת
              </button>
            </div>
          )}

          {mode === 'login' ? (
            <div className="space-y-2">
              {emailCodeLogin && loginMethod === 'code' ? (
                <button
                  type="button"
                  className="w-full text-sm font-semibold text-brand"
                  onClick={() => {
                    setLoginMethod('password')
                    setCode('')
                    setCodeStep('email')
                    resetMessages()
                  }}
                >
                  כניסה עם סיסמה
                </button>
              ) : null}
              {emailCodeLogin && loginMethod === 'password' ? (
                <button
                  type="button"
                  className="w-full text-sm font-semibold text-brand"
                  onClick={() => {
                    setLoginMethod('code')
                    setPassword('')
                    setCode('')
                    setCodeStep('email')
                    resetMessages()
                  }}
                >
                  כניסה עם קוד למייל
                </button>
              ) : null}
              <button
                type="button"
                className="w-full text-sm font-semibold text-brand"
                onClick={() => {
                  setMode('first')
                  setFirstStep('email')
                  setPassword('')
                  setConfirm('')
                  resetMessages()
                }}
              >
                כניסה ראשונה
              </button>
              <button
                type="button"
                className="w-full text-sm font-semibold text-brand"
                onClick={() => {
                  setMode('forgot')
                  setPassword('')
                  resetMessages()
                }}
              >
                שכחתי סיסמה
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="w-full text-sm font-semibold text-brand"
              onClick={() => {
                setMode('login')
                setFirstStep('email')
                setPassword('')
                setConfirm('')
                resetMessages()
              }}
            >
              חזרה לכניסה
            </button>
          )}
        </form>
      </section>
    </div>
  )
}
