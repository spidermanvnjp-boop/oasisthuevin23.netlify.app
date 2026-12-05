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
 * Listings use the public CSV export. Member verification and writes
 * go through a Google Apps Script web app bound to sheet 01 —
 * see docs/google-apps-script.gs.
 */

import { z } from 'zod'

import { BOARD_LABELS, type BoardKey } from './listing-boards'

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
    role: z.string().default('').transform(cleanRole),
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

/*
 * Google's /exec endpoint answers every POST with a 302 to a
 * script.googleusercontent.com "echo" URL that holds the JSON reply. Measured
 * from a server, a healthy round trip takes ~0.5–1.5 s, but roughly one
 * connection in three stalls forever (on the POST or on the echo GET). So:
 * - the redirect is followed manually; the echo GET is idempotent and retried
 *   quickly on its own short timeout;
 * - if the POST itself does not answer, another copy is started
 *   every few seconds in parallel and the first reply wins. Every copy carries the same
 *   requestId, which the Apps Script uses to run the action only once.
 */
const SCRIPT_HEDGE_AT_MS = [0, 2_500, 5_000, 7_500, 10_000, 13_000]
const SCRIPT_POST_TIMEOUT_MS = 12_000
const SCRIPT_ECHO_TIMEOUT_MS = 3_000
const SCRIPT_ECHO_TRIES = 3
const SCRIPT_TOTAL_MS = 25_000

class ScriptHttpError extends Error {
  status: number
  constructor(status: number) {
    super(`Apps Script error (${status})`)
    this.status = status
  }
}

const withTimeout = (signal: AbortSignal, ms: number) =>
  AbortSignal.any([signal, AbortSignal.timeout(ms)])

async function readScriptJson(res: Response) {
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new ScriptHttpError(res.status)
  }
  return res.json().catch(() => null) as Promise<unknown>
}

async function readEcho(url: string, signal: AbortSignal) {
  let lastError: unknown
  for (let i = 0; i < SCRIPT_ECHO_TRIES && !signal.aborted; i++) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal: withTimeout(signal, SCRIPT_ECHO_TIMEOUT_MS),
      })
      return await readScriptJson(res)
    } catch (err) {
      lastError = err
    }
  }
  throw lastError ?? new Error('Apps Script could not be reached')
}

async function postScript(url: string, body: string, signal: AbortSignal) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body,
    redirect: 'manual',
    signal: withTimeout(signal, SCRIPT_POST_TIMEOUT_MS),
  })
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location')
    await res.body?.cancel().catch(() => {})
    if (!location) throw new ScriptHttpError(res.status)
    return readEcho(new URL(location, url).toString(), signal)
  }
  return readScriptJson(res)
}

/** Runs `attempt` with staggered parallel copies; the first success wins. */
function hedged<T>(attempt: (signal: AbortSignal) => Promise<T>) {
  return new Promise<T>((resolve, reject) => {
    const controller = new AbortController()
    const timers: ReturnType<typeof setTimeout>[] = []
    let started = 0
    let running = 0
    let settled = false
    let lastError: unknown

    const finish = () => {
      settled = true
      timers.forEach(clearTimeout)
      controller.abort()
    }
    const launch = () => {
      if (settled || started >= SCRIPT_HEDGE_AT_MS.length) return
      started++
      running++
      attempt(controller.signal).then(
        (value) => {
          if (settled) return
          finish()
          resolve(value)
        },
        (err) => {
          running--
          lastError = err
          if (settled) return
          if (started < SCRIPT_HEDGE_AT_MS.length) {
            if (running === 0) launch()
          } else if (running === 0) {
            finish()
            reject(lastError)
          }
        },
      )
    }

    SCRIPT_HEDGE_AT_MS.forEach((at, i) => {
      if (i === 0) launch()
      else timers.push(setTimeout(launch, at))
    })
    timers.push(
      setTimeout(() => {
        if (settled) return
        finish()
        reject(lastError ?? new Error('Apps Script timed out'))
      }, SCRIPT_TOTAL_MS),
    )
  })
}

async function callScript(
  cfg: NonNullable<ReturnType<typeof scriptConfig>>,
  payload: Record<string, unknown>,
) {
  const body = JSON.stringify({
    ...payload,
    requestId: crypto.randomUUID(),
    secret: cfg.secret,
  })
  const started = Date.now()
  const json = await hedged((signal) =>
    postScript(cfg.url, body, signal),
  ).catch((err: unknown) => {
    console.error(
      `[apps-script:${String(payload.action)}] failed after ${Date.now() - started}ms`,
      err,
    )
    if (err instanceof ScriptHttpError) throw err
    throw new Error('Apps Script could not be reached')
  })
  const elapsed = Date.now() - started
  if (elapsed > 3_000)
    console.warn(
      `[apps-script:${String(payload.action)}] slow reply: ${elapsed}ms`,
    )
  const reply = scriptReply.safeParse(json)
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
      loginCount: number
      role: string
    }
  | { status: 'not_member' }
  | { status: 'wrong_password' }

