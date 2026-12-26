/**
 * Settings — הגדרות
 * Shows integration status, field mapping, and activity log.
 */
import { useEffect, useState } from 'react'
import { authHeaders, can, isAdmin } from './lib/auth.js'
import ErrorNotice from './ErrorNotice.jsx'
import UsersSettings from './UsersSettings.jsx'

function StatusDot({ ok, label }) {
  return (
    <span className="flex items-center gap-2 text-sm">
      <span className={`inline-block h-2.5 w-2.5 rounded-full ${ok ? 'bg-success' : 'bg-danger'}`} aria-hidden />
      {label}
    </span>
  )
}

function Section({ title, children }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-5">
      <h2 className="mb-3 text-base font-semibold text-ink">{title}</h2>
      {children}
    </div>
  )
}

export default function Settings() {
  const [config, setConfig] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const allowed = isAdmin()

  useEffect(() => {
    if (!allowed) return undefined
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError('')
      try {
        const res = await fetch('/api/flow-config', { headers: authHeaders() })
        const json = await res.json()
        if (!cancelled) setConfig(json)
      } catch (e) {
        if (!cancelled) setError(e?.message || 'לא ניתן לטעון הגדרות')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [allowed])

  const mondayEnabled = config?.stages?.some?.((s) => s.id === 'monday' && s.enabled !== false) ?? false
  const translationEnabled = config?.stages?.some?.((s) => s.id === 'translation' && s.enabled !== false) ?? true
  const signupEnabled = config?.stages?.some?.((s) => s.id === 'signup' && s.enabled !== false) ?? false
  const ds160Enabled = config?.stages?.some?.((s) => s.id === 'ds-160' && s.enabled !== false) ?? true

  if (!allowed) return null

  return (
    <div dir="rtl" className="min-h-full bg-paper font-sans text-right">
      <ErrorNotice message={error} onClose={() => setError('')} />

      <div className="border-b border-line bg-surface px-4 py-4">
        <h1 className="text-xl font-bold text-ink">הגדרות</h1>
        <p className="mt-0.5 text-sm text-ink-secondary">מצב אינטגרציות ותצורת השלבים</p>
      </div>

      <div className="mx-auto max-w-2xl space-y-4 p-4">

        {loading && (
          <div className="flex items-center justify-center py-12">
            <span className="text-sm text-ink-secondary">טוען הגדרות…</span>
          </div>
        )}

        {!loading && (
          <>
            {can('usersManage') && <UsersSettings />}

            <Section title="שלבי הטיפול">
              <div className="space-y-2">
                <StatusDot ok={translationEnabled} label={`תרגום — ${translationEnabled ? 'פעיל' : 'כבוי'}`} />
                <StatusDot ok={ds160Enabled} label={`מילוי רשמי DS-160 — ${ds160Enabled ? 'פעיל' : 'כבוי'}`} />
                <StatusDot ok={mondayEnabled} label={`סנכרון Monday — ${mondayEnabled ? 'פעיל' : 'כבוי'}`} />
                <StatusDot ok={signupEnabled} label={`הרשמה לשגרירות — ${signupEnabled ? 'פעיל' : 'כבוי'}`} />
              </div>
              <p className="mt-3 text-xs text-ink-secondary">
                לשינוי תצורת השלבים יש לעדכן את Flow Config בצד השרת.
              </p>
            </Section>

            <Section title="אינטגרציה עם Monday">
              <div className="space-y-2 text-sm text-ink-secondary">
                <p>המערכת מקבלת אירועים מ-Monday דרך Webhook.</p>
                <p>כל שינוי סטטוס מפעיל קליטת Item ו-Subitems לפורטל.</p>
                <div className="mt-3 rounded-xl border border-line bg-slate-50 p-3">
                  <p className="text-xs font-mono text-ink-secondary">POST /api/monday/webhook?secret=…</p>
                </div>
              </div>
            </Section>

            <Section title="מדיניות נתונים">
              <div className="space-y-1 text-sm text-ink-secondary">
                <p>המערכת לא מוחקת בקשות, קבוצות, מסמכים או היסטוריה.</p>
                <p>סגירת תיק מעבירה אותו לארכיון בלבד.</p>
                <p>לשחזור תיק ארכיון יש להיכנס לארכיון ולבחור "שחזור".</p>
              </div>
            </Section>

            <Section title="סביבת בדיקות">
              <div className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm">
                <p className="font-semibold text-warning">מצב בדיקות</p>
                <p className="mt-1 text-ink-secondary">
                  להפעלת סביבת בדיקות מבודדת יש להגדיר <code className="rounded bg-slate-100 px-1 font-mono text-xs">TEST_MODE=true</code> בסביבה.
                  תיקי בדיקה לא מתערבבים עם נתונים חיים.
                </p>
              </div>
            </Section>
          </>
        )}
      </div>
    </div>
  )
}
