/**
 * Review PDF built from the bot's sections. Money commas exist only here.
 * Translator notes are never drawn. Hebrew uses an embedded font and a simple RTL shape.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

const PAGE_W = 612
const PAGE_H = 792
const MARGIN = 48
const LABEL_W = 250
const GAP = 14
const SIZE = 9
const LINE_H = 12

const COLOR_HEADER_BG = rgb(0.22, 0.27, 0.68)
const COLOR_HEADER_TEXT = rgb(1, 1, 1)
const COLOR_MISSING = rgb(0.82, 0.22, 0.12)
const COLOR_LABEL = rgb(0.18, 0.22, 0.42)
const COLOR_BODY = rgb(0.08, 0.08, 0.1)
const COLOR_RULE = rgb(0.78, 0.8, 0.88)
const COLOR_HEADING = rgb(0.12, 0.16, 0.32)

const NOTO_SANS_TTF_URL =
  'https://raw.githubusercontent.com/googlefonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-Regular.ttf'
const HEBREW = /[\u0590-\u05FF]/

/** @type {Uint8Array | null | undefined} */
let cachedNotoBytes

async function getNotoSansBytes() {
  if (cachedNotoBytes !== undefined) return cachedNotoBytes
  try {
    const res = await fetch(NOTO_SANS_TTF_URL)
    if (!res.ok) {
      cachedNotoBytes = null
      return null
    }
    cachedNotoBytes = new Uint8Array(await res.arrayBuffer())
    return cachedNotoBytes
  } catch {
    cachedNotoBytes = null
    return null
  }
}

