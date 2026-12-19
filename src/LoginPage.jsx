import { useState } from 'react'
import ErrorNotice from './ErrorNotice.jsx'
import BrandMark from './BrandMark.jsx'
import { setToken } from './lib/auth.js'
import { numberedStageIndex, visibleFlowStageDefs } from './lib/flowStages.js'
import { useFlowConfig } from './lib/useFlowConfig.js'
import MondayLogo from './MondayLogo.jsx'

export default function LoginPage({ onLogin }) {
  const { stages: flowStages } = useFlowConfig()
  const [userId, setUserId] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await fetch('/api/guest-form?action=login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: userId.trim(), password }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'שגיאת התחברות')
        return
      }
      setToken(json.token)
      onLogin()
    } catch (e) {
      setError(e?.message || 'שגיאת רשת')
    } finally {
      setLoading(false)
    }
  }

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
        <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-5">
          <div>
            <h2 className="text-xl font-semibold text-ink">כניסה למערכת</h2>
            <p className="mt-1 text-sm text-slate-500">לצוות הסוכנות</p>
          </div>

          <div>
            <label htmlFor="userId" className="mb-1 block text-sm font-medium text-slate-700">
              שם משתמש
            </label>
            <input
              id="userId"
              type="text"
              autoComplete="username"
              required
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              disabled={loading}
              className="min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base text-right focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:opacity-50"
              placeholder="user_id"
            />
          </div>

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
              className="min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base text-right focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:opacity-50"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="min-h-11 w-full rounded-xl bg-brand px-4 py-3 text-base font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
          >
            {loading ? 'מתחבר…' : 'כניסה'}
          </button>
        </form>
      </section>
    </div>
  )
}
