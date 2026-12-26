import { clientJourneyStates } from './lib/submissionRounds.js'

function StepMark({ index, state }) {
  const base = 'relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold'
  if (state === 'done') return <span className={`${base} bg-brand text-white`}>✓</span>
  if (state === 'current') return <span className={`${base} bg-white text-brand ring-2 ring-brand`}>{index}</span>
  return <span className={`${base} bg-slate-100 text-slate-400 ring-1 ring-slate-200`}>{index}</span>
}

export default function ClientJourney({ step = 1, compact = false }) {
  const states = clientJourneyStates(step)
  return (
    <div className="overflow-x-auto">
    <ol className={`flex items-start ${compact ? 'min-w-[28rem]' : 'min-w-[34rem]'}`} aria-label="מה קורה אחר כך" dir="rtl">
      {states.map((item, index) => {
        const number = index + 1
        const quiet = item.state === 'upcoming'
        const lineReached = item.state === 'done' || item.state === 'current'
        return (
          <li
            key={item.id}
            className={`flex min-w-0 items-start ${index > 0 ? 'flex-1' : 'shrink-0'}`}
            aria-current={item.state === 'current' ? 'step' : undefined}
          >
            {index > 0 && (
              <span
                aria-hidden="true"
                className={`mx-1.5 mt-3 h-px min-w-3 flex-1 ${lineReached ? 'bg-brand/60' : 'bg-slate-200'}`}
              />
            )}
            <span className="flex shrink-0 flex-col items-center gap-1">
              <span className="flex items-center gap-1.5">
                <StepMark index={number} state={item.state} />
                {!compact && (
                  <span className={`max-w-[7.5rem] text-xs leading-4 ${quiet ? 'font-medium text-slate-400' : 'font-semibold text-ink'}`}>
                    {item.label}
                  </span>
                )}
              </span>
              {compact && (
                <span className={`max-w-[6.5rem] text-center text-[11px] leading-4 ${quiet ? 'font-medium text-slate-400' : 'font-semibold text-ink'}`}>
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
