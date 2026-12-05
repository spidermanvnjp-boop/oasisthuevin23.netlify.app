import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

import { BOARD_KEYS, dialablePhone, splitPhones } from './listing-boards'

/*
 * Server functions used by the pages. Server-only modules are imported lazily
 * inside handlers so nothing secret (or node-only) leaks into the client bundle.
 */

export type LoginResult =
  | { ok: true; name: string }
  | { ok: false; reason: 'not_member' | 'wrong_password' | 'error' }

export const login = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      nickname: z.string().trim().min(1).max(100),
      password: z.string().min(1).max(200),
    }),
  )
  .handler(async ({ data }): Promise<LoginResult> => {
    const { verifyLogin } = await import('./sheets.server')
    const { createSession, isDemoMode } = await import('./session.server')
    if (isDemoMode()) return { ok: false, reason: 'error' }
    try {
      const r = await verifyLogin(data.nickname, data.password)
      if (r.status !== 'ok') return { ok: false, reason: r.status }
      createSession(r.nickname, r.name, r.role, r.loginCount)
      return { ok: true, name: r.name }
    } catch (err) {
      console.error('[login]', err)
      return { ok: false, reason: 'error' }
    }
  })

export const getLoginMode = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { isDemoMode } = await import('./session.server')
    return { demo: isDemoMode() }
  },
)

export const startDemo = createServerFn({ method: 'POST' }).handler(
  async () => {
    const { startDemoSession } = await import('./session.server')
    startDemoSession()
  },
)

export const logout = createServerFn({ method: 'POST' }).handler(async () => {
  const { clearSession } = await import('./session.server')
  clearSession()
  return { ok: true }
})

export const getSession = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { readSession } = await import('./session.server')
    const { cleanRole, hasFullAccess } = await import('./sheets.server')
    const s = readSession()
    return s
      ? {
          nickname: s.nickname,
          name: s.name,
          role: cleanRole(s.role),
          loginCount: s.loginCount ?? null,
          demo: s.demo === true,
          canSearchUnitCode: hasFullAccess(s.role),
        }
      : null
  },
)

export type FilterOption = {
  key: string
  label: string
  available: boolean
  options: string[]
}

export const getSearchBoards = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { readSession } = await import('./session.server')
    const session = readSession()
    if (!session) throw new Error('Unauthorized')
    const { FILTER_FIELDS, getListings, uniqueSorted } =
      await import('./sheets.server')
    const settled = await Promise.allSettled(
      BOARD_KEYS.map((board) => getListings(board, session.demo)),
    )

    const metadata = (entry: (typeof settled)[number]) => {
      if (entry.status === 'rejected') return null
      const listings = entry.value
      const filters: FilterOption[] = FILTER_FIELDS.map((field) => {
        const col = listings.filterColumns[field.key]
        return {
          key: field.key,
          label: field.label,
          available: col >= 0,
          options:
            col >= 0
              ? uniqueSorted(listings.rows.map((row) => row.cells[col]))
              : [],
        }
      })
      return { total: listings.rows.length, filters }
    }

    return { thue: metadata(settled[0]), cn: metadata(settled[1]) }
  },
)

export type SearchResult = {
  rows: {
    id: string
    fields: { label: string; value: string; phone: boolean }[]
  }[]
  quick: boolean
  /** Whether the search was written to sheet 01. */
  /** "pending": the write was handed off to run after the response. */
  logStatus: 'ok' | 'not_configured' | 'error' | 'demo' | 'pending'
}

/** Netlify's request context lets work continue after the response is sent. */
function netlifyWaitUntil(): ((promise: Promise<unknown>) => void) | null {
  const context = (
    globalThis as {
      Netlify?: {
        context?: { waitUntil?: (promise: Promise<unknown>) => void } | null
      }
    }
  ).Netlify?.context
  const waitUntil = context?.waitUntil
  return typeof waitUntil === 'function' ? waitUntil.bind(context) : null
}

