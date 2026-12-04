import { afterEach, expect, it, vi } from 'vitest'

import { createSession, readSession, startDemoSession } from './session.server'

let cookie: string | undefined

vi.mock('@tanstack/react-start/server', () => ({
  deleteCookie: () => {
    cookie = undefined
  },
  getCookie: () => cookie,
  setCookie: (_name: string, value: string) => {
    cookie = value
  },
}))

afterEach(() => {
  cookie = undefined
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

it('isolates sample sessions and stops accepting them once real signing is configured', () => {
  vi.stubEnv('SESSION_SECRET', '')
  vi.stubEnv('APPS_SCRIPT_SECRET', '')
  startDemoSession()
  expect(readSession()).toMatchObject({ demo: true, role: '' })

  vi.stubEnv('SESSION_SECRET', 'fixture-only')
  expect(readSession()).toBeNull()
  expect(() => startDemoSession()).toThrow()
})

it('renews active sessions and expires them at exactly 30 minutes of inactivity', () => {
  vi.stubEnv('SESSION_SECRET', 'fixture-only')
  vi.useFakeTimers()
  vi.setSystemTime(0)
  createSession('member', 'Member', 'Sales', 7)

  vi.setSystemTime(29 * 60_000)
  expect(readSession()).toMatchObject({
    role: 'Sales',
    loginCount: 7,
    exp: 59 * 60,
  })

  vi.setSystemTime(59 * 60_000)
  expect(readSession()).toBeNull()
})
