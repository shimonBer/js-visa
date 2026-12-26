import { useEffect, useState } from 'react'
import { authHeaders } from './lib/auth.js'
import ErrorNotice from './ErrorNotice.jsx'

const STATUS_LABEL = {
  active: 'פעיל',
  pending: 'ממתין להפעלה',
  disabled: 'מושבת',
}

export default function UsersSettings() {
  const [users, setUsers] = useState([])
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [migration, setMigration] = useState(null)
  const [deliveryLink, setDeliveryLink] = useState('')

  async function load() {
    const res = await fetch('/api/staff?action=users', { headers: authHeaders(), credentials: 'include' })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || 'לא ניתן לטעון משתמשים')
    setUsers(json.users || [])
    setMigration(json.migration || null)
  }

  useEffect(() => {
    load().catch((err) => setError(err.message))
  }, [])

  async function post(action, body) {
    const res = await fetch(`/api/staff?action=${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      credentials: 'include',
      body: JSON.stringify(body),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || 'הפעולה נכשלה')
    return json
  }

  const filtered = users.filter((user) => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return [user.name, user.email, user.login, user.role, user.status].some((value) => String(value || '').toLowerCase().includes(q))
  })

  return (
    <div className="space-y-4">
      <ErrorNotice message={error} onClose={() => setError('')} />
      <div className="rounded-2xl border border-line bg-surface p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-ink">משתמשי הצוות</h2>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="חיפוש"
          className="mb-4 min-h-10 w-full rounded-xl border border-line px-3 text-sm"
        />
        <div className="space-y-2">
          {filtered.map((user) => (
            <div key={user.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2">
              <div>
                <p className="font-semibold text-ink">{user.name}</p>
                <p className="text-xs text-ink-secondary" dir="ltr">{user.email || user.login}</p>
              </div>
              <div className="text-xs text-ink-secondary">
                {user.role === 'ADMIN' ? 'מנהל מערכת' : 'סוכן'} · {STATUS_LABEL[user.status] || user.status}
                {user.lastLoginAt ? ` · כניסה ${user.lastLoginAt.slice(0, 10)}` : ''}
              </div>
              {!user.shared && user.role !== 'ADMIN' && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="text-xs font-semibold text-brand" onClick={() => post('users-link', { userId: user.id, personalDelivery: true }).then((json) => { setDeliveryLink(json.deliveryLink || ''); setNotice('הופק קישור'); return load() }).catch((err) => setError(err.message))}>
                    {user.status === 'pending' ? 'שליחה חוזרת' : 'איפוס'}
                  </button>
                  {user.status !== 'disabled' ? (
                    <button type="button" className="text-xs font-semibold text-danger" onClick={() => post('users-update', { userId: user.id, status: 'disabled' }).then(load).catch((err) => setError(err.message))}>השבתה</button>
                  ) : (
                    <button type="button" className="text-xs font-semibold text-brand" onClick={() => post('users-update', { userId: user.id, status: 'active' }).then(load).catch((err) => setError(err.message))}>הפעלה מחדש</button>
                  )}
                  <button type="button" className="text-xs font-semibold text-ink-secondary" onClick={() => post('users-update', { userId: user.id, disconnect: true }).then(() => setNotice('החיבורים נותקו')).catch((err) => setError(err.message))}>ניתוק חיבורים</button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <form
        className="space-y-3 rounded-2xl border border-line bg-surface p-5"
        onSubmit={(event) => {
          event.preventDefault()
          post('users-create', { name, email, sendActivation: true })
            .then((json) => {
              setName('')
              setEmail('')
              setDeliveryLink(json.deliveryLink || '')
              setNotice('הסוכן נוסף במצב ממתין להפעלה')
              return load()
            })
            .catch((err) => setError(err.message))
        }}
      >
        <h2 className="text-base font-semibold text-ink">הוספת סוכן</h2>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="שם" required className="min-h-10 w-full rounded-xl border border-line px-3 text-sm" />
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="אימייל" required className="min-h-10 w-full rounded-xl border border-line px-3 text-sm" dir="ltr" />
        <button type="submit" className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white">הוספת סוכן ＋</button>
      </form>

      {deliveryLink && (
        <div className="rounded-xl border border-line bg-slate-50 p-3 text-sm">
          <p className="font-semibold">קישור למסירה אישית</p>
          <p className="mt-1 break-all font-mono text-xs" dir="ltr">{deliveryLink}</p>
        </div>
      )}
      {notice && <p className="text-sm text-ink">{notice}</p>}

      {migration?.sharedLoginEnabled !== false && (
        <div className="rounded-2xl border border-warning/30 bg-warning-soft p-5 text-sm">
          <p className="font-semibold text-warning">סיום המיגרציה</p>
          <p className="mt-1 text-ink-secondary">החשבון המשותף עדיין פעיל כסוכן. הכיבוי ידני בלבד ומשבית את הכניסה המשותפת.</p>
          <button
            type="button"
            className="mt-3 rounded-xl border border-line bg-white px-3 py-2 text-sm font-semibold"
            onClick={() => {
              post('end-migration', {})
                .then((preview) => {
                  const pending = (preview.pending || []).map((user) => user.email).join(', ')
                  const ok = window.confirm(`${preview.warning}\nחשבונות ממתינים: ${pending || 'אין'}`)
                  if (!ok) return null
                  return post('end-migration', { confirm: true })
                })
                .then((result) => {
                  if (result) {
                    setNotice('הכניסה המשותפת הושבתה')
                    return load()
                  }
                  return null
                })
                .catch((err) => setError(err.message))
            }}
          >
            סיום הגישה המשותפת
          </button>
        </div>
      )}
    </div>
  )
}
