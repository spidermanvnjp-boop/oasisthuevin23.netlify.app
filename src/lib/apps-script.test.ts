import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const script = readFileSync(
  join(process.cwd(), 'docs/google-apps-script.gs'),
  'utf8',
)

function mockSheet(rows: string[][]) {
  const sheet = {
    getLastRow: () => rows.length,
    getLastColumn: () => Math.max(0, ...rows.map((row) => row.length)),
    getMaxRows: () => 100,
    getMaxColumns: () => 26,
    getRange(row: number, col: number, height = 1, width = 1) {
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

function mockAppsScript(members: string[][]) {
  const calls: string[][] = []
  const timestamp = '04/12/2026 10:00:00'
  const memberSheet = mockSheet(members)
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
    ContentService: {
      createTextOutput: (text: string) => ({ setMimeType: () => text }),
      MimeType: { JSON: 'json' },
    },
  }
  const post: (request: unknown) => string = runInNewContext(
    `${script.replace("const SECRET = 'THAY_BANG_CHUOI_BI_MAT_CUA_BAN'", "const SECRET = 'test-placeholder'")}\ndoPost`,
    context,
  )
  const request = (action: string, fields: Record<string, string>) =>
    JSON.parse(
      post({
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

  return { request, calls, timestamp, spreadsheet, openById, flush, releaseLock }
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
  const { request, calls, timestamp, spreadsheet, openById, flush, releaseLock } =
    mockAppsScript(members)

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

it.each([
  { label: 'Roles', value: '' },
  { label: '', value: '' },
  { label: '', value: 'admin' },
])('reserves row 6 without granting an unset or unlabelled role (%j)', ({ label, value }) => {
  const members = [
    ['Họ và tên', 'Thành viên mẫu'],
    ['Nickname', 'admin'],
    ['Pass', 'sample'],
    ['Lượt đăng nhập'],
    ['Đăng nhập gần nhất'],
    [label, value],
    ['Roles', 'admin'],
  ]
  const { request } = mockAppsScript(members)

  expect(request('login', { password: 'sample' })).toMatchObject({
    status: 'ok',
    role: '',
  })
  expect(request('calllog', { entry: 'Cuộc gọi mẫu' })).toEqual({ status: 'forbidden' })
  expect(request('log', { entry: 'Tìm kiếm mẫu' })).toEqual({ status: 'ok', row: 8 })
  expect(members[5]).toEqual([label, value])
})

it('ignores a search-log entry that overwrote the Roles cell and never logs into row 6', () => {
  const stray = '05/12/2026 10:18:13, Bảng hàng thuê, Loại căn: ĐL'
  const members = [
    ['Họ và tên', 'Thành viên mẫu'],
    ['Nickname', 'admin'],
    ['Pass', 'sample'],
    ['Lượt đăng nhập'],
    ['Đăng nhập gần nhất'],
    ['Roles', stray],
  ]
  const { request } = mockAppsScript(members)

  expect(request('login', { password: 'sample' })).toMatchObject({
    status: 'ok',
    role: '',
  })
  expect(request('calllog', { entry: 'Cuộc gọi mẫu' })).toEqual({ status: 'forbidden' })
  expect(request('log', { entry: 'Tìm kiếm mẫu' })).toEqual({ status: 'ok', row: 7 })
  expect(members[5][1]).toBe(stray)

  members[5][1] = 'Admin'
  expect(request('login', { password: 'sample' })).toMatchObject({ role: 'Admin' })
})
