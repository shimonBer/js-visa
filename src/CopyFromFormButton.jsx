import { createContext, useContext, useState } from 'react'
import CopyFromFormPicker from './CopyFromFormPicker.jsx'
import { applySectionValues, COPYABLE_SECTIONS } from './lib/copyFromFormSections.js'

/**
 * Drop-in control: "העתק מטופס אחר" + modal + apply into react-hook-form.
 *
 * @param {{
 *   sectionId: string,
 *   setValue: (name: string, value: unknown, opts?: object) => void,
 *   excludePathname?: string | null,
 *   excludeFormId?: string | null,
 *   onCopied?: (meta: { pathname: string, displayName: string }, values: Record<string, unknown>) => void,
 *   className?: string,
 * }} props
 */
export default function CopyFromFormButton({
  sectionId,
  setValue,
  excludePathname,
  excludeFormId,
  onCopied,
  className = '',
}) {
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState('')

  if (!COPYABLE_SECTIONS[sectionId]) return null

  return (
    <div className={`flex flex-col items-end gap-1 ${className}`}>
      <button
        type="button"
        onClick={() => {
          setNotice('')
          setOpen(true)
        }}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-paper"
      >
        העתק מטופס אחר
      </button>
      {notice && (
        <p className="text-xs text-green-700 bg-green-50 border border-green-200 rounded-md px-2 py-1 max-w-[14rem] text-right">
          {notice}
        </p>
      )}
      <CopyFromFormPicker
        open={open}
        onClose={() => setOpen(false)}
        sectionId={sectionId}
        excludePathname={excludePathname}
        excludeFormId={excludeFormId}
        onCopy={(values, meta) => {
          applySectionValues(setValue, values)
          setNotice(`הועתק מטופס: ${meta.displayName || 'טופס אחר'}`)
          onCopied?.(meta, values)
        }}
      />
    </div>
  )
}

/**
 * Section title row with copy button on the left (RTL).
 *
 * @param {{
 *   as?: 'h2' | 'h3' | 'p',
 *   title: React.ReactNode,
 *   titleClassName?: string,
 *   sectionId: string,
 *   setValue: (name: string, value: unknown, opts?: object) => void,
 *   excludePathname?: string | null,
 *   excludeFormId?: string | null,
 *   onCopied?: (meta: { pathname: string, displayName: string }, values: Record<string, unknown>) => void,
 *   wrapClassName?: string,
 * }} props
 */
export const GuestModeContext = createContext(false)

const GUEST_SECTION_HINTS = {
  address: 'הכתובת שבה אתם גרים עכשיו. כתבו אותה כמו בחשבון או במכתב רשמי.',
  contact: 'טלפון ודוא"ל שבהם אפשר להשיג אתכם. אלה הפרטים שייכנסו לבקשה.',
  travel: 'לאן טסים, מתי, לכמה זמן, ומי משלם על הנסיעה.',
  priorVisits: 'אם ביקרתם בארה"ב בעבר, ציינו את התאריכים. אם לא, סמנו שלא.',
  usContact: 'אדם או ארגון בארה"ב שאפשר לפנות אליו לגבי הביקור. אם אין, סמנו שלא רלוונטי.',
  family: 'פרטי בני משפחה כפי שהם מופיעים בתעודות. אם פרט לא ידוע, סמנו זאת במקום להשאיר ריק.',
  employment: 'העבודה או הלימודים הנוכחיים. אם אתם לא עובדים, בחרו את המצב המתאים והשלימו את מה שמבקשים.',
  education: 'מקומות הלימוד מאז תיכון, מהחדש לישן.',
  security: 'ענו כן או לא לפי האמת. אם עניתם כן, הוסיפו הסבר קצר.',
  social: 'אם יש לכם חשבון ברשת חברתית, ציינו את הפלטפורמה ואת שם המשתמש.',
  interview: 'בחרו את השגרירות שבה תרצו להתראיין, אם מתבקש.',
}

export function SectionCopyHeader({
  as: Tag = 'h2',
  title,
  titleClassName,
  sectionId,
  setValue,
  excludePathname,
  excludeFormId,
  onCopied,
  wrapClassName = '',
}) {
  const guestMode = useContext(GuestModeContext)
  const defaultTitleClass =
    Tag === 'h2'
      ? 'text-2xl font-bold text-gray-800'
      : Tag === 'h3'
        ? 'font-bold text-lg text-gray-800'
        : 'text-sm font-semibold text-gray-700'
  const hint = guestMode ? GUEST_SECTION_HINTS[sectionId] : ''

  return (
    <div className={wrapClassName}>
      <div
        className={`flex items-start justify-between gap-3 ${Tag === 'h2' ? 'border-b pb-2' : ''}`}
      >
        <Tag className={`${titleClassName || defaultTitleClass} pt-0.5`}>{title}</Tag>
        {guestMode ? null : (
          <CopyFromFormButton
            sectionId={sectionId}
            setValue={setValue}
            excludePathname={excludePathname}
            excludeFormId={excludeFormId}
            onCopied={onCopied}
          />
        )}
      </div>
      {hint ? <p className="text-sm leading-6 text-slate-600">{hint}</p> : null}
    </div>
  )
}