export async function verifyLogin(
  nickname: string,
  password: string,
): Promise<LoginOutcome> {
  const cfg = scriptConfig()
  if (!cfg)
    throw new Error('Apps Script configuration is required for member login')
  const response = await callScript(cfg, {
    action: 'login',
    nickname,
    password,
  })
  const reply = scriptLogin.safeParse(response)
  if (!reply.success) throw new Error('Invalid Apps Script login response')
  if (reply.data.status === 'ok' && !Object.hasOwn(response, 'role')) {
    console.warn(
      '[login] Apps Script did not return a role; check the web app deployment version',
    )
  }
  return reply.data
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
  columnOrder: number[]
  unitCode: string
  checkCode: string
}

export type Listings = {
  headers: string[]
  rows: Listing[]
  /** Column index for each filter, or -1 when the sheet has no such column. */
  filterColumns: Record<FilterKey, number>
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
/** Older copies are still served (and refreshed in the background) up to this age. */
const STALE_MS = 10 * 60_000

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
          columnOrder: [0, 1, 2, 3, 4, 5, 6, 7],
          unitCode: rent ? 'THUE-01' : 'CN-01',
          checkCode: rent ? 'MAU-THUE' : 'MAU-CN',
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
      phoneColumns: [],
    }
  }
  const hit = cache.get(board)
  const age = hit ? Date.now() - hit.at : Infinity
  if (hit && age < CACHE_MS) return hit.data
  if (hit && age < STALE_MS) {
    // Serve the previous copy instantly and refresh it in the background.
    refreshListings(board).catch((err) =>
      console.error('[sheets:listings] background refresh failed', err),
    )
    return hit.data
  }
  return refreshListings(board)
}

const inflight = new Map<BoardKey, Promise<Listings>>()

function refreshListings(board: BoardKey): Promise<Listings> {
  const running = inflight.get(board)
  if (running) return running
  const task = loadListings(board).finally(() => inflight.delete(board))
  inflight.set(board, task)
  return task
}

async function loadListings(board: BoardKey): Promise<Listings> {
  const cfg = BOARDS[board]
  const tabs = await Promise.all(cfg.tabs.map((t) => readTab(cfg.sheetId, t)))

  const headers: string[] = []
  const columnsByKey = new Map<string, number>()
  const rows: Listing[] = []
  tabs.forEach((t, ti) => {
    const own = t.headers.map(normalize)
    const unitCol = findCol(own, MA_CAN)
    const checkCol = findCol(own, MA_CHECK)
    const occurrences = new Map<string, number>()
    const columnOrder = own.map((header, index) => {
      const occurrence = (occurrences.get(header) ?? 0) + 1
      occurrences.set(header, occurrence)
      const key = header ? `${header}\0${occurrence}` : `\0${index}`
      const existing = columnsByKey.get(key)
      if (existing !== undefined) return existing
      const column = headers.length
      headers.push(t.headers[index])
      columnsByKey.set(key, column)
      return column
    })
    t.body.forEach((r, i) => {
      const unitCode = (r[unitCol] ?? '').trim()
      const checkCode = (r[checkCol] ?? '').trim()
      if (![unitCode, checkCode].some((code) => code && !code.startsWith('#')))
        return
      const cells: string[] = []
      columnOrder.forEach((column, index) => {
        cells[column] = (r[index] ?? '').trim()
      })
      const rowNumber = t.headerIdx + 2 + i
      rows.push({
        id: `${ti}:${rowNumber}`,
        sheet: cfg.tabs[ti].name,
        rowNumber,
        cells,
        columnOrder,
        unitCode,
        checkCode,
      })
    })
  })

  const normHeaders = headers.map(normalize)
  for (const row of rows) {
    row.cells = headers.map((_, index) => row.cells[index] ?? '')
  }

  const filterColumns = {} as Record<FilterKey, number>
  for (const f of FILTER_FIELDS)
    filterColumns[f.key] = findCol(normHeaders, [...f.match])

  const data: Listings = {
    headers,
    rows,
    filterColumns,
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

export function cleanRole(role: string) {
  return role.replace(/[\u200B-\u200D\uFEFF]/g, '').trim()
}

/** Admin, GDKD and GDCN see every column; everyone else (Sales) does not. */
export function hasFullAccess(role: string | undefined) {
  return FULL_ACCESS_ROLES.includes(normalize(cleanRole(role ?? '')))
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
