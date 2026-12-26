import assert from 'node:assert/strict'
import test from 'node:test'

import { hebrewAgo } from '../src/lib/relativeTime.js'

test('relative Hebrew puts לפני first and uses singular and dual forms', () => {
  assert.equal(hebrewAgo(0, 'minute'), 'עכשיו')
  assert.equal(hebrewAgo(1, 'minute'), 'לפני דקה')
  assert.equal(hebrewAgo(2, 'minute'), 'לפני שתי דקות')
  assert.equal(hebrewAgo(3, 'minute'), 'לפני 3 דקות')
  assert.equal(hebrewAgo(1, 'hour'), 'לפני שעה')
  assert.equal(hebrewAgo(2, 'hour'), 'לפני שעתיים')
  assert.equal(hebrewAgo(3, 'hour'), 'לפני 3 שעות')
  assert.equal(hebrewAgo(1, 'day'), 'לפני יום')
  assert.equal(hebrewAgo(2, 'day'), 'לפני יומיים')
  assert.equal(hebrewAgo(3, 'day'), 'לפני 3 ימים')
})
