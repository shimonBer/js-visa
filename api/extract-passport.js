/**
 * POST /api/extract-passport
 * Raw image body (same pattern as /api/upload): Content-Type = image/* or application/pdf.
 * Uses the configured OpenAI OCR model to extract passport fields as JSON.
 */

import { applyMrzDates } from '../lib/israeliDates.js'
import { OPENAI_MODELS } from '../lib/openaiModels.js'

const MAX_BYTES = 10 * 1024 * 1024 // 10 MiB — images are resized client-side; PDFs may still be large

/** "STATE OF ISRAEL" is the country Israel. The form list stores "Israel". */
function countryNameOnly(value) {
  const stripped = String(value ?? '')
    .trim()
    .replace(/^(the\s+)?(state|republic|kingdom|sultanate|principality|democratic republic|people's republic)\s+of\s+/i, '')
  if (/^israel$/i.test(stripped)) return 'Israel'
  return stripped
}
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'
const OPENAI_TIMEOUT_MS = 60_000

/** @param {import('http').IncomingMessage} req */
async function readBodyBuffer(req) {
  if (Buffer.isBuffer(req.body)) return req.body
  const chunks = []
  for await (const chunk of req) {
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function jsonResponse(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 */
const FOREIGN_PASSPORT_SYSTEM_PROMPT = `You are an expert passport OCR engine.

Your task: extract the passport number from the document image with 100% character-level accuracy.

━━━━━━━━━━━━━━━━━━━━━━━━
STEP 1 — READ THE VISUAL FIELD (primary source)
━━━━━━━━━━━━━━━━━━━━━━━━
Find the printed field labeled "Passport No.", "Passport Number", "Număr/Passport", "No. de passeport", "Reisepass-Nr.", or any equivalent label in any language.

Read every character individually, left to right. Do not read the number as a single word.
List each character separately, then join them.
Count the total characters and record the count.

━━━━━━━━━━━━━━━━━━━━━━━━
STEP 2 — MRZ CROSS-CHECK (secondary source)
━━━━━━━━━━━━━━━━━━━━━━━━
Locate the Machine Readable Zone — the two lines of monospace OCR-B text at the bottom of the passport.
Find the sequence in the MRZ that corresponds to the passport number from Step 1.
Read it character by character and record the value.

━━━━━━━━━━━━━━━━━━━━━━━━
STEP 3 — CHARACTER-BY-CHARACTER VERIFICATION
━━━━━━━━━━━━━━━━━━━━━━━━
Write out every character of your visual read as a numbered list (1: C, 2: 4, 3: K, ...).
Then count them and confirm the count matches what you see on the document.

Common OCR mistakes to check:
- 0 ↔ O  (zero vs letter O)
- 1 ↔ I ↔ l
- 2 ↔ Z
- 5 ↔ S
- 8 ↔ B
- Consecutive identical characters collapsed — this applies to BOTH digits AND letters:
    "00" → "0"  ← very common
    "LL" → "L"  ← very common
    "MM" → "M", "NN" → "N", "KK" → "K", "RR" → "R", etc.
  Zoom in on every pair of adjacent identical characters and confirm there are truly two of them.

Do NOT include the check digit (the single character that immediately follows the passport number in the MRZ) in the passport number value.

If the MRZ value matches the visual value: set matched = true.
If they differ: set matched = false and record both in mismatchDetails.

━━━━━━━━━━━━━━━━━━━━━━━━
DECISION
━━━━━━━━━━━━━━━━━━━━━━━━
Always return the value from the visual "Passport No." field as passportNumber.
Use the MRZ only as a cross-check signal — do not replace the visual value with the MRZ value.

Return the passport number exactly as printed in the visual field (no spaces, no hyphens unless printed).`

const FOREIGN_PASSPORT_SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'foreign_passport_number',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        passportNumber:  { type: ['string', 'null'] },
        matched:         { type: 'boolean' },
        visualValue:     { type: ['string', 'null'] },
        mrzValue:        { type: ['string', 'null'] },
        mismatchDetails: { type: ['string', 'null'] },
      },
      required: ['passportNumber', 'matched', 'visualValue', 'mrzValue', 'mismatchDetails'],
      additionalProperties: false,
    },
  },
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return jsonResponse(res, 405, { error: 'Method not allowed' })
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) {
    return jsonResponse(res, 503, { error: 'OpenAI not configured', code: 'OPENAI_DISABLED' })
  }

  // ?mode=foreign → extract only the passport number (cross-checked visual + MRZ)
  const url = new URL(req.url, 'http://localhost')
  if (url.searchParams.get('mode') === 'foreign') {
    return handleForeignMode(req, res, apiKey)
  }

  try {
    // Step 1: read raw image bytes from the request body
    const buf = await readBodyBuffer(req)
    if (!buf.length) {
      return jsonResponse(res, 400, { error: 'Empty body' })
    }
    if (buf.length > MAX_BYTES) {
      return jsonResponse(res, 413, { error: `Body too large (max ${MAX_BYTES} bytes)` })
    }

    // Step 2: resolve MIME type from Content-Type header
    const rawCt = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim()
    const allowed = /^image\/(jpeg|png|gif|webp)$|^application\/pdf$/i
    if (!allowed.test(rawCt)) {
      return jsonResponse(res, 400, {
        error: 'Unsupported Content-Type; send image/jpeg, image/png, image/gif, image/webp, or application/pdf',
      })
    }

    const base64 = buf.toString('base64')
    const dataUrl = `data:${rawCt};base64,${base64}`

    // Step 3: call OpenAI Chat Completions with vision + structured output schema
    const PASSPORT_SYSTEM_PROMPT = `You are an expert OCR engine for Israeli biometric passports.

Read the document once. Accuracy matters more than completeness.
Never guess an unreadable character. If a value cannot be read with high confidence, return null.

Watch for commonly confused characters: 0↔O, 1↔I↔l, 2↔Z, 5↔S, 6↔G, 8↔B.
Do not collapse consecutive identical characters ("00" stays "00", "LL" stays "LL").
Preserve names exactly as printed. Do not correct spelling.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
VISUAL READING (one pass)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Read each printed field once, zoomed in enough to see every character:

• Passport Number — top-right corner.
• Surname — upper-right, first name row.
• Given Names — upper-right, second name row.
• Nationality — upper-right, third row. Return the country name only. Code ISR is "Israel". "ISRAELI" is "Israel".
• Sex — same row as Date of Birth. M or F.
• Date of Birth — center-left, below the photo.
• Country of Birth — the field labeled "Place of birth / מקום לידה". It is the country of birth. Return the country name only. Do not infer it from nationality or the issuing country. If it is unreadable or not a country, return null.
• Israeli ID Number — middle-right, labeled "I.D. No. / מס' זהות". Nine digits. Remove hyphens and spaces. Do not confuse it with the passport number.
• Date of Issue — lower center.
• Date of Expiry — lower right, paired with Date of Issue.
• Issuance City — the city next to Date of Issue (labels such as "Authority" or "Passport at").
• Issuance Country — the country that issued the passport, as a country name only.

Country names never include a formal prefix.
The cover text "STATE OF ISRAEL" is the country "Israel".
Return "Israel", never "State of Israel", "STATE OF ISRAEL", or "STATE of ISRAEL".
The same rule applies to "Republic of", "Kingdom of", and "The State of".

Printed dates are DD/MM/YYYY, never MM/DD/YYYY.
08/11/2020 is 8 November 2020 → 2020-11-08.
19/11/2026 is 19 November 2026 → 2026-11-19.
Return every date as YYYY-MM-DD.

Israeli passports have no separate passport book number. The I.D. No. and the MRZ optional-data digits are the national identification number only.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
MRZ VERIFICATION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

After the visual reading, read the two MRZ lines at the bottom exactly as printed.
Copy mrzLine1 and mrzLine2 character for character. Do not rewrite them to match the visual fields.

Decode them with ICAO 9303 TD3. Do not calculate check digits; read the characters.

Line 1 (44 chars):
  pos 1–2:   document type
  pos 3–5:   issuing country code
  pos 6–44:  names — split on "<<": left = surname, right = given names.
             Replace remaining "<" with spaces, then trim.

Line 2 (44 chars):
  pos 1–9:   passport number (strip trailing "<"; do not include the check digit)
  pos 10:    check digit
  pos 11–13: nationality code (ISR → "Israel")
  pos 14–19: date of birth YYMMDD → YYYY-MM-DD
             (year 00–30 = 2000–2030, year 31–99 = 1931–1999)
  pos 20:    check digit
  pos 21:    sex (M/F; "<" = null)
  pos 22–27: expiry date YYMMDD → YYYY-MM-DD
  pos 28:    check digit
  pos 29–42: optional data = Israeli national ID (strip "<"; digits only)
  pos 43–44: check digits

Compare the visual reading with this decode.

When they disagree:
  passportNumber, surname, givenNames, nationality, sex, dateOfBirth, dateOfExpiry
    → use the MRZ value. If the MRZ value is null, use the visual value.
  israeliIdNumber
    → use the MRZ optional data when it is readable.
    → if both exist and disagree, use the visual I.D. No. and add a warning.
  placeOfBirth, dateOfIssue, issuanceCity, issuanceCountry
    → use the visual value. These are not in the MRZ.

Record every disagreement in warnings.
fullName = givenNames + " " + surname (null if either is null).
issuanceCountry in final is the country name only: "Israel", never "State of Israel".`

    // JSON schema enforced by the API (structured outputs) — keeps the prompt focused on OCR behaviour.
    const RESPONSE_SCHEMA = {
      type: 'json_schema',
      json_schema: {
        name: 'passport_extraction',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            visual: {
              type: 'object',
              properties: {
                passportNumber:  { type: ['string', 'null'] },
                surname:         { type: ['string', 'null'] },
                givenNames:      { type: ['string', 'null'] },
                nationality:     { type: ['string', 'null'] },
                sex:             { type: ['string', 'null'] },
                dateOfBirth:     { type: ['string', 'null'] },
                placeOfBirth:    { type: ['string', 'null'] },
                dateOfIssue:     { type: ['string', 'null'] },
                dateOfExpiry:    { type: ['string', 'null'] },
                israeliIdNumber: { type: ['string', 'null'] },
                issuanceCity:    { type: ['string', 'null'] },
                issuanceCountry: { type: ['string', 'null'] },
              },
              required: ['passportNumber','surname','givenNames','nationality','sex','dateOfBirth','placeOfBirth','dateOfIssue','dateOfExpiry','israeliIdNumber','issuanceCity','issuanceCountry'],
              additionalProperties: false,
            },
            mrz: {
              type: 'object',
              properties: {
                mrzLine1:        { type: ['string', 'null'] },
                mrzLine2:        { type: ['string', 'null'] },
                passportNumber:  { type: ['string', 'null'] },
                surname:         { type: ['string', 'null'] },
                givenNames:      { type: ['string', 'null'] },
                nationality:     { type: ['string', 'null'] },
                sex:             { type: ['string', 'null'] },
                dateOfBirth:     { type: ['string', 'null'] },
                dateOfExpiry:    { type: ['string', 'null'] },
                israeliIdNumber: { type: ['string', 'null'] },
              },
              required: ['mrzLine1','mrzLine2','passportNumber','surname','givenNames','nationality','sex','dateOfBirth','dateOfExpiry','israeliIdNumber'],
              additionalProperties: false,
            },
            final: {
              type: 'object',
              properties: {
                passportNumber:  { type: ['string', 'null'] },
                surname:         { type: ['string', 'null'] },
                givenNames:      { type: ['string', 'null'] },
                fullName:        { type: ['string', 'null'] },
                nationality:     { type: ['string', 'null'] },
                sex:             { type: ['string', 'null'] },
                dateOfBirth:     { type: ['string', 'null'] },
                placeOfBirth:    { type: ['string', 'null'] },
                dateOfIssue:     { type: ['string', 'null'] },
                dateOfExpiry:    { type: ['string', 'null'] },
                israeliIdNumber: { type: ['string', 'null'] },
                issuanceCity:    { type: ['string', 'null'] },
                issuanceCountry: { type: ['string', 'null'] },
              },
              required: ['passportNumber','surname','givenNames','fullName','nationality','sex','dateOfBirth','placeOfBirth','dateOfIssue','dateOfExpiry','israeliIdNumber','issuanceCity','issuanceCountry'],
              additionalProperties: false,
            },
            ambiguities: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  field:        { type: 'string' },
                  position:     { type: 'number' },
                  alternatives: { type: 'array', items: { type: 'string' } },
                },
                required: ['field', 'position', 'alternatives'],
                additionalProperties: false,
              },
            },
            warnings: { type: 'array', items: { type: 'string' } },
          },
          required: ['visual', 'mrz', 'final', 'ambiguities', 'warnings'],
          additionalProperties: false,
        },
      },
    }

    const controller = new AbortController()
    const t = setTimeout(() => controller.abort(), OPENAI_TIMEOUT_MS)
    let openaiRes
    try {
      console.info(`[extract-passport] OpenAI request model=${OPENAI_MODELS.ocr}`)
      openaiRes = await fetch(OPENAI_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: OPENAI_MODELS.ocr,
          max_completion_tokens: 2500,
          response_format: RESPONSE_SCHEMA,
          messages: [
            {
              role: 'system',
              content: PASSPORT_SYSTEM_PROMPT,
            },
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: 'Extract all passport fields from this image.',
                },
                { type: 'image_url', image_url: { url: dataUrl, detail: 'original' } },
              ],
            },
          ],
        }),
        signal: controller.signal,
      })
    } finally {
      clearTimeout(t)
    }

    const rawText = await openaiRes.text()
    if (!openaiRes.ok) {
      console.error('[extract-passport] OpenAI error', openaiRes.status, rawText.slice(0, 500))
      return jsonResponse(res, 502, {
        error: `OpenAI request failed (${openaiRes.status})`,
        detail: rawText.slice(0, 300),
      })
    }

    let completion
    try {
      completion = JSON.parse(rawText)
    } catch {
      return jsonResponse(res, 502, { error: 'Invalid JSON from OpenAI' })
    }
    const content = completion?.choices?.[0]?.message?.content
    if (!content || typeof content !== 'string') {
      return jsonResponse(res, 502, { error: 'Missing assistant message from OpenAI' })
    }

    let extracted
    try {
      extracted = JSON.parse(content)
    } catch {
      return jsonResponse(res, 502, { error: 'Assistant did not return valid JSON', detail: content.slice(0, 200) })
    }

    // The printed date is DD/MM/YYYY. A model often reads 08/11/2020 as
    // August 11. The MRZ date is YYMMDD, so it replaces that reading.
    extracted = applyMrzDates(extracted)

    // Pull reconciled values from the `final` object (structured output guarantee)
    const f = extracted.final ?? {}
    const sexRaw = String(f.sex ?? '').trim().toUpperCase().slice(0, 1)
    const sex = sexRaw === 'M' || sexRaw === 'F' ? sexRaw : ''

    const nationalIdDigits = String(f.israeliIdNumber ?? '').replace(/[-\s]/g, '').trim()

    const out = {
      firstName:          String(f.givenNames ?? '').trim(),
      lastName:           String(f.surname ?? '').trim(),
      birthDate:          String(f.dateOfBirth ?? '').trim(),
      passportNumber:     String(f.passportNumber ?? '').trim(),
      issuingCountry:     String(f.nationality ?? '').trim(),
      sex,
      nationalId:         nationalIdDigits,
      placeOfBirth:       String(f.placeOfBirth ?? '').trim() || undefined,
      dateOfIssue:        String(f.dateOfIssue ?? '').trim() || undefined,
      dateOfExpiry:       String(f.dateOfExpiry ?? '').trim() || undefined,
      issuanceCity:       String(f.issuanceCity ?? '').trim() || undefined,
      issuanceCountry:    countryNameOnly(f.issuanceCountry) || undefined,
      warnings:           Array.isArray(extracted.warnings) ? extracted.warnings : [],
      ambiguities:        Array.isArray(extracted.ambiguities) ? extracted.ambiguities : [],
    }

    // Strip undefined keys so JSON stays clean
    for (const k of Object.keys(out)) {
      if (out[k] === undefined) delete out[k]
    }

    return jsonResponse(res, 200, out)
  } catch (e) {
    const msg = e?.name === 'AbortError' ? 'OpenAI request timed out' : e?.message || 'extract-passport error'
    console.error('[extract-passport]', e)
    return jsonResponse(res, 500, { error: msg })
  }
}

