import MondayLogo, { MondayText } from './MondayLogo.jsx'
import { describeApplicationFlow, liveStageIds } from './lib/flowStages.js'

const STATE_LABEL = {
  done: 'הושלם',
  current: 'עכשיו',
  upcoming: 'בהמשך',
  failed: 'נכשל',
  disabled: 'כבוי',
}

const BAR = {
  done: 'bg-brand',
  current: 'bg-amber-500',
  upcoming: 'bg-slate-200',
  failed: 'bg-red-500',
  disabled: 'bg-slate-100 ring-1 ring-inset ring-slate-300',
}

function isWorking(stage, liveIds) {
  if (stage.state === 'done' || stage.state === 'failed' || stage.state === 'disabled') return false
  return liveIds.includes(stage.id)
}

function RerunIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden="true">
      <path
        d="M13.25 8A5.25 5.25 0 1 1 11.6 4.1"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M11.7 1.9v2.7H9"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function StepMark({ index, state, working, size = 'md', background = false }) {
  const base = size === 'sm'
    ? 'relative z-10 flex h-[1.875rem] w-[1.875rem] shrink-0 items-center justify-center rounded-full text-[15px] font-semibold'
    : 'relative z-10 flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold'
  if (state === 'done') {
    return <span className={`${base} bg-brand text-white`}>✓</span>
  }
  if (state === 'failed') {
    return <span className={`${base} bg-red-600 text-white`}>!</span>
  }
  if (background) {
    return <span className={`${base} ${working ? 'stage-blink' : 'bg-slate-100 text-slate-400 ring-1 ring-slate-200'}`}>·</span>
  }
  if (working) {
    return <span className={`${base} stage-blink`}>{index}</span>
  }
  if (state === 'current') {
    return <span className={`${base} bg-white text-brand ring-2 ring-brand`}>{index}</span>
  }
  if (state === 'disabled') {
    return <span className={`${base} bg-slate-50 text-slate-300 ring-1 ring-slate-200`}>–</span>
  }
  return <span className={`${base} bg-slate-100 text-slate-400 ring-1 ring-slate-200`}>{index}</span>
}

const RERUN_STAGES = new Set(['i94', 'translation', 'official', 'monday', 'signup'])

export default function FlowPipeline({
  record,
  hasTranslation = false,
  focus,
  variant = 'full',
  activeStage = '',
  onRerunStage,
  rerunning = false,
}) {
  const flow = describeApplicationFlow(record, { hasTranslation, focus })
  const liveIds = liveStageIds(record, activeStage)
  let stepCursor = 0
  const shownStages = flow.stages
    .filter((stage) => stage.state !== 'disabled')
    .map((stage) => {
      const step = stage.background ? null : ++stepCursor
      return { ...stage, step }
    })

  if (variant === 'header') {
    return (
      <div data-flow-pipeline="header" className="min-w-0">
        <ol dir="rtl" className="flex items-center gap-3" aria-label="שלבי הבקשה">
          {shownStages.map((stage) => (
            <li
              key={stage.id}
              className={`flex min-w-0 flex-1 items-center justify-center gap-1 ${stage.state === 'disabled' ? 'opacity-60' : ''}`}
              aria-current={stage.state === 'current' ? 'step' : undefined}
              aria-disabled={stage.state === 'disabled' ? 'true' : undefined}
              aria-busy={isWorking(stage, liveIds) ? 'true' : undefined}
              title={`${stage.title}: ${STATE_LABEL[stage.state]}`}
            >
              <StepMark index={stage.step} state={stage.state} working={isWorking(stage, liveIds)} size="sm" background={stage.background} />
              <span className={`truncate text-base font-semibold leading-none ${
                stage.state === 'upcoming' || stage.state === 'disabled' ? 'text-slate-400' : 'text-ink'
              }`}>
                {stage.id === 'monday'
                  ? (
                    <span dir="ltr" className={`inline-flex items-center gap-1 ${stage.state === 'upcoming' ? 'opacity-40' : ''}`}>
                      <MondayLogo size={18} />
                      <span>Monday</span>
                    </span>
                  )
                  : stage.id === 'signup'
                    ? <span dir="ltr">{stage.label}</span>
                    : stage.label}
              </span>
              {stage.state === 'failed' && onRerunStage && RERUN_STAGES.has(stage.id) && (
                <button
                  type="button"
                  title="הרץ מחדש"
                  aria-label="הרץ מחדש"
                  disabled={rerunning}
                  onClick={() => onRerunStage(stage.id)}
                  className="flex h-[1.875rem] w-[1.875rem] shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-ink disabled:opacity-40"
                >
                  <RerunIcon />
                </button>
              )}
            </li>
          ))}
        </ol>
      </div>
    )
  }

  if (variant === 'compact') {
    return (
      <div data-flow-pipeline="compact" className="min-w-0">
        <ol className="flex items-center gap-1" aria-label="שלבי הבקשה">
          {shownStages.map((stage) => (
            <li
              key={stage.id}
              className="min-w-0 flex-1"
              aria-current={stage.state === 'current' ? 'step' : undefined}
              aria-disabled={stage.state === 'disabled' ? 'true' : undefined}
              aria-busy={isWorking(stage, liveIds) ? 'true' : undefined}
              title={`${stage.title}: ${STATE_LABEL[stage.state]}`}
            >
              <span className={`block h-1.5 rounded-full ${isWorking(stage, liveIds) ? 'stage-blink' : BAR[stage.state]}`} />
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
      <ol
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${Math.max(shownStages.length, 1)}, minmax(0, 1fr))` }}
        aria-label="שלבי הבקשה"
      >
        {shownStages.map((stage) => (
          <li
            key={stage.id}
            className={`min-w-0 text-center ${stage.state === 'disabled' ? 'opacity-60' : ''}`}
            aria-current={stage.state === 'current' ? 'step' : undefined}
            aria-disabled={stage.state === 'disabled' ? 'true' : undefined}
            aria-busy={isWorking(stage, liveIds) ? 'true' : undefined}
          >
            <div className="flex justify-center">
              <StepMark index={stage.step} state={stage.state} working={isWorking(stage, liveIds)} background={stage.background} />
            </div>
            <p className={`mt-1 flex items-center justify-center text-xs font-semibold leading-tight ${
              stage.state === 'upcoming' || stage.state === 'disabled' ? 'text-slate-400' : 'text-ink'
            }`}>
              {stage.id === 'monday'
                ? (
                  <span dir="ltr" className={`inline-flex items-center gap-1 ${stage.state === 'upcoming' ? 'opacity-40' : ''}`}>
                    <MondayLogo size={14} />
                    <span>Monday</span>
                  </span>
                )
                : stage.id === 'signup'
                  ? <span dir="ltr">{stage.label}</span>
                  : stage.label}
            </p>
            <p className={`text-[11px] leading-tight ${
              stage.state === 'failed' ? 'text-red-600' : 'text-slate-500'
            }`}>
              {STATE_LABEL[stage.state]}
            </p>
            {stage.state === 'failed' && onRerunStage && RERUN_STAGES.has(stage.id) && (
              <button
                type="button"
                title="הרץ מחדש"
                aria-label="הרץ מחדש"
                disabled={rerunning}
                onClick={() => onRerunStage(stage.id)}
                className="mx-auto mt-1.5 flex h-5 w-5 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-ink disabled:opacity-40"
              >
                <RerunIcon />
              </button>
            )}
          </li>
        ))}
      </ol>
    </div>
  )
}
