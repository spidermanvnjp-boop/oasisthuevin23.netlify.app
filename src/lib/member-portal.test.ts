import { afterEach, expect, it, vi } from 'vitest'

import {
  getSession,
  login,
  logListingCall,
  searchListings,
} from './api.functions'
import { createSession, readSession } from './session.server'

vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const builder = {
      validator: () => builder,
      handler: (handler: unknown) => handler,
    }
    return builder
  },
}))

vi.mock('./session.server', () => ({
  createSession: vi.fn(),
  isDemoMode: () => false,
  readSession: vi.fn(),
}))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('warns when the deployed Apps Script omits the role and grants no privileged access', async () => {
  vi.stubEnv(
    'APPS_SCRIPT_URL',
    'https://script.google.com/macros/s/test-deployment/exec',
  )
  vi.stubEnv('APPS_SCRIPT_SECRET', 'test-placeholder')
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        status: 'ok',
        name: 'Thành viên mẫu',
        nickname: 'member',
        loginCount: 1,
      }),
    ),
  )
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

  try {
    await expect(
      login({ data: { nickname: 'member', password: 'sample' } }),
    ).resolves.toMatchObject({ ok: true })
    expect(createSession).toHaveBeenCalledWith(
      'member',
      'Thành viên mẫu',
      '',
      1,
    )
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('did not return a role'),
    )
  } finally {
    warn.mockRestore()
  }
})

it('uses the Sheet 01 role to protect results and logs only the clicked listing number', async () => {
  const endpoint = 'https://script.google.com/macros/s/test-deployment/exec'
  vi.stubEnv('APPS_SCRIPT_URL', endpoint)
  vi.stubEnv('APPS_SCRIPT_SECRET', 'test-placeholder')
  const requests: Record<string, unknown>[] = []
  const csv = [
    'Mã check,Mã căn,Loại căn,Chủ nhà,Điện thoại',
    'CK-1,UNIT-1,Liền kề,Chủ mẫu,"0900000000; 0910000000, 0920000000"',
  ].join('\n')
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== endpoint) return new Response(csv)
      const request = JSON.parse(String(init?.body))
      requests.push(request)
      return Response.json(
        request.action === 'login'
          ? {
              status: 'ok',
              name: 'Thành viên mẫu',
              nickname: 'member',
              role: ' \u200Badmin ',
              loginCount: 9,
            }
          : { status: 'ok' },
      )
    }),
  )

  await expect(
    login({ data: { nickname: 'MEMBER', password: 'sample' } }),
  ).resolves.toEqual({ ok: true, name: 'Thành viên mẫu' })
  expect(createSession).toHaveBeenCalledWith(
    'member',
    'Thành viên mẫu',
    'admin',
    9,
  )

  const session = { name: 'Thành viên mẫu', nickname: 'member', exp: 1 }
  const call = {
    data: { board: 'thue' as const, rowId: '0:2', phone: '0910000000' },
  }
  vi.mocked(readSession).mockReturnValue({ ...session, role: 'sales' })
  const sales = await searchListings({ data: { board: 'thue', code: 'CK-1' } })
  expect(sales.rows[0].fields.map((field) => field.label)).toEqual([
    'Mã check',
    'Loại căn',
  ])
  expect(
    (await searchListings({ data: { board: 'thue', code: 'UNIT-1' } })).rows,
  ).toEqual([])
  await expect(logListingCall(call)).rejects.toThrow('Unauthorized')
  expect(requests.some(({ action }) => action === 'calllog')).toBe(false)

  vi.mocked(readSession).mockReturnValue({ ...session, role: ' \u200Badmin ' })
  await expect(getSession()).resolves.toMatchObject({
    role: 'admin',
    canSearchUnitCode: true,
  })
  const privileged = await searchListings({
    data: { board: 'thue', code: 'UNIT-1' },
  })
  expect(privileged.rows[0].fields).toEqual(
    expect.arrayContaining([
      { label: 'Mã căn', value: 'UNIT-1', phone: false },
      { label: 'Chủ nhà', value: 'Chủ mẫu', phone: false },
      {
        label: 'Điện thoại',
        value: '0900000000; 0910000000, 0920000000',
        phone: true,
      },
    ]),
  )
  await expect(logListingCall(call)).resolves.toBe('ok')
  expect(requests.at(-1)).toMatchObject({
    action: 'calllog',
    nickname: 'member',
    entry: expect.stringMatching(
      /^Bảng hàng thuê, UNIT-1, 0910000000, \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}$/,
    ),
  })
})
