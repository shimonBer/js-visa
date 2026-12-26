import assert from 'node:assert/strict'
import test from 'node:test'

import { toHebrewError } from '../src/lib/hebrewError.js'

test('translates OpenAI 429', () => {
  assert.equal(
    toHebrewError('OpenAI request failed (429)'),
    'הבקשה ל-OpenAI נכשלה. יותר מדי בקשות כרגע. נסה שוב בעוד כמה רגעים.',
  )
})

test('keeps Hebrew messages', () => {
  assert.equal(toHebrewError('שגיאת תרגום'), 'שגיאת תרגום')
})

test('translates an English fragment inside a Hebrew sentence', () => {
  assert.equal(
    toHebrewError('שמירה הצליחה, אבל העלאת הקבצים נכשלה: Upload failed (500)'),
    'שמירה הצליחה, אבל העלאת הקבצים נכשלה: העלאת הקובץ נכשלה. תקלה בשרת. נסה שוב.',
  )
})

test('keeps an unknown English reason instead of hiding it', () => {
  assert.equal(
    toHebrewError('something exploded on the server'),
    'אירעה שגיאה: something exploded on the server',
  )
})

test('uses the status code and keeps the original reason', () => {
  assert.equal(
    toHebrewError('upstream boom (503)'),
    'אירעה שגיאה. השירות לא זמין כרגע. נסה שוב בעוד כמה רגעים. (upstream boom (503))',
  )
})

test('shows the Hebrew error field from a JSON API body', () => {
  assert.equal(toHebrewError('{"error":"החיבור בוטל"}'), 'החיבור בוטל')
})
