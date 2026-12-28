import { useEffect, useRef, useState } from 'react'
import { can } from './lib/auth.js'
import { deleteFormFromCloud } from './lib/formBlob.js'

export function GroupNameEditor({ name, canRename, onSave, className = '' }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const [saving, setSaving] = useState(false)
  const cancelRef = useRef(false)

  useEffect(() => {
    if (!editing) setDraft(name)
  }, [name, editing])

  async function commit() {
    if (cancelRef.current) {
      cancelRef.current = false
      setDraft(name)
      setEditing(false)
      return
    }
    const next = draft.replace(/\s+/g, ' ').trim()
    setEditing(false)
    if (!next || next === name) {
      setDraft(name)
      return
    }
    setSaving(true)
    try {
      await onSave(next)
    } catch (err) {
      setDraft(name)
      throw err
    } finally {
      setSaving(false)
    }
  }

  if (!canRename) return <span className={className}>{name}</span>
  if (!editing) {
    return (
      <button
        type="button"
        title="לחצו לשינוי השם"
        className={`${className} rounded px-0.5 text-right hover:bg-slate-100 hover:underline`}
        onClick={(event) => {
          event.stopPropagation()
          setEditing(true)
        }}
      >
        {saving ? 'שומר…' : name}
      </button>
    )
  }
  return (
    <input
      autoFocus
      value={draft}
      aria-label="שם הקבוצה"
      onChange={(event) => setDraft(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onBlur={() => { void commit().catch(() => {}) }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          cancelRef.current = true
          event.currentTarget.blur()
        }
      }}
      className="min-w-[8rem] max-w-full rounded border border-brand bg-white px-1.5 py-0.5 text-sm font-semibold text-ink"
    />
  )
}

export function DeleteFormButton({ form, busy = false, onDeleted, onError }) {
  const [deleting, setDeleting] = useState(false)
  if (!can('documentsDelete')) return null
  const label = form?.displayName || 'טופס'

  return (
    <button
      type="button"
      disabled={busy || deleting}
      title={`מחיקת ${label}`}
      aria-label={`מחיקת ${label}`}
      className="shrink-0 rounded-lg border border-line px-1.5 py-1 text-xs text-ink-secondary hover:border-red-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
      onClick={(event) => {
        event.stopPropagation()
        if (!window.confirm(`למחוק לצמיתות את "${label}"?`)) return
        setDeleting(true)
        deleteFormFromCloud(form.pathname)
          .then(() => onDeleted?.(form))
          .catch((err) => onError?.(err?.message || 'מחיקה נכשלה'))
          .finally(() => setDeleting(false))
      }}
    >
      {deleting ? '…' : 'מחק'}
    </button>
  )
}
