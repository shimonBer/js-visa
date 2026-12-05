/** The monday.com mark: three rounded bars. Decorative; the surrounding text keeps the name for screen readers. */
export default function MondayLogo({ size = 14, className = '' }) {
  const height = size
  const width = Math.round(size * (16 / 14))
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 16 16"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
    >
      <rect x="1" y="6.2" width="3.5" height="8.3" rx="1.75" fill="#ff3d57" />
      <rect x="6.25" y="1.4" width="3.5" height="13.1" rx="1.75" fill="#ffcb00" />
      <rect x="11.5" y="4.2" width="3.5" height="10.3" rx="1.75" fill="#00ca72" />
    </svg>
  )
}

/** Replace the word Monday (and monday.com) with the logo, leaving the rest of the sentence. */
export function MondayText({ children, logoSize = 14 }) {
  const text = String(children ?? '')
  const parts = text.split(/(monday(?:\.com)?)/i)
  return parts.map((part, index) => (
    /^monday(?:\.com)?$/i.test(part)
      ? <MondayLogo key={index} size={logoSize} className="mx-0.5 align-[-2px]" />
      : <span key={index}>{part}</span>
  ))
}
