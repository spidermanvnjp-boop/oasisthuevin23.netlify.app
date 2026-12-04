/**
 * Server-only access to the Google Sheets.
 *
 * - Sheet 01 (members): transposed layout — column A holds labels, each
 *   following column is one member. Rows: 1 Họ và tên, 2 Nickname, 3 Pass,
 *   4 Lượt đăng nhập, 5 Đăng nhập gần nhất, 6 Roles, 7+ search log.
 *   Tab "CalLog" holds the call log (row 2 Nickname, one cell per call).
 * - Sheet 02 ("Bảng hàng thuê"): tabs Sheet1 + Sheet2.
 * - Sheet 03 ("Bảng hàng CN"): tabs "Bảng hàng VIN 2" + "Bảng hàng VIN 3".
 *
 * Reads use the public CSV export. Writes (login counter, last login, search
 * log, call log) go through a Google Apps Script web app bound to sheet 01 —
 * see docs/google-apps-script.gs.
 */

import { z } from 'zod'

import { BOARD_LABELS, type BoardKey } from './listing-boards'

export const MEMBERS_SHEET_ID =
  process.env.MEMBERS_SHEET_ID || '14xCotPcjd_bxMYIrFkXVFHzoPYGOQHbtrhc4jw2_zYQ'
export const RENT_SHEET_ID =
  process.env.RENT_SHEET_ID || '1dr2TsqJn1EP-q_A7uxbRyd56t7yBUaxaBzu3RM3iW98'
export const SALE_SHEET_ID =
  process.env.SALE_SHEET_ID || '11eO5eUSpMdRzJPqrz-pvr1u7K5YSvLSB'

function csvUrl(sheetId: string, gid = '0') {
  return `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`
}

/** RFC 4180 CSV parser that handles quoted commas, quotes and newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else inQuotes = false
      } else field += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

async function fetchCsv(sheetId: string, gid = '0'): Promise<string[][]> {
  const res = await fetch(csvUrl(sheetId, gid), {
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(`Sheet fetch failed (${res.status})`)
  const text = await res.text()
  if (text.trimStart().startsWith('<')) {
    throw new Error('Sheet is not publicly readable')
  }
  return parseCsv(text)
}

export const normalize = (s: string) =>
  s.normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/g, ' ')

/* ------------------------------------------------------------------ */
/* Time                                                                */
/* ------------------------------------------------------------------ */

