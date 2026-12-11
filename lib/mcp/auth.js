/** MCP bearer-token generation, hashing and verification. */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export function createToken() {
  return randomBytes(32).toString('base64url')
}

export function createSalt() {
  return randomBytes(16).toString('hex')
}

export function hashToken(token, salt) {
  return scryptSync(String(token), String(salt), 32).toString('hex')
}

export function verifyToken(token, salt, hash) {
  if (!token || !salt || !hash) return false
  let expected
  let actual
  try {
    expected = Buffer.from(String(hash), 'hex')
    actual = Buffer.from(hashToken(token, salt), 'hex')
  } catch {
    return false
  }
  if (expected.length === 0 || expected.length !== actual.length) return false
  return timingSafeEqual(expected, actual)
}
