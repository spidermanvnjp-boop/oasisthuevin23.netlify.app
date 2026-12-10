import { useRef, useState } from 'react'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import {
  Check,
  ChevronDown,
  Copy,
  Loader2,
  LogOut,
  RotateCcw,
  Search,
  SearchX,
} from 'lucide-react'

import { Logo } from '@/components/logo'
import {
  getSearchBoards,
  getSession,
  logListingCall,
  logout,
  searchListings,
  type FilterOption,
  type SearchResult,
} from '@/lib/api.functions'
import {
  BOARD_KEYS,
  BOARD_LABELS,
  dialablePhone,
  headerIcon,
  splitPhones,
  type BoardKey,
} from '@/lib/listing-boards'
import { cn } from '@/lib/utils'

export const Route = createFileRoute('/tra-cuu')({
  head: () => ({ meta: [{ title: 'Tra cứu bảng hàng · Oasis Realty Vin23' }] }),
  beforeLoad: async () => {
    const session = await getSession()
    if (!session) throw redirect({ to: '/' })
    return { session }
  },
  loader: () => getSearchBoards(),
  component: SearchPage,
})

type Filters = Record<string, string>

function SearchPage() {
  const { session } = Route.useRouteContext()
  const boards = Route.useLoaderData()
  const total =
    boards.thue && boards.cn ? boards.thue.total + boards.cn.total : null
  const navigate = useNavigate()

  const [board, setBoard] = useState<BoardKey>('thue')
  const [values, setValues] = useState<Filters>({})
  const [code, setCode] = useState('')
  const [combined, setCombined] = useState(false)
  const [pending, setPending] = useState<'quick' | 'filters' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SearchResult | null>(null)
  const resultsRef = useRef<HTMLDivElement>(null)

  async function onSearch(e: React.FormEvent, mode: 'quick' | 'filters') {
    e.preventDefault()
    if (pending || (mode === 'quick' && !code.trim())) return
    setPending(mode)
    setError(null)
    setResult(null)
    try {
      const trimmed = code.trim()
      // "Tìm kiếm kép": both buttons search the code and the filters together.
      const data = combined
        ? { ...values, board, ...(trimmed && { code: trimmed, combined: true }) }
        : mode === 'quick'
          ? { board, code: trimmed }
          : { ...values, board }
      const r = await searchListings({ data })
      setResult(r)
      requestAnimationFrame(() =>
        resultsRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        }),
      )
    } catch {
      setError('Không tải được dữ liệu. Vui lòng thử lại hoặc đăng nhập lại.')
    } finally {
      setPending(null)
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
            <h1 className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="min-w-0 truncate font-display text-xl font-bold text-gold-gradient sm:text-2xl">
                {session.name || session.nickname}
              </span>
              {!session.demo && (
                <span className="max-w-full break-words rounded-full border border-gold-light/40 px-2 py-0.5 text-xs font-semibold text-gold-light">
                  {session.role || 'Chưa nhận được vai trò'}
                </span>
              )}
            </h1>
            {session.loginCount != null && (
              <p className="mt-0.5 text-sm text-gold-light/90">
                Đã đăng nhập:{' '}
                <span className="font-semibold text-gold-light">
                  {session.loginCount.toLocaleString('vi-VN')}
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
        <section className="-mt-3 rounded-2xl border border-border bg-card p-4 shadow-lg shadow-primary/5 sm:p-6">
          {session.demo && (
            <p
              role="status"
              className="mb-3 rounded-xl border border-gold/40 bg-gold/10 px-3 py-2 text-sm text-primary"
            >
              Dữ liệu mẫu · Không ghi nhật ký. Thử mã{' '}
              {board === 'thue' ? 'MAU-THUE' : 'MAU-CN'}.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-sm font-semibold text-gold-dark">
              {total == null
                ? 'Chưa tải được tổng bảng hàng.'
                : `Tổng bảng hàng: ${total.toLocaleString('vi-VN')} căn.`}
            </p>
            <h2 className="font-display text-lg font-bold text-primary">
              Tra cứu bảng hàng
            </h2>
            <fieldset disabled={!!pending} className="flex flex-wrap gap-2">
              <legend className="sr-only">Chọn bảng hàng</legend>
              {BOARD_KEYS.map((key) => (
                <label
                  key={key}
                  className={cn(
                    'inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm text-primary',
                    board === key
                      ? 'border-gold bg-accent font-semibold'
                      : 'border-input',
                  )}
                >
                  <input
                    type="radio"
                    name="board"
                    value={key}
                    className="size-4 accent-primary"
                    checked={board === key}
                    onChange={() => {
                      setBoard(key)
                      setValues({})
                      setResult(null)
                      setError(null)
                    }}
                  />
                  {BOARD_LABELS[key]}
                </label>
              ))}
            </fieldset>
          </div>

          <form onSubmit={(event) => onSearch(event, 'quick')} className="mt-4">
            <label
              htmlFor="quick-code"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Mã check hoặc Mã căn
            </label>
            <div className="flex gap-2">
              <input
                id="quick-code"
                type="text"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="off"
                maxLength={200}
                placeholder="Nhập Mã check, Mã căn hoặc vài ký tự đầu"
                className="h-11 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-base outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
              />
              <button
                type="submit"
                disabled={!!pending || !code.trim()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-gold/50 bg-accent px-3 text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
              >
                {pending === 'quick' && (
                  <Loader2
                    aria-hidden
                    className="size-4 animate-spin motion-reduce:animate-none"
                  />
                )}
                Tìm kiếm nhanh
              </button>
            </div>
            <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-gold/40 bg-gold/5 px-3 py-2.5 text-sm">
              <input
                type="checkbox"
                checked={combined}
                onChange={(event) => {
                  setCombined(event.target.checked)
                  setResult(null)
                }}
                className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
              />
              <span>
                <span className="font-semibold text-primary">Tìm kiếm kép</span>
                <span className="block text-xs text-muted-foreground">
                  Tìm đồng thời theo mã ở trên và các tiêu chí bên dưới (căn phải
                  khớp cả hai).
                </span>
              </span>
            </label>
          </form>

          <form
            onSubmit={(event) => onSearch(event, 'filters')}
            className="mt-4"
          >
            <p className="mt-0.5 text-sm text-muted-foreground">
              Ô nào để “Tất cả” sẽ không lọc theo tiêu chí đó.
            </p>
            {!boards[board] && (
              <p role="status" className="mt-2 text-sm text-muted-foreground">
                Chưa tải được bộ lọc của bảng này. Vui lòng tải lại trang hoặc
                thử tìm kiếm nhanh.
              </p>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
              {boards[board]?.filters.map((f) => (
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
                disabled={!!pending || !boards[board]}
                className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-primary-foreground shadow-md transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-70"
              >
                {pending === 'filters' ? (
                  <Loader2 className="size-5 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Search className="size-5 text-gold" />
                )}
                Tìm kiếm
              </button>
              <button
                type="button"
                disabled={!!pending}
                onClick={() => {
                  setValues({})
                  setResult(null)
                  setError(null)
                }}
                aria-label="Xoá bộ lọc"
                className="flex h-12 w-12 items-center justify-center rounded-xl border border-input text-primary hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring"
              >
                <RotateCcw className="size-5" />
              </button>
            </div>
          </form>

          {error && (
            <p
              role="alert"
              className="mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              {error}
            </p>
          )}
        </section>

        <div ref={resultsRef} className="scroll-mt-4 pt-6">
          {pending && !result && <ResultsSkeleton />}
          {result && <Results board={board} result={result} />}
          {!result && !pending && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Chọn tiêu chí và bấm{' '}
              <strong className="text-primary">Tìm kiếm</strong> để xem bảng
              hàng.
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
      <label
        htmlFor={id}
        className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        {filter.key === 'gia' ? `${filter.label}:` : filter.label}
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
          <option value="">
            {filter.available ? 'Tất cả' : 'Chưa có dữ liệu'}
          </option>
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
  if (status === 'ok' || status === 'demo') return null
  return (
    <p
      role="status"
      className="mb-3 rounded-xl border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-foreground/80"
    >
      {status === 'outdated'
        ? 'Apps Script trên Google Sheet 01 là bản cũ: lượt tìm kiếm này chưa được lưu log. Quản trị viên cần triển khai Phiên bản mới.'
        : status === 'not_configured'
        ? 'Chưa kết nối ghi Google Sheet 01: lượt tìm kiếm này chưa được lưu log. Quản trị viên cần cài Apps Script.'
        : 'Không ghi được log vào Google Sheet 01. Vui lòng kiểm tra lại cấu hình Apps Script.'}
    </p>
  )
}

function Results({ board, result }: { board: BoardKey; result: SearchResult }) {
  const [callLog, setCallLog] = useState<string | null>(null)

  function recordCall(rowId: string, phone: string) {
    setCallLog(null)
    void logListingCall({
      data: { board, rowId, phone },
      fetch: (input, init) => fetch(input, { ...init, keepalive: true }),
    })
      .then((status) => setCallLog(status === 'ok' ? null : status))
      .catch(() => setCallLog('error'))
  }
  if (result.rows.length === 0) {
    return (
      <>
        <LogNotice status={result.logStatus} />
        <div className="flex flex-col items-center gap-2 py-12 text-center">
          <SearchX className="size-10 text-gold" />
          <p className="font-medium text-primary">Không có căn nào phù hợp</p>
          <p className="text-sm text-muted-foreground">
            {result.quick
              ? 'Kiểm tra lại mã hoặc thử bảng hàng khác.'
              : 'Thử chọn “Tất cả” ở một vài tiêu chí.'}
          </p>
        </div>
      </>
    )
  }

  return (
    <section aria-label="Kết quả tìm kiếm">
      <LogNotice status={result.logStatus} />
      {callLog && (
        <p role="status" className="mb-3 text-sm text-destructive">
          {callLog === 'outdated'
            ? 'Không ghi được lượt bấm gọi vào CalLog: Apps Script trên Google Sheet 01 là bản cũ. Quản trị viên cần dán bản mới và triển khai Phiên bản mới.'
            : callLog === 'not_configured'
              ? 'Chưa kết nối Apps Script nên lượt bấm gọi chưa được ghi vào CalLog.'
              : 'Không ghi được lượt bấm gọi vào CalLog.'}
        </p>
      )}
      <p className="mb-3 text-sm text-muted-foreground">
        Tìm thấy <strong className="text-primary">{result.rows.length}</strong>{' '}
        căn
      </p>
      <ol className="overflow-hidden rounded-2xl border border-border">
        {result.rows.map((row, i) => (
          <li key={row.id}>
            {i > 0 && (
              <div
                className={cn('py-0', i % 2 === 0 ? 'bg-card' : 'bg-accent/60')}
              >
                <hr className="mx-auto w-[30%] border-0 border-t-2 border-gold" />
              </div>
            )}
            <dl
              className={cn(
                'grid grid-cols-[minmax(6.5rem,34%)_1fr] gap-x-3 gap-y-1.5 px-4 py-4 text-sm sm:px-6',
                i % 2 === 0 ? 'bg-card' : 'bg-accent/60',
              )}
            >
              {row.fields.map(({ label, value, phone: isPhone }, index) => {
                return (
                  <div key={index} className="contents">
                    <dt className="text-muted-foreground">
                      <span aria-hidden className="mr-1">
                        {headerIcon(label)}
                      </span>
                      {label}
                    </dt>
                    <dd
                      className={cn(
                        'min-w-0 break-words',
                        index === 1
                          ? 'font-semibold text-primary'
                          : 'text-foreground',
                      )}
                    >
                      {!value ? (
                        <span className="text-muted-foreground/60">—</span>
                      ) : isPhone ? (
                        <div className="flex flex-wrap gap-x-3 gap-y-1">
                          {splitPhones(value).map((number, index) => {
                            const phone = dialablePhone(number)
                            return phone ? (
                              <a
                                key={index}
                                href={`tel:${phone}`}
                                onClick={() => recordCall(row.id, phone)}
                                className="font-medium text-gold-dark underline underline-offset-2"
                              >
                                {number}
                              </a>
                            ) : (
                              <span key={index}>{number}</span>
                            )
                          })}
                        </div>
                      ) : URL_RE.test(value) ? (
                        <a
                          href={value}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-gold-dark underline underline-offset-2"
                        >
                          Xem ảnh
                        </a>
                      ) : (
                        value
                      )}
                    </dd>
                  </div>
                )
              })}
            </dl>
            <div
              className={cn(
                'flex justify-end px-4 pb-4 sm:px-6',
                i % 2 === 0 ? 'bg-card' : 'bg-accent/60',
              )}
            >
              <CopyButton text={listingText(row.fields)} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

type ResultField = SearchResult['rows'][number]['fields'][number]

/** The listing as plain text, one "🏠 Label: value" per line, for Zalo. */
function listingText(fields: ResultField[]) {
  return fields
    .map(({ label, value }) => `${headerIcon(label)} ${label}: ${value || '—'}`)
    .join('\n')
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older in-app browsers (e.g. Zalo) may lack the Clipboard API.
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    area.setSelectionRange(0, text.length)
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    area.remove()
    return ok
  }
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  async function onCopy() {
    const ok = await copyText(text)
    setState(ok ? 'copied' : 'failed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 2000)
  }

  return (
    <button
      type="button"
      onClick={onCopy}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring',
        state === 'copied'
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-gold/60 bg-background text-primary hover:bg-accent',
      )}
    >
      {state === 'copied' ? (
        <Check aria-hidden className="size-4" />
      ) : (
        <Copy aria-hidden className="size-4 text-gold-dark" />
      )}
      <span aria-live="polite">
        {state === 'copied'
          ? 'Đã copy'
          : state === 'failed'
            ? 'Không copy được'
            : 'Copy'}
      </span>
    </button>
  )
}

function ResultsSkeleton() {
  return (
    <div className="space-y-3" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="space-y-2 rounded-2xl border border-border bg-card p-4"
        >
          {[0, 1, 2, 3, 4].map((j) => (
            <div
              key={j}
              className="h-3.5 animate-pulse rounded bg-muted motion-reduce:animate-none"
              style={{ width: `${55 + ((i + j) % 3) * 15}%` }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
