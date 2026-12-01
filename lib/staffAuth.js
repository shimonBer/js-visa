/**
 * Staff logins live in a private Vercel Blob (auth/users.json).
 * Only password hashes are stored. The seed record is written on first read.
 */
import crypto from 'crypto'
import { get, put } from '@vercel/blob'

export const STAFF_USERS_PATH = 'auth/users.json'

const SEED_USERS = [
  {
    user_id: 'admin2026',
    password_hash:
      '100000:e274411bac43140bfaa987bc9b5391ef:6fd5fa2b4abde3feedafab837b9b67a486f63c8fdcd6de7a16dfd5d448322d8f80f3962c419ca6ac91ab42ad17e26fa57e422f388d0e61797576639e9f6c5bc6',
    is_admin: true,
  },
]

/** PBKDF2 verify: stored format is "iterations:salt_hex:hash_hex". */
export function verifyPassword(plaintext, stored) {
  try {
    const [iterStr, salt, expected] = String(stored).split(':')
    const iterations = parseInt(iterStr, 10)
    const actual = crypto.pbkdf2Sync(String(plaintext), salt, iterations, 64, 'sha512').toString('hex')
    const actualBuf = Buffer.from(actual, 'hex')
    const expectedBuf = Buffer.from(expected, 'hex')
    if (actualBuf.length !== expectedBuf.length) return false
    return crypto.timingSafeEqual(actualBuf, expectedBuf)
  } catch {
    return false
  }
}

export function normalizeStaffUsers(value) {
  if (!Array.isArray(value)) return []
  return value
    .filter((user) => user && typeof user.user_id === 'string' && typeof user.password_hash === 'string')
    .map((user) => ({
      user_id: user.user_id,
      password_hash: user.password_hash,
      is_admin: user.is_admin === true,
    }))
}

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

async function readStaffUsers(token) {
  try {
    const result = await get(STAFF_USERS_PATH, { access: 'private', token })
    if (result && result.statusCode === 200 && result.stream) {
      const users = normalizeStaffUsers(JSON.parse(await streamToUtf8(result.stream)))
      if (users.length) return users
    }
  } catch (error) {
    console.warn('[staff-auth] read failed:', error?.message)
  }

  try {
    await put(STAFF_USERS_PATH, JSON.stringify(SEED_USERS), {
      access: 'private',
      token,
      contentType: 'application/json',
      allowOverwrite: true,
    })
  } catch (error) {
    console.warn('[staff-auth] seed write failed:', error?.message)
  }
  return SEED_USERS
}

export async function findStaffUser(token, userId) {
  const id = String(userId ?? '').trim()
  if (!id) return null
  const users = await readStaffUsers(token)
  return users.find((user) => user.user_id === id) ?? null
}
