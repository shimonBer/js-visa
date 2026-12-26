import MondayLogo, { MondayText } from './MondayLogo.jsx'
import { isStageEnabled, isStageRetryable } from '../lib/flowConfig.js'
import { describeApplicationFlow, liveStageIds } from './lib/flowStages.js'

const STATE_LABEL = {
  done: 'הושלם',
  current: 'עכשיו',
  upcoming: 'בהמשך',
  failed: 'נכשל',
  existing: 'המשתמש כבר קיים',
  disabled: 'כבוי',
}

const BAR = {
  done: 'bg-brand',
  current: 'bg-amber-500',
  upcoming: 'bg-slate-200',
  failed: 'bg-red-500',
  existing: 'bg-amber-500',
  disabled: 'bg-slate-100 ring-1 ring-inset ring-slate-300',
}

function isWorking(stage, liveIds) {
  if (stage.state === 'done' || stage.state === 'failed' || stage.state === 'existing' || stage.state === 'disabled') return false
  return liveIds.includes(stage.id)
}

function modeLabel(mode) {
  if (mode === 'auto') return 'אוטומטי'
  if (mode === 'manual') return 'ידני'
  return ''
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
  const base = size === 'xs'
    ? 'relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold'
    : size === 'sm'
    ? 'relative z-10 flex h-[1.875rem] w-[1.875rem] shrink-0 items-center justify-center rounded-full text-[15px] font-semibold'
    : 'relative z-10 flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold'
  if (state === 'done') {
    return <span className={`${base} bg-brand text-white`}>✓</span>
  }
  if (state === 'failed') {
    return <span className={`${base} bg-red-600 text-white`}>!</span>
  }
  if (state === 'existing') {
    return <span className={`${base} bg-amber-500 text-white`}>·</span>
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

function canRetry(stage, liveIds, config, staff, onRerunStage) {
  if (!staff || !onRerunStage) return false
  if (!isStageRetryable(config, stage.id)) return false
  if (stage.state !== 'done' && stage.state !== 'failed' && stage.state !== 'existing') return false
  if (isWorking(stage, liveIds) || liveIds.includes(stage.id)) return false
  return true
}

function canStart(stage, liveIds, staff, onRerunStage, stages) {
  if (!staff || !onRerunStage) return false
  if (stage.mode !== 'manual' || stage.id === 'filling') return false
  if (isWorking(stage, liveIds) || liveIds.includes(stage.id)) return false
  if (stage.state === 'done' || stage.state === 'failed' || stage.state === 'existing' || stage.state === 'disabled') return false
  if (stage.state === 'current') return true
  if (stage.state !== 'upcoming') return false
  if (stage.background) return true
  if (stage.id === 'monday') {
    const official = stages.find((item) => item.id === 'ds-160')
    return !official || official.state === 'done' || official.state === 'disabled'
  }
  return false
}

function RetryButton({ busy, onClick, inline = false, label = 'הרץ שוב' }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={busy}
      onClick={onClick}
      className={`${inline ? '' : 'mx-auto mt-1.5 '}inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-ink disabled:opacity-40`}
    >
      <RerunIcon />
      <span>{label}</span>
    </button>
  )
}

function stageTitle(stage, staff) {
  const mode = staff ? modeLabel(stage.mode) : ''
  const reason = stage.failureNote ? ` · ${stage.failureNote}` : ''
  const base = `${stage.title}: ${STATE_LABEL[stage.state] || ''}${reason}`
  return mode ? `${base} · ${mode}` : base
}

function StageFailureReason({ stage, align = 'center' }) {
  if (stage.id !== 'signup' || (stage.state !== 'failed' && stage.state !== 'existing') || !stage.failureDetail) return null
  return (
    <span
      data-signup-failure=""
      role="status"
      className={`mt-1 whitespace-normal text-[11px] font-medium leading-snug ${
        stage.state === 'existing' ? 'text-amber-800' : 'text-red-700'
      } ${
        align === 'start' ? 'block max-w-full text-right' : 'max-w-[12rem] text-center'
      }`}
    >
      {stage.state === 'existing' ? (stage.failureNote || 'המשתמש כבר קיים') : stage.failureDetail}
    </span>
  )
}

export default function FlowPipeline({
  record,
  hasTranslation = false,
  focus,
  variant = 'full',
  activeStage = '',
  onRerunStage,
  rerunning = false,
  config,
  staff = false,
}) {
  const flow = describeApplicationFlow(record, { hasTranslation, focus, config })
  const liveIds = liveStageIds(record, activeStage)
  let stepCursor = 0
  const shownStages = flow.stages
    .filter((stage) => stage.state !== 'disabled')
    .map((stage) => {
      const step = stage.background ? null : ++stepCursor
      return { ...stage, step }
    })

  if (variant === 'header') {
    const pipelineStages = shownStages.filter((stage) => !stage.background)
    const backgroundStages = shownStages.filter((stage) => stage.background)
    return (
      <div data-flow-pipeline="header" dir="rtl" className="flex min-w-0 items-center gap-3">
        <div className="min-w-0 flex-1 overflow-x-auto md:overflow-visible">
          <ol className="flex w-max min-w-full items-start md:w-full" aria-label="שלבי הבקשה">
            {pipelineStages.map((stage, index) => {
              const quiet = stage.state === 'upcoming' || stage.state === 'disabled'
              const labelClass = `whitespace-nowrap text-[13px] leading-none ${quiet ? 'font-medium text-slate-400' : 'font-semibold text-ink'}`
              const previous = pipelineStages[index - 1]
              const start = canStart(stage, liveIds, staff, onRerunStage, shownStages)
              const retry = canRetry(stage, liveIds, config, staff, onRerunStage)
              return (
                <li
                  key={stage.id}
                  className={`flex items-start ${index > 0 ? 'min-w-0 flex-1' : 'shrink-0'}`}
                  aria-current={stage.state === 'current' ? 'step' : undefined}
                  aria-disabled={stage.state === 'disabled' ? 'true' : undefined}
                  aria-busy={isWorking(stage, liveIds) ? 'true' : undefined}
                  title={stageTitle(stage, staff)}
                >
                  {index > 0 && (
                    <span
                      aria-hidden="true"
                      className={`mx-2 mt-3 h-px w-6 shrink-0 md:w-auto md:min-w-4 md:flex-1 ${previous?.state === 'done' ? 'bg-brand/60' : 'bg-slate-200'}`}
                    />
                  )}
                  <span className="flex shrink-0 flex-col items-center">
                    <span className="flex items-center gap-1.5">
                      <StepMark index={stage.step} state={stage.state} working={isWorking(stage, liveIds)} size="xs" />
                      {stage.id === 'monday' ? (
                        <span dir="ltr" className={`${labelClass} inline-flex items-center gap-1 ${stage.state === 'upcoming' ? 'opacity-40' : ''}`}>
                          <MondayLogo size={14} />
                          <span>Monday</span>
                        </span>
                      ) : stage.id === 'signup' ? (
                        <span dir="ltr" className={labelClass}>{stage.label}</span>
                      ) : (
                        <span className={labelClass}>{stage.label}</span>
                      )}
                    </span>
                    <StageFailureReason stage={stage} />
                    {(start || retry) && (
                      <RetryButton
                        busy={rerunning}
                        label={start ? 'לחץ להרצה' : 'הרץ שוב'}
                        onClick={() => onRerunStage(stage.id)}
                      />
                    )}
                  </span>
                </li>
              )
            })}
          </ol>
        </div>
        {backgroundStages.length > 0 && (
          <div className="flex shrink-0 items-start gap-2">
            {backgroundStages.map((stage) => {
              const working = isWorking(stage, liveIds)
              const dot = working
                ? 'stage-blink h-2 w-2 rounded-full'
                : stage.state === 'done'
                  ? 'h-2 w-2 rounded-full bg-emerald-500'
                  : stage.state === 'failed'
                    ? 'h-2 w-2 rounded-full bg-red-500'
                    : stage.state === 'existing'
                      ? 'h-2 w-2 rounded-full bg-amber-500'
                      : 'h-2 w-2 rounded-full bg-slate-300'
              const statusWord = working
                ? 'רץ'
                : stage.state === 'done'
                  ? 'הושלם'
                  : stage.state === 'failed'
                    ? 'נכשל'
                    : stage.state === 'existing'
                      ? 'המשתמש כבר קיים'
                      : 'ברקע'
              const start = canStart(stage, liveIds, staff, onRerunStage, shownStages)
              const retry = canRetry(stage, liveIds, config, staff, onRerunStage)
              return (
                <span key={stage.id} className="flex flex-col items-center">
                  <span
                    title={stageTitle(stage, staff)}
                    aria-busy={working ? 'true' : undefined}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600"
                  >
                    <span aria-hidden="true" className={dot} />
                    <span className="whitespace-nowrap">{stage.label} ({statusWord})</span>
                  </span>
                  {(start || retry) && (
                    <RetryButton
                      busy={rerunning}
                      label={start ? 'לחץ להרצה' : 'הרץ שוב'}
                      onClick={() => onRerunStage(stage.id)}
                    />
                  )}
                </span>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  if (variant === 'compact') {
    return (
      <div data-flow-pipeline="compact" className="min-w-0">
        <ol className="flex items-start gap-1" aria-label="שלבי הבקשה">
          {shownStages.map((stage) => (
            <li
              key={stage.id}
              className="flex min-w-0 flex-1 flex-col"
              aria-current={stage.state === 'current' ? 'step' : undefined}
              aria-disabled={stage.state === 'disabled' ? 'true' : undefined}
              aria-busy={isWorking(stage, liveIds) ? 'true' : undefined}
              title={stageTitle(stage, staff)}
            >
              <span className={`block h-1.5 rounded-full ${isWorking(stage, liveIds) ? 'stage-blink' : BAR[stage.state]}`} />
              <span className="sr-only">{stage.failureNote || `${stage.label} ${STATE_LABEL[stage.state]}`}</span>
              <StageFailureReason stage={stage} align="start" />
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
            title={stageTitle(stage, staff)}
          >
            <div className="flex justify-center">
              <StepMark index={stage.step} state={stage.state} working={isWorking(stage, liveIds)} background={stage.background} />
            </div>
            <p className={`mt-1 flex items-center justify-center text-xs font-semibold leading-tight ${
              stage.state === 'upcoming' || stage.state === 'disabled' ? 'text-slate-500' : 'text-ink'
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
              {staff && modeLabel(stage.mode) ? (
                <span className="ms-1 text-xs font-medium text-slate-500">{modeLabel(stage.mode)}</span>
              ) : null}
            </p>
            <p className={`text-[11px] leading-tight ${
              stage.state === 'failed' ? 'text-red-600' : stage.state === 'existing' ? 'text-amber-800' : 'text-slate-500'
            }`}>
              {STATE_LABEL[stage.state]}
            </p>
            <StageFailureReason stage={stage} />
            {(canStart(stage, liveIds, staff, onRerunStage, shownStages) || canRetry(stage, liveIds, config, staff, onRerunStage)) && (
              <RetryButton
                busy={rerunning}
                label={canStart(stage, liveIds, staff, onRerunStage, shownStages) ? 'לחץ להרצה' : 'הרץ שוב'}
                onClick={() => onRerunStage(stage.id)}
              />
            )}
          </li>
        ))}
      </ol>
    </div>
  )
}
