import { useRef, useState } from 'react'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { ChevronDown, Loader2, LogOut, RotateCcw, Search, SearchX } from 'lucide-react'

import { Logo } from '@/components/logo'
import {
  getFilterOptions,
  getSession,
  logout,
  searchListings,
  type FilterOption,
  type SearchResult,
} from '@/lib/api.functions'
import { cn } from '@/lib/utils'

export const Route = createFileRoute('/tra-cuu')({
  head: () => ({ meta: [{ title: 'Tra cứu bảng hàng · Oasis Realty Vin23' }] }),
  beforeLoad: async () => {
    const session = await getSession()
    if (!session) throw redirect({ to: '/' })
    return { session }
  },
  loader: async () => ({ filters: await getFilterOptions() }),
  component: SearchPage,
})

type Filters = Record<string, string>

function SearchPage() {
  const { session } = Route.useRouteContext()
  const { filters } = Route.useLoaderData()
  const navigate = useNavigate()

  const [values, setValues] = useState<Filters>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SearchResult | null>(null)
  const [searchCount, setSearchCount] = useState<number | null>(session.searchCount)
  const resultsRef = useRef<HTMLDivElement>(null)

  async function onSearch(e: React.FormEvent) {
    e.preventDefault()
    setPending(true)
    setError(null)
    try {
      const data = Object.fromEntries(Object.entries(values).filter(([, v]) => v))
      const r = await searchListings({ data })
      setResult(r)
      if (r.searchCount != null) setSearchCount(r.searchCount)
      requestAnimationFrame(() =>
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      )
    } catch {
      setError('Không tải được dữ liệu. Vui lòng thử lại hoặc đăng nhập lại.')
    } finally {
      setPending(false)
    }
  }

  async function onLogout() {
    await logout()
    await navigate({ to: '/' })
  }

  return (
    <div className="min-h-dvh bg-background">
      <header className="bg-oasis text-primary-foreground">
        <div className="mx-auto flex max-w-content items-center gap-3 px-4 pb-6 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
          <Logo width={38} className="h-auto shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-xs uppercase tracking-[0.18em] text-gold-light/80">
              Oasis Realty Vin23 chào mừng bạn
            </p>
            <h1 className="truncate font-display text-xl font-bold text-gold-gradient sm:text-2xl">
              {session.name || session.nickname}
            </h1>
            {searchCount != null && (
              <p className="mt-0.5 text-sm text-gold-light/90">
                Đã đăng nhập:{' '}
                <span className="font-semibold text-gold-light">
                  {searchCount.toLocaleString('vi-VN')}
                </span>{' '}
                lần
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-gold/40 px-3 text-sm text-gold-light hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-gold"
          >
            <LogOut className="size-4" />
            <span className="hidden sm:inline">Đăng xuất</span>
            <span className="sr-only sm:hidden">Đăng xuất</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-content px-4 pb-16 sm:px-6">
        <form
          onSubmit={onSearch}
          className="-mt-3 rounded-2xl border border-border bg-card p-4 shadow-lg shadow-primary/5 sm:p-6"
        >
          <h2 className="font-display text-lg font-bold text-primary">Tra cứu bảng hàng</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Ô nào để “Tất cả” sẽ không lọc theo tiêu chí đó.
          </p>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            {filters.map((f) => (
              <FilterSelect
                key={f.key}
                filter={f}
                value={values[f.key] ?? ''}
                onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))}
              />
            ))}
          </div>

          <div className="mt-5 flex gap-3">
            <button
              type="submit"
              disabled={pending}
              className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-primary-foreground shadow-md transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-70"
            >
              {pending ? (
                <Loader2 className="size-5 animate-spin motion-reduce:animate-none" />
              ) : (
                <Search className="size-5 text-gold" />
              )}
              Tìm kiếm
            </button>
            <button
              type="button"
              onClick={() => {
                setValues({})
                setResult(null)
              }}
              aria-label="Xoá bộ lọc"
              className="flex h-12 w-12 items-center justify-center rounded-xl border border-input text-primary hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring"
            >
              <RotateCcw className="size-5" />
            </button>
          </div>

          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </p>
          )}
        </form>

        <div ref={resultsRef} className="scroll-mt-4 pt-6">
          {pending && !result && <ResultsSkeleton />}
          {result && <Results result={result} />}
          {!result && !pending && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Chọn tiêu chí và bấm <strong className="text-primary">Tìm kiếm</strong> để xem bảng hàng.
            </p>
          )}
        </div>
      </main>
    </div>
  )
}

