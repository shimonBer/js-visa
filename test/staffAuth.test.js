import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizeStaffUsers, verifyPassword } from '../lib/staffAuth.js'

const ADMIN_HASH =
  '100000:e274411bac43140bfaa987bc9b5391ef:6fd5fa2b4abde3feedafab837b9b67a486f63c8fdcd6de7a16dfd5d448322d8f80f3962c419ca6ac91ab42ad17e26fa57e422f388d0e61797576639e9f6c5bc6'

test('admin password matches the stored hash', () => {
  assert.equal(verifyPassword('jsvisa2026', ADMIN_HASH), true)
})

test('a different password does not match', () => {
  assert.equal(verifyPassword('wrong-password', ADMIN_HASH), false)
})

test('staff records keep only an admin flag that is strictly true', () => {
  assert.deepEqual(
    normalizeStaffUsers([
      { user_id: 'admin2026', password_hash: ADMIN_HASH, is_admin: true },
      { user_id: 'nope' },
      { user_id: 'staff', password_hash: ADMIN_HASH, is_admin: 'yes' },
    ]),
    [
      { user_id: 'admin2026', password_hash: ADMIN_HASH, is_admin: true },
      { user_id: 'staff', password_hash: ADMIN_HASH, is_admin: false },
    ],
  )
})
