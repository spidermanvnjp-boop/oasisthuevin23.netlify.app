import { createHmac, timingSafeEqual } from 'node:crypto'
import { deleteCookie, getCookie, setCookie } from '@tanstack/react-start/server'

const COOKIE = 'oasis_session'
/** Login times out after 30 minutes without activity. */
export const SESSION_TIMEOUT_S = 30 * 60

export type Session = {
  nickname: string
  name: string
  role: string
  loginCount?: number
  exp: number
}

function secret() {
  const s = process.env.SESSION_SECRET || process.env.APPS_SCRIPT_SECRET
  if (s) return s
  console.warn('[session] SESSION_SECRET not set — using a development secret')
  return 'oasis-realty-vin23-dev-secret'
}

function sign(payload: string) {
  return createHmac('sha256', secret()).update(payload).digest('base64url')
}

function writeSession(data: Omit<Session, 'exp'>): Session {
  const session: Session = { ...data, exp: Math.floor(Date.now() / 1000) + SESSION_TIMEOUT_S }
  const payload = Buffer.from(JSON.stringify(session)).toString('base64url')
  setCookie(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TIMEOUT_S,
  })
  return session
}

export function createSession(nickname: string, name: string, role: string, loginCount?: number) {
  writeSession({ nickname, name, role, loginCount })
}

/**
 * Returns the current session, or null when missing/expired. A valid session
 * is renewed for another 30 minutes (sliding inactivity timeout).
 */
export function readSession(): Session | null {
  const raw = getCookie(COOKIE)
  if (!raw) return null
  const [payload, sig] = raw.split('.')
  if (!payload || !sig) return null
  const expected = Buffer.from(sign(payload))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    const s = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Session
    if (!s.nickname || s.exp < Date.now() / 1000) return null
    return writeSession({
      nickname: s.nickname,
      name: s.name,
      role: s.role ?? '',
      loginCount: s.loginCount,
    })
  } catch {
    return null
  }
}

export function clearSession() {
  deleteCookie(COOKIE, { path: '/' })
}