function FilterSelect({
  filter,
  value,
  onChange,
}: {
  filter: FilterOption
  value: string
  onChange: (v: string) => void
}) {
  const id = `f-${filter.key}`
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {filter.label}
      </label>
      <div className="relative">
        <select
          id={id}
          value={value}
          disabled={!filter.available}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            'h-11 w-full appearance-none truncate rounded-xl border border-input bg-background pl-3 pr-9 text-[15px] text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:opacity-60',
            value && 'border-gold bg-accent font-medium text-primary',
          )}
        >
          <option value="">{filter.available ? 'Tất cả' : 'Chưa có dữ liệu'}</option>
          {filter.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      </div>
    </div>
  )
}

const URL_RE = /^https?:\/\/\S+$/i

function LogNotice({ status }: { status: SearchResult['logStatus'] }) {
  if (status === 'ok') return null
  return (
    <p
      role="status"
      className="mb-3 rounded-xl border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-foreground/80"
    >
      {status === 'not_configured'
        ? 'Chưa kết nối ghi Google Sheet 01: lượt tìm kiếm này chưa được lưu log. Quản trị viên cần cài Apps Script.'
        : 'Không ghi được log vào Google Sheet 01. Vui lòng kiểm tra lại cấu hình Apps Script.'}
    </p>
  )
}

function Results({ result }: { result: SearchResult }) {
  if (result.rows.length === 0) {
    return (
      <>
      <LogNotice status={result.logStatus} />
      <div className="flex flex-col items-center gap-2 py-12 text-center">
        <SearchX className="size-10 text-gold" />
        <p className="font-medium text-primary">Không có căn nào phù hợp</p>
        <p className="text-sm text-muted-foreground">Thử chọn “Tất cả” ở một vài tiêu chí.</p>
      </div>
      </>
    )
  }

  return (
    <section aria-label="Kết quả tìm kiếm">
      <LogNotice status={result.logStatus} />
      <p className="mb-3 text-sm text-muted-foreground">
        Tìm thấy <strong className="text-primary">{result.rows.length}</strong> căn
      </p>
      <ol className="overflow-hidden rounded-2xl border border-border">
        {result.rows.map((row, i) => (
          <li key={row.rowNumber}>
            {i > 0 && (
              <div className={cn('py-0', i % 2 === 0 ? 'bg-card' : 'bg-accent/60')}>
                <hr className="mx-auto w-[30%] border-0 border-t-2 border-gold" />
              </div>
            )}
            <dl
              className={cn(
                'grid grid-cols-[minmax(6.5rem,34%)_1fr] gap-x-3 gap-y-1.5 px-4 py-4 text-sm sm:px-6',
                i % 2 === 0 ? 'bg-card' : 'bg-accent/60',
              )}
            >
              {result.headers.map((h, c) => {
                const v = row.cells[c]
                return (
                  <div key={c} className="contents">
                    <dt className="text-muted-foreground">{h}</dt>
                    <dd className={cn('min-w-0 break-words', c === 1 ? 'font-semibold text-primary' : 'text-foreground')}>
                      {!v ? (
                        <span className="text-muted-foreground/60">—</span>
                      ) : URL_RE.test(v) ? (
                        <a
                          href={v}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-gold-dark underline underline-offset-2"
                        >
                          Xem ảnh
                        </a>
                      ) : (
                        v
                      )}
                    </dd>
                  </div>
                )
              })}
            </dl>
          </li>
        ))}
      </ol>
    </section>
  )
}

function ResultsSkeleton() {
  return (
    <div className="space-y-3" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2 rounded-2xl border border-border bg-card p-4">
          {[0, 1, 2, 3, 4].map((j) => (
            <div key={j} className="h-3.5 animate-pulse rounded bg-muted motion-reduce:animate-none" style={{ width: `${55 + ((i + j) % 3) * 15}%` }} />
          ))}
        </div>
      ))}
    </div>
  )
}
