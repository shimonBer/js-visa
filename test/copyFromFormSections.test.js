import assert from 'node:assert/strict'
import test from 'node:test'

import { extractSectionFromPayload } from '../src/lib/copyFromFormSections.js'
import { translatorRewritesIntake } from '../src/lib/ds160TranslateClient.js'

test('education copy leaves military service and firearms skills on the source form', () => {
  const values = extractSectionFromPayload({
    data: {
      hasEducation: 'yes',
      educationRecords: [{ institutionName: 'School' }],
      hasSpecializedSkills: 'yes',
      specializedSkillsDescription: 'FIREARMS MILITARY TRAINING',
      militaryService: [{ country: 'Israel', branch: 'IDF', rank: 'SERGEANT' }],
      servedInMilitary: 'yes',
      languagesList: [{ name: 'Hebrew' }],
    },
  }, 'education')

  assert.equal(values.hasEducation, 'yes')
  assert.equal(values.educationRecords[0].institutionName, 'School')
  assert.equal(values.languagesList[0].name, 'Hebrew')
  assert.equal(values.servedInMilitary, 'yes')
  assert.equal(Object.hasOwn(values, 'hasSpecializedSkills'), false)
  assert.equal(Object.hasOwn(values, 'specializedSkillsDescription'), false)
  assert.equal(Object.hasOwn(values, 'militaryService'), false)
})

test('only the OpenAI rollback rewrites intake in the browser', () => {
  assert.equal(translatorRewritesIntake('openai'), true)
  assert.equal(translatorRewritesIntake('routine'), false)
  assert.equal(translatorRewritesIntake(''), false)
})
