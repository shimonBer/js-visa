import { groupMissingFields, SHOW_MISSING_FIELDS_LABEL } from './lib/missingFieldJump.js'

export function MissingFieldsList({
  id = 'missing-fields-list',
  fields = [],
  activeField = '',
  onJump,
}) {
  const groups = groupMissingFields(fields)
  if (!groups.length) return null
  return (
    <div id={id} dir="rtl" role="region" aria-label={SHOW_MISSING_FIELDS_LABEL} className="max-h-64 overflow-y-auto rounded-xl border border-amber-200 bg-white shadow-lg">
      <p className="sticky top-0 border-b border-amber-100 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-950">
        {SHOW_MISSING_FIELDS_LABEL}
      </p>
      {groups.map((group) => (
        <div key={group.title}>
          <p className="px-3 pt-2 text-xs font-semibold text-slate-500">{group.title}</p>
          <ul>
            {group.items.map((item) => {
              const active = item.field === activeField
              return (
                <li key={item.field}>
                  <button
                    type="button"
                    onClick={() => onJump?.(item.field)}
                    aria-current={active ? 'true' : undefined}
                    className={`min-h-10 w-full px-3 py-1.5 text-right text-sm ${active ? 'bg-amber-50 font-semibold text-amber-950' : 'text-slate-800 hover:bg-amber-50'}`}
                  >
                    {item.label}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}
