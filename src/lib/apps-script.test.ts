import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const script = readFileSync(
  join(process.cwd(), 'docs/google-apps-script.gs'),
  'utf8',
)

function mockSheet(rows: string[][], maxRows = 100) {
  const sheet = {
    getLastRow: () => rows.length,
    getLastColumn: () => Math.max(0, ...rows.map((row) => row.length)),
    getMaxRows: () => maxRows,
    getMaxColumns: () => 26,
    insertRowAfter: () => {
      maxRows += 1
    },
    getRange(row: number, col: number, height = 1, width = 1) {
      if (row + height - 1 > maxRows) throw new Error('Range exceeds sheet')
      const get = (down = 0, across = 0) =>
        rows[row + down - 1]?.[col + across - 1] ?? ''
      const set = (value: unknown, down = 0, across = 0) => {
        rows[row + down - 1] ??= []
        rows[row + down - 1][col + across - 1] = String(value)
      }
      return {
        getValue: get,
        getDisplayValue: get,
        getDisplayValues: () =>
          Array.from({ length: height }, (_, down) =>
            Array.from({ length: width }, (_, across) => get(down, across)),
          ),
        getValues() {
          return this.getDisplayValues()
        },
        setNumberFormat() {
          return this
        },
        setValue: set,
        setValues: (values: string[][]) =>
          values.forEach((line, down) =>
            line.forEach((value, across) => set(value, down, across)),
          ),
      }
    },
    getParent: vi.fn(),
  }
  return sheet
}

function mockAppsScript(members: string[][], maxRows?: number) {
  const calls: string[][] = []
  const cacheStore = new Map<string, string>()
  const timestamp = '04/12/2026 10:00:00'
  const memberSheet = mockSheet(members, maxRows)
  const callSheet = mockSheet(calls)
  const spreadsheet = {
    getSheetByName: (name: string) => (name === 'Sheet1' ? memberSheet : null),
    insertSheet: vi.fn(() => callSheet),
  }
  memberSheet.getParent.mockReturnValue(spreadsheet)
  const openById = vi.fn(() => spreadsheet)
  const flush = vi.fn()
  const releaseLock = vi.fn()
  const context = {
    SpreadsheetApp: { openById, flush },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock }),
    },
    Utilities: { formatDate: () => timestamp },
    CacheService: {
      getScriptCache: () => ({
        get: (key: string) => cacheStore.get(key) ?? null,
        put: (key: string, value: string) => void cacheStore.set(key, value),
      }),
    },
    ContentService: {
      createTextOutput: (text: string) => ({ setMimeType: () => text }),
      MimeType: { JSON: 'json' },
    },
  }
  const {
    doGet,
    doPost,
  }: { doGet: () => string; doPost: (request: unknown) => string } =
    runInNewContext(
      `${script.replace("const SECRET = 'THAY_BANG_CHUOI_BI_MAT_CUA_BAN'", "const SECRET = 'test-placeholder'")}\n;({ doGet, doPost })`,
      context,
    )
  const request = (action: string, fields: Record<string, string>) =>
    JSON.parse(
      doPost({
        postData: {
          contents: JSON.stringify({
            action,
            nickname: 'admin',
            secret: 'test-placeholder',
            ...fields,
          }),
        },
      }),
    )

  return {
    request,
    doGet,
    calls,
    timestamp,
    spreadsheet,
    openById,
    flush,
    releaseLock,
  }
}

it('opens Sheet 01 explicitly and commits login and logs while holding the lock', () => {
  const members = [
    ['Họ và tên', 'Thành viên mẫu', 'Nhân viên mẫu'],
    ['Nickname', 'admin', 'sales'],
    ['Pass', 'sample', 'sample'],
    ['Lượt đăng nhập', '6'],
    ['Đăng nhập gần nhất'],
    [' Roles\u200B : ', ' \u200Badmin ', 'Sales'],
  ]
  const {
    request,
    calls,
    timestamp,
    spreadsheet,
    openById,
    flush,
    releaseLock,
  } = mockAppsScript(members)

  expect(request('login', { password: 'sample' })).toMatchObject({
    status: 'ok',
    loginCount: 7,
    role: 'admin',
  })
  expect(members[3][1]).toBe('7')
  expect(members[4][1]).toBe(timestamp)
  expect(request('log', { entry: 'Tìm kiếm mẫu' })).toEqual({
    status: 'ok',
    row: 7,
  })
  expect(members[5][1]).toBe(' \u200Badmin ')
  expect(members[6][1]).toBe('Tìm kiếm mẫu')
  const entry = `Bảng hàng thuê, Căn mẫu, 0900000000, ${timestamp}`
  expect(request('calllog', { entry })).toEqual({ status: 'ok', row: 3 })
  expect(spreadsheet.insertSheet).toHaveBeenCalledWith('CalLog')
  expect(calls[1][1]).toBe('admin')
  expect(calls[2][1]).toBe(entry)
  expect(request('calllog', { nickname: 'sales', entry })).toEqual({
    status: 'forbidden',
  })
  expect(openById).toHaveBeenCalledTimes(4)
  expect(flush).toHaveBeenCalledTimes(3)
  flush.mock.invocationCallOrder.forEach((order, index) => {
    expect(order).toBeLessThan(releaseLock.mock.invocationCallOrder[index])
  })
})

