import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  deleteCookie,
  getCookie,
  setCookie,
} from '@tanstack/react-start/server'

const COOKIE = 'oasis_session'
/** Login times out after 30 minutes without activity. */
export const SESSION_TIMEOUT_S = 30 * 60

export type Session = {
  nickname: string
  name: string
  role: string
  loginCount?: number
  exp: number
  demo?: true
}

function signingValue() {
  return (
    process.env.SESSION_SECRET?.trim() || process.env.APPS_SCRIPT_SECRET?.trim()
  )
}

export function isDemoMode() {
  return !signingValue()
}

function sign(payload: string) {
  const value = signingValue()
  if (!value) throw new Error('Session signing is not configured')
  return createHmac('sha256', value).update(payload).digest('base64url')
}

function writeSession(data: Omit<Session, 'exp'>): Session {
  const session: Session = {
    ...data,
    exp: Math.floor(Date.now() / 1000) + SESSION_TIMEOUT_S,
  }
  const payload = Buffer.from(JSON.stringify(session)).toString('base64url')
  const cookie = session.demo
    ? `demo.${session.exp}`
    : `${payload}.${sign(payload)}`
  setCookie(COOKIE, cookie, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TIMEOUT_S,
  })
  return session
}

export function startDemoSession() {
  if (!isDemoMode()) throw new Error('Sample mode is not available')
  return writeSession({
    demo: true,
    nickname: 'demo',
    name: 'Khách xem thử',
    role: '',
  })
}

export function createSession(
  nickname: string,
  name: string,
  role: string,
  loginCount?: number,
) {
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
  if (isDemoMode()) {
    const remaining = Number(sig) - Date.now() / 1000
    return payload === 'demo' && remaining > 0 && remaining <= SESSION_TIMEOUT_S
      ? startDemoSession()
      : null
  }
  try {
    const expected = Buffer.from(sign(payload))
    const given = Buffer.from(sig)
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      return null
    const s = JSON.parse(
      Buffer.from(payload, 'base64url').toString(),
    ) as Session
    if (!s.nickname || !Number.isFinite(s.exp) || s.exp <= Date.now() / 1000)
      return null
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