export function formatMoneyDisplay(value) {
  const raw = String(value ?? '').trim().replace(/,/g, '')
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return String(value ?? '')
  const negative = raw.startsWith('-')
  const body = negative ? raw.slice(1) : raw
  const [int, frac] = body.split('.')
  const withCommas = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${negative ? '-' : ''}${withCommas}${frac ? `.${frac}` : ''}`
}

/** Visual order for a LTR canvas. Hebrew runs are reversed; Latin and digits stay in order. */
export function shapePdfText(text) {
  const raw = String(text ?? '')
  if (!HEBREW.test(raw)) return raw
  const tokens = raw.match(/[\u0590-\u05FF]+|[^\u0590-\u05FF]+/g) || [raw]
  return tokens.reverse().map((token) => (
    HEBREW.test(token) ? [...token].reverse().join('') : token
  )).join('')
}

/**
 * How one section row is drawn. Does not change the stored review text.
 * @returns {{ kind: 'heading' | 'label' | 'pair', label: string, value: string, missing: boolean }}
 */
export function displayRow(row) {
  const type = row?.type === 'money' || row?.type === 'heading' ? row.type : ''
  const label = String(row?.label || '')
  const value = row?.value == null ? '' : String(row.value)
  if (type === 'heading' || value === '') {
    return { kind: type === 'heading' ? 'heading' : 'label', label, value: '', missing: false }
  }
  const shown = type === 'money' ? formatMoneyDisplay(value) : value
  return { kind: 'pair', label, value: shown, missing: shown.includes('MISSING') || shown.includes('❗') }
}

function sanitizePdfText(value) {
  let out = ''
  for (const ch of String(value || '')) {
    const code = ch.codePointAt(0)
    if (code == null) continue
    if (code > 0xffff) continue
    if (code === 9 || code >= 32) out += ch
  }
  return out
}

function sanitizeWinAnsi(value) {
  let out = ''
  for (const ch of String(value || '')) {
    const code = ch.codePointAt(0) || 0
    if (code === 10 || code === 13 || code === 9) {
      out += ' '
      continue
    }
    if (code >= 32 && code <= 255) out += ch
    else if (code === 0x2013 || code === 0x2014) out += '-'
    else if (code === 0x2018 || code === 0x2019) out += "'"
    else if (code === 0x201c || code === 0x201d) out += '"'
    else out += ' '
  }
  return out
}

function wrapLine(text, font, size, maxWidth) {
  const prepared = String(text || '').replace(/\s+/g, ' ').trim()
  if (!prepared) return ['']
  const words = prepared.split(' ')
  const lines = []
  let line = ''
  const pushWord = (word) => {
    if (font.widthOfTextAtSize(word, size) <= maxWidth) {
      line = word
      return
    }
    let buf = ''
    for (const ch of word) {
      const next = buf + ch
      if (buf && font.widthOfTextAtSize(next, size) > maxWidth) {
        lines.push(buf)
        buf = ch
      } else {
        buf = next
      }
    }
    line = buf
  }
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (font.widthOfTextAtSize(next, size) <= maxWidth) line = next
    else {
      if (line) lines.push(line)
      pushWord(word)
    }
  }
  if (line) lines.push(line)
  return lines.length ? lines : ['']
}

async function addImagePage(pdfDoc, font, image, caption, unicode) {
  const page = pdfDoc.addPage([PAGE_W, PAGE_H])
  const maxW = PAGE_W - 40
  const maxH = PAGE_H - 64
  const scale = Math.min(maxW / image.width, maxH / image.height, 1)
  const w = image.width * scale
  const h = image.height * scale
  page.drawImage(image, {
    x: (PAGE_W - w) / 2,
    y: (PAGE_H - h) / 2 - 12,
    width: w,
    height: h,
  })
  const cap = (unicode ? sanitizePdfText(caption) : sanitizeWinAnsi(caption)).slice(0, 180)
  page.drawText(cap || 'Attachment', { x: MARGIN, y: PAGE_H - 28, size: 9, font, color: COLOR_BODY })
}

/**
 * @param {{
 *   applicantName?: string,
 *   formId?: string,
 *   generatedAt?: string,
 *   sections?: { title?: string, rows?: object[] }[],
 *   documents?: { field?: string, fileName?: string, mimeType?: string, bytes?: Uint8Array }[],
 *   fontBytes?: Uint8Array | null,
 * }} input
 */
export async function buildReviewPdf(input = {}) {
  const pdfDoc = await PDFDocument.create()
  const requestedFont = Object.hasOwn(input, 'fontBytes') ? input.fontBytes : await getNotoSansBytes()
  let textFont = await pdfDoc.embedFont(StandardFonts.Helvetica)
  let unicode = false
  if (requestedFont && requestedFont.length > 0) {
    try {
      textFont = await pdfDoc.embedFont(requestedFont, { subset: true })
      unicode = true
    } catch {
      textFont = await pdfDoc.embedFont(StandardFonts.Helvetica)
    }
  }
  let bold = textFont
  try {
    bold = unicode ? textFont : await pdfDoc.embedFont(StandardFonts.HelveticaBold)
  } catch {
    bold = textFont
  }
  const prepare = (value) => {
    const shaped = shapePdfText(value)
    return unicode ? sanitizePdfText(shaped) : sanitizeWinAnsi(shaped)
  }

  let page = pdfDoc.addPage([PAGE_W, PAGE_H])
  let y = PAGE_H - MARGIN
  const valueW = PAGE_W - MARGIN * 2 - LABEL_W - GAP

  function newPage() {
    page = pdfDoc.addPage([PAGE_W, PAGE_H])
    y = PAGE_H - MARGIN
  }
  function need(height) {
    if (y < MARGIN + height) newPage()
  }
  function draw(text, x, yPos, { size = SIZE, font = textFont, color = COLOR_BODY } = {}) {
    page.drawText(text || ' ', { x, y: yPos, size, font, color })
  }

  const title = prepare(`DS-160 Review - ${input.applicantName || 'Applicant'} (${input.formId || ''})`)
  need(36)
  draw(title, MARGIN, y, { size: 14, font: bold, color: COLOR_LABEL })
  y -= 16
  if (input.generatedAt) {
    draw(prepare(String(input.generatedAt)), MARGIN, y, { size: 9, color: COLOR_LABEL })
    y -= 14
  }
  page.drawLine({
    start: { x: MARGIN, y: y + 4 },
    end: { x: PAGE_W - MARGIN, y: y + 4 },
    thickness: 1,
    color: COLOR_RULE,
  })
  y -= 16

  for (const section of Array.isArray(input.sections) ? input.sections : []) {
    need(36)
    const barH = 20
    page.drawRectangle({
      x: MARGIN,
      y: y - barH + 4,
      width: PAGE_W - 2 * MARGIN,
      height: barH,
      color: COLOR_HEADER_BG,
    })
    draw(prepare(String(section?.title || '')), MARGIN + 8, y - barH + 9, { size: 10, font: bold, color: COLOR_HEADER_TEXT })
    y -= barH + 10

    for (const row of Array.isArray(section?.rows) ? section.rows : []) {
      const cell = displayRow(row)
      if (cell.kind === 'heading' || cell.kind === 'label') {
        const lines = wrapLine(prepare(cell.label), bold, SIZE, PAGE_W - 2 * MARGIN)
        need(lines.length * LINE_H + 6)
        for (const line of lines) {
          draw(line, MARGIN, y, { font: cell.kind === 'heading' ? bold : textFont, color: COLOR_HEADING })
          y -= LINE_H
        }
        y -= 4
        continue
      }
      const labels = wrapLine(prepare(cell.label), textFont, SIZE, LABEL_W)
      const values = wrapLine(prepare(cell.value), textFont, SIZE, valueW)
      const rows = Math.max(labels.length, values.length)
      need(rows * LINE_H + 8)
      const color = cell.missing ? COLOR_MISSING : COLOR_BODY
      for (let i = 0; i < rows; i += 1) {
        if (labels[i]) draw(labels[i], MARGIN, y, { color: COLOR_LABEL })
        if (values[i]) {
          const shown = values[i]
          const width = textFont.widthOfTextAtSize(shown || ' ', SIZE)
          const x = HEBREW.test(cell.value) ? MARGIN + LABEL_W + GAP + Math.max(0, valueW - width) : MARGIN + LABEL_W + GAP
          draw(shown, x, y, { color })
        }
        y -= LINE_H
      }
      page.drawLine({
        start: { x: MARGIN, y: y + 3 },
        end: { x: PAGE_W - MARGIN, y: y + 3 },
        thickness: 0.4,
        color: COLOR_RULE,
      })
      y -= 6
    }
    y -= 8
  }

  for (const doc of Array.isArray(input.documents) ? input.documents : []) {
    const bytes = doc?.bytes
    if (!bytes?.length) continue
    const mime = String(doc.mimeType || '').split(';')[0].trim().toLowerCase()
    const caption = `Attachment: ${doc.field || 'document'} — ${doc.fileName || ''}`.trim()
    try {
      if (mime === 'application/pdf') {
        const captionPage = pdfDoc.addPage([PAGE_W, PAGE_H])
        captionPage.drawText((prepare(caption).slice(0, 180)) || 'Attachment', {
          x: MARGIN,
          y: PAGE_H - MARGIN,
          size: 11,
          font: textFont,
          color: COLOR_BODY,
        })
        const src = await PDFDocument.load(bytes)
        const copied = await pdfDoc.copyPages(src, src.getPageIndices())
        copied.forEach((copiedPage) => pdfDoc.addPage(copiedPage))
        continue
      }
      if (mime === 'image/jpeg' || mime === 'image/jpg') {
        const image = await pdfDoc.embedJpg(bytes)
        await addImagePage(pdfDoc, textFont, image, caption, unicode)
        continue
      }
      if (mime === 'image/png') {
        const image = await pdfDoc.embedPng(bytes)
        await addImagePage(pdfDoc, textFont, image, caption, unicode)
        continue
      }
    } catch (err) {
      console.warn('[ds160-review-pdf] attachment skipped', doc?.field || '', err?.message || err)
    }
  }

  return pdfDoc.save()
}