it('finds a moved Roles row and reads only the authenticated nickname column', () => {
  const members = [
    ['Họ và tên', 'Quản lý mẫu', 'Nhân viên mẫu', 'Thành viên mẫu'],
    ['Nickname', 'manager', 'sales', 'member'],
    ['Pass', 'sample', 'sample', 'sample'],
    ['Lượt đăng nhập'],
    ['Đăng nhập gần nhất'],
    ['', 'Lịch sử cũ'],
    [],
    [' Ｒｏｌｅｓ\u200B ： ', 'GDKD', 'Sales', ''],
  ]
  const { doGet, request } = mockAppsScript(members, members.length)

  expect(JSON.parse(doGet())).toMatchObject({
    status: 'ok',
    rolesLookup: 'by-label',
  })
  expect(
    request('login', { nickname: ' MANAGER ', password: 'sample' }),
  ).toMatchObject({
    status: 'ok',
    role: 'GDKD',
  })
  expect(
    request('login', { nickname: 'sales', password: 'sample' }),
  ).toMatchObject({
    status: 'ok',
    role: 'Sales',
  })
  expect(
    request('login', { nickname: 'member', password: 'sample' }),
  ).toMatchObject({
    status: 'ok',
    role: '',
  })
  expect(
    request('calllog', { nickname: 'manager', entry: 'Cuộc gọi mẫu' }),
  ).toMatchObject({ status: 'ok' })
  expect(
    request('calllog', { nickname: 'sales', entry: 'Cuộc gọi mẫu' }),
  ).toEqual({ status: 'forbidden' })
  expect(request('log', { nickname: 'member', entry: 'Tìm kiếm mẫu' })).toEqual(
    { status: 'ok', row: 9 },
  )
  expect(members[5][1]).toBe('Lịch sử cũ')
  expect(members[7][3]).toBe('')
  expect(members[8][3]).toBe('Tìm kiếm mẫu')
})

it.each([
  { rows: [['Roles', '']], logRow: 7 },
  { rows: [['', 'admin']], logRow: 7 },
  {
    rows: [
      ['Roles', 'admin'],
      ['Role:', ''],
    ],
    logRow: 8,
  },
])(
  'does not grant access for empty, missing or duplicate roles (%j)',
  ({ rows, logRow }) => {
    const members = [
      ['Họ và tên', 'Thành viên mẫu'],
      ['Nickname', 'admin'],
      ['Pass', 'sample'],
      ['Lượt đăng nhập'],
      ['Đăng nhập gần nhất'],
      ...rows.map((row) => [...row]),
    ]
    const { request } = mockAppsScript(members)

    expect(request('login', { password: 'sample' })).toMatchObject({
      status: 'ok',
      role: '',
    })
    expect(request('calllog', { entry: 'Cuộc gọi mẫu' })).toEqual({
      status: 'forbidden',
    })
    expect(request('log', { entry: 'Tìm kiếm mẫu' })).toEqual({
      status: 'ok',
      row: logRow,
    })
    expect(members.slice(5, 5 + rows.length)).toEqual(rows)
  },
)

it('runs a repeated requestId only once', () => {
  const members = [
    ['Họ và tên', 'Thành viên mẫu'],
    ['Nickname', 'admin'],
    ['Pass', 'sample'],
    ['Lượt đăng nhập', '1,234'],
    ['Đăng nhập gần nhất'],
    ['Roles', 'GDCN'],
  ]
  const { request } = mockAppsScript(members)
  const first = request('login', { password: 'sample', requestId: 'r-1' })
  expect(first).toMatchObject({ status: 'ok', loginCount: 1235, role: 'GDCN' })
  expect(request('login', { password: 'sample', requestId: 'r-1' })).toEqual(
    first,
  )
  expect(members[3][1]).toBe('1235')
  expect(request('log', { entry: 'Tìm kiếm mẫu', requestId: 'r-2' })).toEqual({
    status: 'ok',
    row: 7,
  })
  expect(request('log', { entry: 'Tìm kiếm mẫu', requestId: 'r-2' })).toEqual({
    status: 'ok',
    row: 7,
  })
  expect(members[7]?.[1]).toBeUndefined()
})
