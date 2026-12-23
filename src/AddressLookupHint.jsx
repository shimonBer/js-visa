export default function AddressLookupHint({ hints, name }) {
  const text = hints?.[name]
  if (!text) return null
  return <span className="text-xs text-slate-500 mt-1" dir="rtl">{text}</span>
}
