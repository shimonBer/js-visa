import { useEffect, useState } from 'react'
import BrandMark from './BrandMark.jsx'
import ErrorNotice from './ErrorNotice.jsx'

export default function ActivatePage({ purpose = 'activate' }) {
  const [token, setToken] = useState('')
  const [ready, setReady] = useState(false)
  const [invalid, setInvalid] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const next = params.get('token') || ''
    setToken(next)
    if (!next) {
      setInvalid('הקישור אינו תקף או שפג תוקפו')
      return
    }
    fetch(`/api/staff?action=inspect-link&purpose=${encodeURIComponent(purpose)}&token=${encodeURIComponent(next)}`)
      .then(async (res) => {
        const json = await res.json().catch(() => ({}))
        if (!res.ok || !json.ok) setInvalid(json.error || 'הקישור אינו תקף או שפג תוקפו')
        else setReady(true)
      })
      .catch(() => setInvalid('הקישור אינו תקף או שפג תוקפו'))
  }, [purpose])

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (password !== confirm) {
      setError('הסיסמאות אינן זהות')
      return
    }
    setLoading(true)
    try {
      const res = await fetch('/api/staff?action=set-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password, confirm }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'לא ניתן לשמור סיסמה')
        return
      }
      setDone(json.message || 'הסיסמה נשמרה. אפשר להתחבר כעת')
    } catch (err) {
      setError(err?.message || 'שגיאת רשת')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-paper px-4 font-sans">
      <ErrorNotice message={error} onClose={() => setError('')} />
      <div className="w-full max-w-sm space-y-5 rounded-2xl border border-line bg-white p-6">
        <BrandMark />
        <h1 className="text-xl font-semibold text-ink">
          {purpose === 'reset' ? 'איפוס סיסמה' : 'קביעת סיסמה ראשונה'}
        </h1>
        {invalid && (
          <div className="space-y-3">
            <p className="text-sm text-danger">{invalid}</p>
            <a href="/login" className="text-sm font-semibold text-brand">בקשת קישור חדש</a>
          </div>
        )}
        {done && (
          <div className="space-y-3">
            <p className="text-sm text-ink">{done}</p>
            <a href="/login" className="inline-flex min-h-11 items-center rounded-xl bg-brand px-4 text-sm font-semibold text-white">כניסה</a>
          </div>
        )}
        {ready && !done && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="new-password" className="mb-1 block text-sm font-medium text-slate-700">סיסמה חדשה</label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={15}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-line px-3 py-2.5"
              />
            </div>
            <div>
              <label htmlFor="confirm-password" className="mb-1 block text-sm font-medium text-slate-700">אימות סיסמה</label>
              <input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={15}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-line px-3 py-2.5"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="min-h-11 w-full rounded-xl bg-brand px-4 py-3 text-base font-semibold text-white disabled:opacity-50"
            >
              {loading ? 'שומר…' : 'שמירת סיסמה'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