const filterSchema = z.object({
  board: z.enum(BOARD_KEYS),
  code: z.string().trim().min(1).max(200).optional(),
  loaiCan: z.string().max(200).optional(),
  duong: z.string().max(200).optional(),
  huong: z.string().max(200).optional(),
  dienTich: z.string().max(200).optional(),
  gia: z.string().max(200).optional(),
  tinhTrang: z.string().max(200).optional(),
})

export const searchListings = createServerFn({ method: 'POST' })
  .validator(filterSchema)
  .handler(async ({ data }): Promise<SearchResult> => {
    const { readSession } = await import('./session.server')
    const session = readSession()
    if (!session) throw new Error('Unauthorized')

    const {
      BOARDS,
      FILTER_FIELDS,
      getListings,
      appendSearchLog,
      codeKey,
      hasFullAccess,
      visibleColumns,
      vnNow,
    } = await import('./sheets.server')
    const listings = await getListings(data.board, session.demo)

    const active = FILTER_FIELDS.filter((f) => data[f.key]).map((f) => ({
      col: listings.filterColumns[f.key],
      value: data[f.key] as string,
    }))
    const code = data.code ? codeKey(data.code) : ''
    const canSearchUnitCode = hasFullAccess(session.role)
    const rows = code
      ? listings.rows.filter(
          (row) =>
            codeKey(row.checkCode) === code ||
            (canSearchUnitCode && codeKey(row.unitCode) === code),
        )
      : listings.rows.filter((row) =>
          active.every(
            (filter) =>
              filter.col >= 0 && row.cells[filter.col] === filter.value,
          ),
        )

    // One cell per search, values separated by ",".
    const entry = [
      vnNow(),
      BOARDS[data.board].label,
      ...(code
        ? ['Tìm kiếm nhanh']
        : FILTER_FIELDS.map((f) => `${f.label}: ${data[f.key] || 'Tất cả'}`)),
      `Kết quả: ${rows.length}`,
    ].join(', ')

    // Writing the log goes through Apps Script (~1 s, sometimes much more), so
    // on Netlify it runs after the response instead of delaying the results.
    let logStatus: SearchResult['logStatus'] = 'demo'
    if (!session.demo) {
      const write = appendSearchLog(session.nickname, entry)
      const waitUntil = netlifyWaitUntil()
      if (waitUntil) {
        waitUntil(write)
        logStatus = 'pending'
      } else logStatus = await write
    }

    const allowed = new Set(visibleColumns(listings, session.role))
    return {
      rows: rows.map((row) => ({
        id: row.id,
        fields: row.columnOrder
          .filter((col) => allowed.has(col))
          .map((col) => ({
            label: listings.headers[col],
            value: row.cells[col],
            phone: listings.phoneColumns.includes(col),
          })),
      })),
      quick: Boolean(code),
      logStatus,
    }
  })

export const logListingCall = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      board: z.enum(BOARD_KEYS),
      rowId: z
        .string()
        .regex(/^\d+:\d+$/)
        .max(32),
      phone: z.string().regex(/^\+?\d{3,15}$/),
    }),
  )
  .handler(async ({ data }) => {
    const { readSession } = await import('./session.server')
    const { BOARDS, appendCallLog, getListings, hasFullAccess, vnNow } =
      await import('./sheets.server')
    const session = readSession()
    if (!session || session.demo || !hasFullAccess(session.role))
      throw new Error('Unauthorized')

    const calledAt = vnNow()
    const listings = await getListings(data.board)
    const row = listings.rows.find((listing) => listing.id === data.rowId)
    const unit = row?.unitCode
    const phone =
      row &&
      listings.phoneColumns
        .flatMap((col) => splitPhones(row.cells[col] ?? ''))
        .find((number) => dialablePhone(number) === data.phone)
    if (!unit || unit.startsWith('#') || !phone)
      throw new Error('Listing phone not found')

    const entry = [BOARDS[data.board].label, unit, phone, calledAt].join(', ')
    return appendCallLog(session.nickname, entry)
  })
