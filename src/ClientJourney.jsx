const STEPS = [
  { id: 'fill', label: 'מילוי ואימות מסמכים' },
  { id: 'review', label: 'בדיקת צוות JVisa' },
  { id: 'ds160', label: 'הפקת DS-160 רשמי' },
  { id: 'interview', label: 'קביעת ראיון בשגרירות' },
]

function StepMark({ index, state }) {
  const base = 'relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold'
  if (state === 'done') return <span className={`${base} bg-brand text-white`}>✓</span>
  if (state === 'current') return <span className={`${base} bg-white text-brand ring-2 ring-brand`}>{index}</span>
  return <span className={`${base} bg-slate-100 text-slate-400 ring-1 ring-slate-200`}>{index}</span>
}

export default function ClientJourney({ step = 1, compact = false }) {
  const current = Math.min(Math.max(Number(step) || 1, 1), STEPS.length)
  return (
    <div className="overflow-x-auto">
    <ol className={`flex items-start ${compact ? 'min-w-[36rem]' : 'min-w-[44rem]'}`} aria-label="מה קורה אחר כך" dir="rtl">
      {STEPS.map((item, index) => {
        const number = index + 1
        const state = number < current ? 'done' : number === current ? 'current' : 'upcoming'
        const quiet = state === 'upcoming'
        return (
          <li
            key={item.id}
            className={`flex min-w-0 items-start ${index > 0 ? 'flex-1' : 'shrink-0'}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            {index > 0 && (
              <span
                aria-hidden="true"
                className={`mx-1.5 mt-3 h-px min-w-3 flex-1 ${number <= current ? 'bg-brand/60' : 'bg-slate-200'}`}
              />
            )}
            <span className="flex shrink-0 flex-col items-center gap-1">
              <span className="flex items-center gap-1.5">
                <StepMark index={number} state={state} />
                {!compact && (
                  <span className={`max-w-[7.5rem] text-xs leading-4 ${quiet ? 'font-medium text-slate-400' : 'font-semibold text-ink'}`}>
                    {item.label}
                  </span>
                )}
              </span>
              {compact && (
                <span className={`max-w-[5.5rem] text-center text-[11px] leading-4 ${quiet ? 'font-medium text-slate-400' : 'font-semibold text-ink'}`}>
                  {item.label}
                </span>
              )}
            </span>
          </li>
        )
      })}
    </ol>
    </div>
  )
}

export function JourneyDetails({ step = 1 }) {
  return (
    <div className="space-y-3">
      <ClientJourney step={step} />
      <ol className="space-y-1.5 text-sm leading-6 text-slate-700">
        <li>1. ממלאים את השאלון ומאשרים את פרטי המסמכים.</li>
        <li>2. צוות JVisa בודק ומתרגם.</li>
        <li>3. מופק טופס DS-160 רשמי, עם מספר אישור וקובצי PDF.</li>
        <li>4. נקבע ראיון בשגרירות.</li>
      </ol>
    </div>
  )
}

export function PostSubmitCard({ kind = 'initial' }) {
  const resubmit = kind === 'correction' || kind === 'after_refusal'
  return (
    <section className="rounded-2xl border border-brand/25 bg-white p-4 shadow-sm" dir="rtl" aria-label="הטופס התקבל">
      <p className="text-xs font-semibold text-brand">מה קורה אחר כך</p>
      <h2 className="mt-1 text-lg font-bold text-ink">הטופס התקבל לבדיקה</h2>
      <p className="mt-2 text-sm leading-6 text-slate-700">
        הפרטים נשלחו לבדיקה ולתרגום. הם עדיין לא הוגשו לשגרירות.
      </p>
      <div className="mt-4">
        <ClientJourney step={2} compact />
      </div>
      <ol className="mt-4 space-y-1.5 text-sm leading-6 text-slate-700">
        <li>בדיקה ותרגום על ידי צוות JVisa</li>
        <li>הפקת טופס DS-160 רשמי</li>
        <li>עדכון עם מספר אישור וקובצי PDF</li>
        <li>קביעת ראיון בשגרירות</li>
      </ol>
      <p className="mt-3 rounded-xl bg-brand-soft px-3 py-2 text-sm leading-6 text-brand-dark">
        אין צורך בפעולה כרגע — נעדכן אותך אם חסר פרט.
      </p>
      {resubmit && (
        <p className="mt-2 text-sm leading-6 text-slate-700">
          היסטוריית ההגשות נשמרת. לסבב החדש יופק מספר אישור DS-160 חדש.
        </p>
      )}
    </section>
  )
}
