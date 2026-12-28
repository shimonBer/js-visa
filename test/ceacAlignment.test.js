import assert from 'node:assert/strict'
import test from 'node:test'

import { SYSTEM_PROMPT } from '../api/translate-form.js'

test('translation prompt keeps the CEAC payer, marital, and security mappings', () => {
  assert.match(SYSTEM_PROMPT, /נשוי אזרחית → Married/)
  assert.match(SYSTEM_PROMPT, /איחוד אזרחי → Civil Union\/Domestic Partnership/)
  assert.match(SYSTEM_PROMPT, /אחר → Other/)
  assert.match(SYSTEM_PROMPT, /PRESENT_EMPLOYER/)
  assert.match(SYSTEM_PROMPT, /EMPLOYER_IN_US/)
  assert.match(SYSTEM_PROMPT, /Field: illegalStayInUS/)
  assert.doesNotMatch(SYSTEM_PROMPT, /Field: visaViolation/)
  assert.doesNotMatch(SYSTEM_PROMPT, /Field: removalHearing/)
  assert.doesNotMatch(SYSTEM_PROMPT, /Field: failedToAttendHearing/)
  assert.doesNotMatch(SYSTEM_PROMPT, /Field: publicSchoolWithoutReimbursement/)
  assert.match(SYSTEM_PROMPT, /interviewLocation "jerusalem" → Jerusalem/)
  assert.match(SYSTEM_PROMPT, /972 \+ 0543344505 → 972543344505/)
  assert.match(SYSTEM_PROMPT, /spouseBirthCityDoNotKnow is true → DO NOT KNOW/)
  assert.match(SYSTEM_PROMPT, /current high-school student has not finished/)
  assert.match(SYSTEM_PROMPT, /Do not override an explicit hasEducation "no"/)
})
