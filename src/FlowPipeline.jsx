import MondayLogo, { MondayText } from './MondayLogo.jsx'
import { describeApplicationFlow } from './lib/flowStages.js'

const STATE_LABEL = {
  done: 'הושלם',
  current: 'עכשיו',
  upcoming: 'בהמשך',
  failed: 'נכשל',
}

const BAR = {
  done: 'bg-brand',
  current: 'bg-amber-500',
  upcoming: 'bg-slate-200',
  failed: 'bg-red-500',
}

function StepMark({ index, state }) {
  const base = 'relative z-10 flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold'
  if (state === 'done') {
    return <span className={`${base} bg-brand text-white`}>✓</span>
  }
  if (state === 'failed') {
    return <span className={`${base} bg-red-600 text-white`}>!</span>
  }
  if (state === 'current') {
    return <span className={`${base} bg-white text-brand ring-2 ring-brand`}>{index}</span>
  }
  return <span className={`${base} bg-slate-100 text-slate-400 ring-1 ring-slate-200`}>{index}</span>
}

export default function FlowPipeline({
  record,
  hasTranslation = false,
  focus,
  variant = 'full',
}) {
  const flow = describeApplicationFlow(record, { hasTranslation, focus })

  if (variant === 'compact') {
    return (
      <div data-flow-pipeline="compact" className="min-w-0">
        <ol className="flex items-center gap-1" aria-label="שלבי הבקשה">
          {flow.stages.map((stage) => (
            <li
              key={stage.id}
              className="min-w-0 flex-1"
              aria-current={stage.state === 'current' ? 'step' : undefined}
              title={`${stage.title}: ${STATE_LABEL[stage.state]}`}
            >
              <span className={`block h-1.5 rounded-full ${BAR[stage.state]}`} />
              <span className="sr-only">{stage.label} {STATE_LABEL[stage.state]}</span>
            </li>
          ))}
        </ol>
        <p className="mt-1 truncate text-xs text-slate-600"><MondayText logoSize={12}>{flow.summary}</MondayText></p>
      </div>
    )
  }

  return (
    <div data-flow-pipeline="full" className="min-w-0">
      <ol className="grid grid-cols-4 gap-1" aria-label="שלבי הבקשה">
        {flow.stages.map((stage, index) => (
          <li
            key={stage.id}
            className="min-w-0 text-center"
            aria-current={stage.state === 'current' ? 'step' : undefined}
          >
            <div className="flex justify-center">
              <StepMark index={index + 1} state={stage.state} />
            </div>
            <p className={`mt-1 flex items-center justify-center text-xs font-semibold leading-tight ${
              stage.state === 'upcoming' ? 'text-slate-400' : 'text-ink'
            }`}>
              {stage.id === 'monday'
                ? (
                  <span dir="ltr" className={`inline-flex items-center gap-1 ${stage.state === 'upcoming' ? 'opacity-40' : ''}`}>
                    <MondayLogo size={14} />
                    <span>Monday</span>
                  </span>
                )
                : stage.label}
            </p>
            <p className={`text-[11px] leading-tight ${
              stage.state === 'failed' ? 'text-red-600' : 'text-slate-500'
            }`}>
              {STATE_LABEL[stage.state]}
            </p>
          </li>
        ))}
      </ol>
      <div className={`mt-3 rounded-xl px-3 py-2.5 ${flow.failed ? 'bg-red-50' : 'bg-paper'}`}>
        <p className="text-sm font-semibold text-ink"><MondayText>{flow.nowTitle}</MondayText></p>
        {flow.nowDetail ? (
          <p className="mt-0.5 text-sm leading-5 text-slate-700"><MondayText>{flow.nowDetail}</MondayText></p>
        ) : null}
        {flow.nextText ? (
          <p className="mt-1 text-xs leading-5 text-slate-500"><MondayText>{flow.nextText}</MondayText></p>
        ) : null}
      </div>
    </div>
  )
}
