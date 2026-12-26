/**
 * Personal staff passwords use Argon2id. The shared migration account keeps
 * the existing PBKDF2 verifier in staffAuth.js.
 */
import { hash, verify } from '@node-rs/argon2'

export const PASSWORD_MIN_LENGTH = 15
export const PASSWORD_MAX_LENGTH = 128

const COMMON_PASSWORDS = new Set([
  'passwordpassword',
  'password1234567',
  '123456789012345',
  'qwertyuiopasdfg',
  'letmeinletmein1',
  'adminadminadmin',
  'welcome12345678',
  'iloveyou1234567',
  'monkeymonkey123',
  'dragon123456789',
  'abc123abc123abc',
  'password123456!',
  'qwerty123456789',
  '111111111111111',
  '000000000000000',
  'jsvisa2026jsvisa',
  'changemechangeme',
])

const ARGON2_OPTS = {
  algorithm: 2, // Argon2id
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
}

export function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase()
}

export function isEmailLike(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value))
}

export function passwordPolicyError(password) {
  const value = String(password ?? '')
  if (value.length < PASSWORD_MIN_LENGTH) {
    return `הסיסמה חייבת להכיל לפחות ${PASSWORD_MIN_LENGTH} תווים`
  }
  if (value.length > PASSWORD_MAX_LENGTH) {
    return `הסיסמה יכולה להכיל עד ${PASSWORD_MAX_LENGTH} תווים`
  }
  if (COMMON_PASSWORDS.has(value.toLowerCase())) {
    return 'הסיסמה נפוצה מדי. בחרו סיסמה אחרת'
  }
  return ''
}

export async function hashPassword(password) {
  return hash(String(password), ARGON2_OPTS)
}

export async function verifyArgon2(password, stored) {
  const digest = String(stored || '')
  if (!digest.startsWith('$argon2')) return false
  try {
    return await verify(digest, String(password ?? ''))
  } catch {
    return false
  }
}

export function isArgon2Hash(stored) {
  return String(stored || '').startsWith('$argon2')
}
