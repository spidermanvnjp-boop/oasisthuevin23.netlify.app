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

type ScriptLoginResult =
  | {
      status: 'ok'
      name: string
      nickname: string
      loginCount?: number
      role?: string
    }
  | { status: 'not_member' }
  | { status: 'wrong_password' }

function scriptConfig() {
  const url = process.env.APPS_SCRIPT_URL?.trim()
  const secret = process.env.APPS_SCRIPT_SECRET?.trim()
  if (!url || !secret) return null
  // The web app URL must be the deployment URL (…/macros/s/<id>/exec), not the
  // editor URL (…/home/projects/<id>/edit) — the editor URL never accepts writes.
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec/.test(url)) {
    console.error(
      '[sheets] APPS_SCRIPT_URL is not a web app URL — it must look like https://script.google.com/macros/s/<id>/exec',
    )
    return null
  }
  return { url, secret }
}

export function isWriteEnabled() {
  return scriptConfig() !== null
}

async function callScript<T>(payload: Record<string, unknown>): Promise<T> {
  const cfg = scriptConfig()
  if (!cfg) throw new Error('Apps Script is not configured')
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, secret: cfg.secret }),
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw new Error(`Apps Script error (${res.status})`)
  const text = await res.text()
  let data: { status?: string; message?: string }
  try {
    data = JSON.parse(text)
  } catch {
    // Usually means the web app isn't deployed with access "Anyone".
    throw new Error('Apps Script did not return JSON (check deployment access)')
  }
  if (data.status === 'forbidden')
    throw new Error('Apps Script secret mismatch')
  if (data.status === 'error')
    throw new Error(`Apps Script error: ${data.message ?? ''}`)
  return data as T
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

/** Role ("Roles" row of sheet 01) read from the public CSV. */
async function csvRole(nickname: string): Promise<string> {
  try {
    const rows = await fetchCsv(MEMBERS_SHEET_ID)
    const c = memberColumn(rows, nickname)
    if (c < 0) return ''
    return (rows[labelRow(rows, 'roles', -1)]?.[c] ?? '').trim()
  } catch {
    return ''
  }
}

export async function verifyLogin(
  nickname: string,
  password: string,
): Promise<LoginOutcome> {
  if (isWriteEnabled()) {
    // Apps Script verifies, increments "Lượt đăng nhập" and stamps
    // "Đăng nhập gần nhất" atomically.
    try {
      const r = await callScript<ScriptLoginResult>({
        action: 'login',
        nickname,
        password,
      })
      if (r.status === 'ok') {
        return {
          status: 'ok',
          name: r.name,
          nickname: r.nickname,
          loginCount:
            typeof r.loginCount === 'number' ? r.loginCount : undefined,
          // Older script versions don't return the role — read it from the CSV.
          role: r.role?.trim() ?? (await csvRole(r.nickname)),
        }
      }
      return r
    } catch (err) {
      // Don't lock members out if the script is misconfigured — fall back to
      // the public CSV (works only while sheet 01 is link-readable).
      console.error(
        '[sheets] Apps Script login failed, falling back to CSV',
        err,
      )
    }
  }

  // Read-only fallback: verify against the public CSV export.
  const rows = await fetchCsv(MEMBERS_SHEET_ID)
  const c = memberColumn(rows, nickname)
  if (c < 0) return { status: 'not_member' }
  if ((rows[2]?.[c] ?? '').trim() !== password.trim())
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

export async function appendSearchLog(
  nickname: string,
  entry: string,
): Promise<LogStatus> {
  if (!isWriteEnabled()) {
    console.warn('[sheets] APPS_SCRIPT_URL not set — search log skipped')
    return 'not_configured'
  }
  try {
    const r = await callScript<{ status: string }>({
      action: 'log',
      nickname,
      entry,
    })
    return r.status === 'ok' ? 'ok' : 'error'
  } catch (err) {
    console.error('[search-log]', err)
    return 'error'
  }
}

/** Appends one call entry to the member's column in the "CalLog" tab. */
export async function appendCallLog(
  nickname: string,
  name: string,
  entry: string,
): Promise<LogStatus> {
  if (!isWriteEnabled()) {
    console.warn('[sheets] APPS_SCRIPT_URL not set — call log skipped')
    return 'not_configured'
  }
  try {
    const r = await callScript<{ status: string; message?: string }>({
      action: 'calllog',
      nickname,
      name,
      entry,
    })
    if (r.status !== 'ok') {
      console.error(
        '[call-log] Apps Script answered',
        r.status,
        r.message ?? '',
      )
      return 'error'
    }
    return 'ok'
  } catch (err) {
    console.error('[call-log]', err)
    return 'error'
  }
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
