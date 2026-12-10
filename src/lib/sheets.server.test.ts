import { afterEach, describe, expect, it, vi } from 'vitest'

import { dialablePhone, headerIcon, splitPhones } from './listing-boards'
import {
  appendCallLog,
  appendSearchLog,
  codeKey,
  getListings,
  verifyLogin,
  visibleColumns,
} from './sheets.server'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Apps Script bridge', () => {
  const endpoint = 'https://script.google.com/macros/s/test-deployment/exec'

  function mockScript(...replies: unknown[]) {
    vi.stubEnv('APPS_SCRIPT_URL', endpoint)
    vi.stubEnv('APPS_SCRIPT_SECRET', 'test-placeholder')
    const request = vi.fn()
    for (const reply of replies)
      request.mockResolvedValueOnce(Response.json(reply))
    vi.stubGlobal('fetch', request)
    return request
  }

  it('takes the updated login count and role from Apps Script only', async () => {
    const request = mockScript({
      status: 'ok',
      name: 'Thành viên mẫu',
      nickname: 'member',
      loginCount: 7,
      role: ' GDKD ',
    })

    await expect(verifyLogin('member', 'sample')).resolves.toMatchObject({
      status: 'ok',
      nickname: 'member',
      loginCount: 7,
      role: 'GDKD',
    })
    expect(request).toHaveBeenCalledExactlyOnceWith(
      endpoint,
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it.each([
    { status: 'forbidden' },
    { status: 'error', message: 'sheet_operation_failed' },
    { status: 'ok', name: 'Thành viên mẫu', nickname: 'member' },
  ])(
    'does not fall back to public CSV on an invalid login reply',
    async (reply) => {
      const request = mockScript(reply)
      await expect(verifyLogin('member', 'sample')).rejects.toThrow(
        'Apps Script',
      )
      expect(request).toHaveBeenCalledTimes(1)
    },
  )

  it('rejects partial configuration without reading the member CSV', async () => {
    const request = mockScript()
    vi.stubEnv('APPS_SCRIPT_URL', undefined)
    await expect(verifyLogin('member', 'sample')).rejects.toThrow(
      'configuration',
    )
    expect(request).not.toHaveBeenCalled()
  })

  it('does not read public member CSV when Apps Script is not configured', async () => {
    const request = mockScript()
    vi.stubEnv('APPS_SCRIPT_URL', undefined)
    vi.stubEnv('APPS_SCRIPT_SECRET', undefined)
    await expect(verifyLogin('member', 'sample')).rejects.toThrow(
      'configuration',
    )
    expect(request).not.toHaveBeenCalled()
  })

  it('sends distinct search and call log actions and reports a stale deployment', async () => {
    const request = mockScript(
      { status: 'ok', row: 7 },
      { status: 'ok', row: 3 },
      { status: 'error', message: 'unknown_action' },
    )
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(appendSearchLog('member', 'Tìm kiếm mẫu')).resolves.toBe('ok')
    await expect(appendCallLog('member', 'Cuộc gọi mẫu')).resolves.toBe('ok')
    await expect(appendCallLog('member', 'Cuộc gọi mẫu')).resolves.toBe('outdated')
    expect(
      request.mock.calls.map(([, init]) => JSON.parse(init.body).action),
    ).toEqual(['log', 'calllog', 'calllog'])
  })
})

describe('listing boards', () => {
  it('uses only sample listings in sample mode without reading Google Sheets', async () => {
    const fetchSheet = vi.fn()
    vi.stubGlobal('fetch', fetchSheet)
    const listings = await getListings('thue', true)
    expect(listings.rows[0].checkCode).toBe('MAU-THUE')
    expect(listings.phoneColumns).toEqual([])
    expect(fetchSheet).not.toHaveBeenCalled()
  })
  it('combines both CN tabs, aligns reordered codes and never maps columns by position', async () => {
    const tabs = [
      'Ghi chú\nMã căn,Mã check,Loại căn,SDT,Chủ nhà,A,B,C,D,E,F,G,H,I,O,P\nA1,CK1,Biệt thự,0901,Chủ A,,,,,,,,,,,bí mật\n,,\n',
      'Mã check,Mã căn,Loại căn,Điện thoại,Đường\nCK2,A2,Liền kề,0902,Đường B\n',
    ]
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(tabs[0]))
        .mockResolvedValueOnce(new Response(tabs[1])),
    )

    const listings = await getListings('cn')
    expect(listings.rows.map((row) => row.unitCode)).toEqual([
      'A1',
      'A2',
    ])
    expect(listings.rows.map((row) => row.checkCode)).toEqual([
      'CK1',
      'CK2',
    ])
    expect(listings.rows[1].cells[listings.headers.indexOf('SDT')]).toBe('')
    expect(listings.headers).not.toContain('P')
    expect(listings.rows[0].cells).not.toContain('bí mật')
    expect(listings.rows[1].columnOrder.map((col) => listings.headers[col])).toEqual([
      'Mã check',
      'Mã căn',
      'Loại căn',
      'Điện thoại',
      'Đường',
    ])

    for (const role of ['Sales', 'sales', '']) {
      const headers = visibleColumns(listings, role).map(
        (index) => listings.headers[index],
      )
      expect(headers).not.toEqual(expect.arrayContaining(['Mã căn']))
      expect(headers).not.toContain('SDT')
      expect(headers).not.toContain('Điện thoại')
      expect(headers).not.toContain('Chủ nhà')
      expect(headers).toContain('Mã check')
    }
    for (const role of [' Admin ', 'GDKD', 'GDCN']) {
      expect(visibleColumns(listings, role)).toHaveLength(
        listings.headers.length,
      )
    }
  })

  it('normalizes quick search keys and treats each phone number independently', () => {
    expect(codeKey('  Vin 2-01 ')).toBe(codeKey('VIN2-01'))
    expect(
      splitPhones('090 123 4567; +84 901 234 568, 090.123.4569').map(
        dialablePhone,
      ),
    ).toEqual(['0901234567', '+84901234568', '0901234569'])
    expect(dialablePhone('https://example.com')).toBeNull()
  })
})

describe('parsePrice', () => {
  it('reads thousands separators, decimals and trailing units', async () => {
    const { parsePrice } = await import('./sheets.server')
    expect(
      ['8.000', '8,000', '8 000', '12 tỷ', '20 triệu/tháng', '8,5', '7.5', 'abc', '12.000.000'].map(
        parsePrice,
      ),
    ).toEqual([8000, 8000, 8000, 12, 20, 8.5, 7.5, null, 12000000])
  })
})

describe('headerIcon', () => {
  it('matches sheet headers by prefix, most specific first', () => {
    expect(
      ['Diện tích (M2)', 'Đơn giá', 'Giá', 'NGÀY', 'Thời gian cập nhật', 'SĐT', 'Khác'].map(
        headerIcon,
      ),
    ).toEqual(['📐', '💵', '💰', '📅', '🕒', '📞', '🔹'])
  })
})