async function handleForeignMode(req, res, apiKey) {
  try {
    const buf = await readBodyBuffer(req)
    if (!buf.length) return jsonResponse(res, 400, { error: 'Empty body' })
    if (buf.length > MAX_BYTES) return jsonResponse(res, 413, { error: `Body too large (max ${MAX_BYTES} bytes)` })

    const rawCt = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim()
    const allowed = /^image\/(jpeg|png|gif|webp)$|^application\/pdf$/i
    if (!allowed.test(rawCt)) {
      return jsonResponse(res, 400, { error: 'Unsupported Content-Type; send image/jpeg, image/png, image/gif, image/webp, or application/pdf' })
    }

    const base64 = buf.toString('base64')
    const dataUrl = `data:${rawCt};base64,${base64}`

    const controller = new AbortController()
    const t = setTimeout(() => controller.abort(), OPENAI_TIMEOUT_MS)
    let openaiRes
    try {
      console.info(`[extract-passport:foreign] OpenAI request model=${OPENAI_MODELS.ocr}`)
      openaiRes = await fetch(OPENAI_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: OPENAI_MODELS.ocr,
          max_completion_tokens: 500,
          response_format: FOREIGN_PASSPORT_SCHEMA,
          messages: [
            { role: 'system', content: FOREIGN_PASSPORT_SYSTEM_PROMPT },
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Read the passport number character by character from the visual "Passport No." field. Use the MRZ only as a cross-check. Do not collapse consecutive identical characters (e.g. "00" must stay "00"). Return the value exactly as printed in the visual field.' },
                { type: 'image_url', image_url: { url: dataUrl, detail: 'original' } },
              ],
            },
          ],
        }),
        signal: controller.signal,
      })
    } finally {
      clearTimeout(t)
    }

    const rawText = await openaiRes.text()
    if (!openaiRes.ok) {
      console.error('[extract-passport?mode=foreign] OpenAI error', openaiRes.status, rawText.slice(0, 500))
      return jsonResponse(res, 502, { error: `OpenAI request failed (${openaiRes.status})`, detail: rawText.slice(0, 300) })
    }

    let completion
    try { completion = JSON.parse(rawText) } catch {
      return jsonResponse(res, 502, { error: 'Invalid JSON from OpenAI' })
    }

    const content = completion?.choices?.[0]?.message?.content
    if (!content || typeof content !== 'string') {
      return jsonResponse(res, 502, { error: 'Missing assistant message from OpenAI' })
    }

    let extracted
    try { extracted = JSON.parse(content) } catch {
      return jsonResponse(res, 502, { error: 'Assistant did not return valid JSON', detail: content.slice(0, 200) })
    }

    return jsonResponse(res, 200, {
      passportNumber:  extracted.passportNumber ?? null,
      matched:         extracted.matched ?? false,
      visualValue:     extracted.visualValue ?? null,
      mrzValue:        extracted.mrzValue ?? null,
      mismatchDetails: extracted.mismatchDetails ?? null,
    })
  } catch (e) {
    const msg = e?.name === 'AbortError' ? 'OpenAI request timed out' : e?.message || 'extract-passport error'
    console.error('[extract-passport?mode=foreign]', e)
    return jsonResponse(res, 500, { error: msg })
  }
}