export function vnNow(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  )
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`
}

/* ------------------------------------------------------------------ */
/* Apps Script bridge (writes)                                          */
/* ------------------------------------------------------------------ */

const scriptReply = z.object({ status: z.string() }).passthrough()
const scriptLogin = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    name: z.string(),
    nickname: z.string().trim().min(1),
    loginCount: z.number().int().positive(),
    role: z.string().trim().default(''),
  }),
  z.object({ status: z.literal('not_member') }),
  z.object({ status: z.literal('wrong_password') }),
])

function scriptConfig() {
  const url = process.env.APPS_SCRIPT_URL?.trim()
  const secret = process.env.APPS_SCRIPT_SECRET?.trim()
  if (!url && !secret) return null
  if (
    !url ||
    !secret ||
    !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)
  ) {
    throw new Error(
      'Invalid Apps Script configuration (check the web app URL and shared secret)',
    )
  }
  return { url, secret }
}

async function callScript(
  cfg: NonNullable<ReturnType<typeof scriptConfig>>,
  payload: Record<string, unknown>,
) {
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, secret: cfg.secret }),
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  }).catch(() => {
    throw new Error('Apps Script could not be reached')
  })
  if (!res.ok) throw new Error(`Apps Script error (${res.status})`)
  const reply = scriptReply.safeParse(await res.json().catch(() => null))
  if (!reply.success)
    throw new Error('Invalid Apps Script response (check deployment access)')
  if (reply.data.status === 'forbidden')
    throw new Error(
      'Apps Script rejected the request (check shared secret or role)',
    )
  if (reply.data.status === 'error') {
    if (reply.data.message === 'unknown_action')
      throw new Error('Apps Script deployment does not support this action')
    throw new Error('Apps Script could not complete the request')
  }
  return reply.data
}

/* ------------------------------------------------------------------ */
/* Members (sheet 01)                                                   */
/* ------------------------------------------------------------------ */

export type LoginOutcome =
  | {
      status: 'ok'
      name: string
      nickname: string
      loginCount?: number
      role: string
    }
  | { status: 'not_member' }
  | { status: 'wrong_password' }

/** Row (0-based) in sheet 01 whose column-A label matches, or `fallback`. */
function labelRow(rows: string[][], label: string, fallback: number) {
  const i = rows.findIndex((r) => normalize(r[0] ?? '') === label)
  return i >= 0 ? i : fallback
}

function memberColumn(rows: string[][], nickname: string) {
  const nicks = rows[1] ?? []
  const target = normalize(nickname)
  for (let c = 1; c < nicks.length; c++) {
    if (nicks[c] && normalize(nicks[c]) === target) return c
  }
  return -1
}

export async function verifyLogin(
  nickname: string,
  password: string,
): Promise<LoginOutcome> {
  const cfg = scriptConfig()
  if (cfg) {
    const reply = scriptLogin.safeParse(
      await callScript(cfg, { action: 'login', nickname, password }),
    )
    if (!reply.success) throw new Error('Invalid Apps Script login response')
    return reply.data
  }

  // Read-only fallback: verify against the public CSV export.
  const rows = await fetchCsv(MEMBERS_SHEET_ID)
  const c = memberColumn(rows, nickname)
  if (c < 0) return { status: 'not_member' }
  const storedPassword = rows[2]?.[c]?.trim()
  if (!storedPassword || storedPassword !== password.trim())
    return { status: 'wrong_password' }
  console.warn(
    '[sheets] APPS_SCRIPT_URL not set — login succeeded but counters were not updated',
  )
  const count = parseInt(
    rows[labelRow(rows, 'lượt đăng nhập', 3)]?.[c] ?? '',
    10,
  )
  return {
    status: 'ok',
    name: (rows[0]?.[c] ?? '').trim(),
    nickname: (rows[1]?.[c] ?? '').trim(),
    loginCount: Number.isFinite(count) ? count : undefined,
    role: '',
  }
}

export type LogStatus = 'ok' | 'not_configured' | 'error'

async function appendLog(
  action: 'log' | 'calllog',
  nickname: string,
  entry: string,
): Promise<LogStatus> {
  try {
    const cfg = scriptConfig()
    if (!cfg) return 'not_configured'
    const r = await callScript(cfg, { action, nickname, entry })
    return r.status === 'ok' ? 'ok' : 'error'
  } catch (err) {
    console.error(`[sheets:${action}]`, err)
    return 'error'
  }
}

export function appendSearchLog(nickname: string, entry: string) {
  return appendLog('log', nickname, entry)
}

/** Appends one call entry to the member's column in the "CalLog" tab. */
export function appendCallLog(nickname: string, entry: string) {
  return appendLog('calllog', nickname, entry)
}

/* ------------------------------------------------------------------ */
/* Listings — "Bảng hàng thuê" (sheet 02) and "Bảng hàng CN" (sheet 03) */
/* ------------------------------------------------------------------ */

type Tab = { name: string; gid: string }
export const BOARDS: Record<
  BoardKey,
  { label: string; sheetId: string; tabs: Tab[] }
> = {
  thue: {
    label: BOARD_LABELS.thue,
    sheetId: RENT_SHEET_ID,
    tabs: [
      { name: 'Sheet1', gid: '0' },
      { name: 'Sheet2', gid: '808116833' },
    ],
  },
  cn: {
    label: BOARD_LABELS.cn,
    sheetId: SALE_SHEET_ID,
    tabs: [
      { name: 'Bảng hàng VIN 2', gid: '1728548961' },
      { name: 'Bảng hàng VIN 3', gid: '460315797' },
    ],
  },
}

/** Only columns A–O are ever shown. */
const MAX_COLS = 15

export const FILTER_FIELDS = [
  { key: 'loaiCan', label: 'Loại căn', match: ['loại căn'] },
  { key: 'duong', label: 'Đường', match: ['đường'] },
  { key: 'huong', label: 'Hướng', match: ['hướng'] },
  { key: 'dienTich', label: 'Diện tích', match: ['diện tích'] },
  { key: 'gia', label: 'Giá', match: ['giá'] },
  {
    key: 'tinhTrang',
    label: 'Tình trạng',
    match: ['tình trạng nhà', 'tình trạng'],
  },
] as const

export type FilterKey = (typeof FILTER_FIELDS)[number]['key']

const MA_CAN = ['mã căn']
const MA_CHECK = ['mã check']
const PHONE = ['sđt', 'sdt', 'số đt', 'số điện thoại', 'điện thoại']
const OWNER = ['chủ nhà']

export type Listing = {
  /** Stable id: "<tab index>:<sheet row number>". */
  id: string
  sheet: string
  rowNumber: number
  cells: string[]
}

export type Listings = {
  headers: string[]
  rows: Listing[]
  /** Column index for each filter, or -1 when the sheet has no such column. */
  filterColumns: Record<FilterKey, number>
  maCanCol: number
  maCheckCol: number
  phoneColumns: number[]
}

function matchesHeader(header: string, name: string) {
  return (
    header === name ||
    header.startsWith(name + ' ') ||
    header.startsWith(name + '(')
  )
}

function findCol(normHeaders: string[], names: string[]) {
  for (const m of names) {
    const idx = normHeaders.findIndex((h) => matchesHeader(h, m))
    if (idx >= 0) return idx
  }
  return -1
}

async function readTab(sheetId: string, tab: Tab) {
  const raw = await fetchCsv(sheetId, tab.gid)
  const headerIdx = raw.findIndex((r) =>
    r.some((c) => matchesHeader(normalize(c), 'loại căn')),
  )
  if (headerIdx < 0) throw new Error('Listing header not found')
  const rawHeaders = raw[headerIdx].slice(0, MAX_COLS)
  let lastCol = rawHeaders.length - 1
  while (lastCol >= 0 && !rawHeaders[lastCol].trim()) lastCol--
  const headers = rawHeaders.slice(0, lastCol + 1).map((h) => h.trim())
  return { headers, headerIdx, body: raw.slice(headerIdx + 1) }
}

const cache = new Map<BoardKey, { at: number; data: Listings }>()
const CACHE_MS = 30_000

export async function getListings(
  board: BoardKey,
  demo = false,
): Promise<Listings> {
  if (demo) {
    const rent = board === 'thue'
    return {
      headers: [
        'Mã check',
        'Mã căn',
        'Loại căn',
        'Đường',
        'Hướng',
        'Diện tích',
        'Giá',
        'Tình trạng',
      ],
      rows: [
        {
          id: '0:2',
          sheet: BOARDS[board].tabs[0].name,
          rowNumber: 2,
          cells: rent
            ? [
                'MAU-THUE',
                'THUE-01',
                'Liền kề',
                'Đường mẫu A',
                'Đông',
                '90 m²',
                '20 triệu/tháng',
                'Dữ liệu mẫu',
              ]
            : [
                'MAU-CN',
                'CN-01',
                'Biệt thự',
                'Đường mẫu B',
                'Nam',
                '150 m²',
                '12 tỷ',
                'Dữ liệu mẫu',
              ],
        },
      ],
      filterColumns: {
        loaiCan: 2,
        duong: 3,
        huong: 4,
        dienTich: 5,
        gia: 6,
        tinhTrang: 7,
      },
      maCanCol: 1,
      maCheckCol: 0,
      phoneColumns: [],
    }
  }
  const hit = cache.get(board)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data

  const cfg = BOARDS[board]
  const tabs = await Promise.all(cfg.tabs.map((t) => readTab(cfg.sheetId, t)))

  const headers = [...tabs[0].headers]
  for (const tab of tabs.slice(1)) {
    for (const header of tab.headers) {
      if (
        header &&
        !headers.some((existing) => normalize(existing) === normalize(header))
      ) {
        headers.push(header)
      }
    }
  }
  const normHeaders = headers.map(normalize)
  const maCanCol = findCol(normHeaders, MA_CAN)
  const maCheckCol = findCol(normHeaders, MA_CHECK)

  const rows: Listing[] = []
  tabs.forEach((t, ti) => {
    const own = t.headers.map(normalize)
    const map = normHeaders.map((h, index) =>
      h ? own.indexOf(h) : own[index] === '' ? index : -1,
    )
    t.body.forEach((r, i) => {
      const cells = map.map((k) => (r[k] ?? '').trim())
      const hasKey = [maCanCol, maCheckCol].some(
        (col) => cells[col] && !cells[col].startsWith('#'),
      )
      if (!hasKey) return
      const rowNumber = t.headerIdx + 2 + i
      rows.push({
        id: `${ti}:${rowNumber}`,
        sheet: cfg.tabs[ti].name,
        rowNumber,
        cells,
      })
    })
  })

  const filterColumns = {} as Record<FilterKey, number>
  for (const f of FILTER_FIELDS)
    filterColumns[f.key] = findCol(normHeaders, [...f.match])

  const data: Listings = {
    headers,
    rows,
    filterColumns,
    maCanCol,
    maCheckCol,
    phoneColumns: normHeaders.flatMap((header, index) =>
      PHONE.some((name) => matchesHeader(header, name)) ? [index] : [],
    ),
  }
  cache.set(board, { at: Date.now(), data })
  return data
}

/* ------------------------------------------------------------------ */
/* Roles                                                                */
/* ------------------------------------------------------------------ */

const FULL_ACCESS_ROLES = ['admin', 'gdkd', 'gdcn']

/** Admin, GDKD and GDCN see every column; everyone else (Sales) does not. */
export function hasFullAccess(role: string | undefined) {
  return FULL_ACCESS_ROLES.includes(normalize(role ?? ''))
}

/** Column indexes the role may see ("Mã căn", "SĐT", "Chủ nhà" are hidden for Sales). */
export function visibleColumns(
  listings: Listings,
  role: string | undefined,
): number[] {
  const all = listings.headers.map((_, i) => i)
  if (hasFullAccess(role)) return all
  const hidden = [...MA_CAN, ...PHONE, ...OWNER]
  return all.filter(
    (index) =>
      !hidden.some((name) =>
        matchesHeader(normalize(listings.headers[index]), name),
      ),
  )
}

/** Lowercase, NFC, no whitespace — for matching "Mã căn" / "Mã check". */
export const codeKey = (s: string) => normalize(s).replace(/\s+/g, '')

/* ------------------------------------------------------------------ */
/* Misc                                                                 */
/* ------------------------------------------------------------------ */

function asNumber(v: string): number | null {
  if (!/^[\d.,\s]+$/.test(v)) return null
  const n = parseFloat(v.replace(/[,\s]/g, ''))
  return Number.isFinite(n) ? n : null
}

export function uniqueSorted(values: string[]): string[] {
  const uniq = [...new Set(values.filter(Boolean))]
  const nums = uniq.map(asNumber)
  if (nums.every((n) => n !== null)) {
    return uniq
      .map((v, i) => [v, nums[i] as number] as const)
      .sort((a, b) => a[1] - b[1])
      .map(([v]) => v)
  }
  return uniq.sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }))
}
