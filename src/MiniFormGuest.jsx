import { useEffect, useState } from 'react'
import BrandMark from './BrandMark.jsx'
import DS160IsraelForm from './DS160IsraelForm.jsx'
import { toHebrewError } from './lib/hebrewError.js'

export default function MiniFormGuest({ guestToken }) {
  const [phase, setPhase] = useState('loading')
  const [payload, setPayload] = useState(null)
  const [pathname, setPathname] = useState('')
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    if (!guestToken) {
      setLoadError('קישור לא תקף')
      setPhase('error')
      return undefined
    }
    let cancelled = false
    fetch(`/api/guest-form?token=${encodeURIComponent(guestToken)}`)
      .then((response) => response.json().then((json) => ({ ok: response.ok, json })))
      .then(({ ok, json }) => {
        if (cancelled) return
        if (!ok || !json.payload) {
          setLoadError(json.error || 'קישור לא תקף')
          setPhase('error')
          return
        }
        setPayload(json.payload)
        setPathname(typeof json.pathname === 'string' ? json.pathname : '')
        setPhase('form')
      })
      .catch((error) => {
        if (cancelled) return
        setLoadError(error?.message || 'שגיאת רשת')
        setPhase('error')
      })
    return () => {
      cancelled = true
    }
  }, [guestToken])

  if (phase === 'loading') {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-paper font-sans">
        <p className="text-sm text-slate-500">טוען את השאלון…</p>
      </div>
    )
  }

  if (phase === 'error') {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-paper px-4 font-sans">
        <div className="w-full max-w-sm space-y-3 rounded-2xl border border-line bg-white p-8 text-center">
          <BrandMark subtitle="" />
          <p className="font-semibold text-ink">הקישור אינו תקף</p>
          <p className="text-sm text-slate-500">{toHebrewError(loadError)}</p>
        </div>
      </div>
    )
  }

  const formId = typeof payload?.data?.formUUID === 'string' ? payload.data.formUUID : ''

  return (
    <div dir="rtl" className="min-h-screen bg-paper font-sans">
      <header className="border-b border-white/10 bg-ink px-4 py-3 text-white">
        <BrandMark light subtitle="" />
      </header>
      <DS160IsraelForm
        guestMode
        guestToken={guestToken}
        initialBlob={payload}
        initialBlobKey={pathname}
        formUUID={formId || null}
      />
    </div>
  )
}
