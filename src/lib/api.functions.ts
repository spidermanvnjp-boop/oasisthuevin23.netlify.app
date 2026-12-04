import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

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
    const { createSession } = await import('./session.server')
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

export const logout = createServerFn({ method: 'POST' }).handler(async () => {
  const { clearSession } = await import('./session.server')
  clearSession()
  return { ok: true }
})

export const getSession = createServerFn({ method: 'GET' }).handler(async () => {
  const { readSession } = await import('./session.server')
  const s = readSession()
  return s
    ? { nickname: s.nickname, name: s.name, searchCount: s.loginCount ?? null }
    : null
})

export type FilterOption = {
  key: string
  label: string
  available: boolean
  options: string[]
}

export const getFilterOptions = createServerFn({ method: 'GET' }).handler(
  async (): Promise<FilterOption[]> => {
    const { readSession } = await import('./session.server')
    if (!readSession()) throw new Error('Unauthorized')
    const { FILTER_FIELDS, getListings, uniqueSorted } = await import('./sheets.server')
    const listings = await getListings('thue')
    return FILTER_FIELDS.map((f) => {
      const col = listings.filterColumns[f.key]
      return {
        key: f.key,
        label: f.label,
        available: col >= 0,
        options: col >= 0 ? uniqueSorted(listings.rows.map((r) => r.cells[col])) : [],
      }
    })
  },
)

export type SearchResult = {
  headers: string[]
  rows: { rowNumber: number; cells: string[] }[]
  /** Whether the search was written to sheet 01. */
  logStatus: 'ok' | 'not_configured' | 'error'
  /** Total searches logged for this member in sheet 01 (rows 6+), if known. */
  searchCount: number | null
}

const filterSchema = z.object({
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

    const { FILTER_FIELDS, getListings, appendSearchLog, vnNow } = await import(
      './sheets.server'
    )
    const listings = await getListings('thue')

    const active = FILTER_FIELDS.filter((f) => data[f.key]).map((f) => ({
      col: listings.filterColumns[f.key],
      value: data[f.key] as string,
    }))
    const rows = listings.rows.filter((r) =>
      active.every((a) => a.col < 0 || r.cells[a.col] === a.value),
    )

    // One cell per search, values separated by ",".
    const entry = [
      vnNow(),
      ...FILTER_FIELDS.map((f) => `${f.label}: ${data[f.key] || 'Tất cả'}`),
      `Kết quả: ${rows.length}`,
    ].join(', ')

    const logStatus = await appendSearchLog(session.nickname, entry)

    return {
      headers: listings.headers,
      rows,
      logStatus,
      searchCount: session.loginCount ?? null,
    }
  })
