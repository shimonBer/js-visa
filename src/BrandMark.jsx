export default function BrandMark({ light = false, subtitle = 'בקשות DS-160' }) {
  const dot = light ? 'bg-white' : 'bg-brand'
  return (
    <div className={`flex items-center gap-2.5 ${light ? 'text-white' : 'text-ink'}`}>
      <span className="grid grid-cols-2 gap-0.5" aria-hidden="true">
        <span className={`h-2 w-2 rounded-[2px] ${dot}`} />
        <span className={`h-2 w-2 rounded-[2px] ${dot} opacity-70`} />
        <span className={`h-2 w-2 rounded-[2px] ${dot} opacity-40`} />
        <span className={`h-2 w-2 rounded-[2px] ring-1 ${light ? 'bg-transparent ring-white/50' : 'bg-transparent ring-brand/40'}`} />
      </span>
      <span className="leading-none">
        <span className="block text-sm font-semibold tracking-[0.16em]">JVISA</span>
        {subtitle ? (
          <span className={`mt-0.5 block text-[11px] ${light ? 'text-white/65' : 'text-slate-500'}`}>
            {subtitle}
          </span>
        ) : null}
      </span>
    </div>
  )
}
