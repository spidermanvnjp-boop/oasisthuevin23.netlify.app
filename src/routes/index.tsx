import { useState } from 'react'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { Eye, EyeOff, Loader2, LogIn } from 'lucide-react'

import { Logo } from '@/components/logo'
import { getLoginMode, getSession, login, startDemo } from '@/lib/api.functions'

export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    const session = await getSession()
    if (session) throw redirect({ to: '/tra-cuu' })
  },
  loader: () => getLoginMode(),
  component: LoginPage,
})

const MESSAGES = {
  not_member: 'Bạn chưa là thành viên của Oasis Realty Vin23.',
  wrong_password: 'Sai mật khẩu. Vui lòng kiểm tra và nhập lại.',
  error: 'Không kết nối được dữ liệu. Vui lòng thử lại sau ít phút.',
} as const

function LoginPage() {
  const { demo } = Route.useLoaderData()
  const navigate = useNavigate()
  const [nickname, setNickname] = useState('')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<{
    field: 'nickname' | 'password' | 'form'
    text: string
  } | null>(null)

  async function onDemo() {
    setError(null)
    setPending(true)
    try {
      await startDemo()
      await navigate({ to: '/tra-cuu' })
    } catch {
      setError({
        field: 'form',
        text: 'Không mở được bản xem thử. Vui lòng thử lại.',
      })
    } finally {
      setPending(false)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!nickname.trim())
      return setError({ field: 'nickname', text: 'Vui lòng nhập Nickname.' })
    if (!password)
      return setError({ field: 'password', text: 'Vui lòng nhập mật khẩu.' })
    setError(null)
    setPending(true)
    try {
      const r = await login({ data: { nickname: nickname.trim(), password } })
      if (r.ok) {
        await navigate({ to: '/tra-cuu' })
        return
      }
      setError({
        field:
          r.reason === 'wrong_password'
            ? 'password'
            : r.reason === 'not_member'
              ? 'nickname'
              : 'form',
        text: MESSAGES[r.reason],
      })
    } catch {
      setError({ field: 'form', text: MESSAGES.error })
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="bg-oasis min-h-dvh flex flex-col items-center justify-center px-5 py-10 text-primary-foreground">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center">
          <Logo
            width={110}
            className="h-auto drop-shadow-[0_6px_24px_rgba(212,169,74,0.35)]"
          />
          <h1 className="mt-6 font-display text-3xl font-bold text-gold-gradient">
            Oasis Realty Vin23
          </h1>
          <p className="mt-2 text-sm text-primary-foreground/70">
            {demo
              ? 'Bản xem thử bảng hàng'
              : 'Đăng nhập để tra cứu bảng hàng dành cho thành viên'}
          </p>
        </div>

        {demo ? (
          <div className="mt-8 space-y-4 rounded-2xl border border-gold/25 bg-white/[0.06] p-6 shadow-2xl">
            <p className="text-sm text-primary-foreground/80">
              Chưa cấu hình đăng nhập thành viên. Bản xem thử chỉ dùng dữ liệu
              mẫu, không kết nối Google Sheets và không ghi nhật ký.
            </p>
            {error && (
              <p role="alert" className="text-sm text-red-100">
                {error.text}
              </p>
            )}
            <button
              type="button"
              onClick={onDemo}
              disabled={pending}
              className="flex h-12 w-full items-center justify-center rounded-xl bg-gold font-semibold text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-light disabled:opacity-70"
            >
              {pending ? 'Đang mở…' : 'Xem bảng hàng mẫu'}
            </button>
          </div>
        ) : (
          <form
            onSubmit={onSubmit}
            noValidate
            className="mt-8 rounded-2xl border border-gold/25 bg-white/[0.06] p-6 shadow-2xl backdrop-blur-md"
          >
            <div className="space-y-5">
              <div>
                <label
                  htmlFor="nickname"
                  className="mb-1.5 block text-sm font-medium text-gold-light"
                >
                  Nickname
                </label>
                <input
                  id="nickname"
                  name="nickname"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  aria-invalid={error?.field === 'nickname'}
                  className="h-12 w-full rounded-xl border border-white/15 bg-black/20 px-4 text-base text-white placeholder:text-white/35 outline-none transition-colors focus:border-gold focus:ring-2 focus:ring-gold/30 aria-[invalid=true]:border-red-400 motion-reduce:transition-none"
                  placeholder="Nhập nickname của bạn"
                />
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="mb-1.5 block text-sm font-medium text-gold-light"
                >
                  Mật khẩu
                </label>
                <div className="relative">
                  <input
                    id="password"
                    name="password"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-invalid={error?.field === 'password'}
                    className="h-12 w-full rounded-xl border border-white/15 bg-black/20 pl-4 pr-12 text-base text-white placeholder:text-white/35 outline-none transition-colors focus:border-gold focus:ring-2 focus:ring-gold/30 aria-[invalid=true]:border-red-400 motion-reduce:transition-none"
                    placeholder="Nhập mật khẩu"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-white/60 hover:text-gold-light focus-visible:outline-2 focus-visible:outline-gold"
                  >
                    {showPass ? (
                      <EyeOff className="size-5" />
                    ) : (
                      <Eye className="size-5" />
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-xl border border-red-400/40 bg-red-500/15 px-4 py-3 text-sm font-medium text-red-100"
                >
                  {error.text}
                </p>
              )}

              <button
                type="submit"
                disabled={pending}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-gold-dark via-gold to-gold-light font-semibold text-primary shadow-lg shadow-black/30 transition-[filter,opacity] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-light disabled:opacity-70 motion-reduce:transition-none"
              >
                {pending ? (
                  <>
                    <Loader2 className="size-5 animate-spin motion-reduce:animate-none" />{' '}
                    Đang kiểm tra…
                  </>
                ) : (
                  <>
                    <LogIn className="size-5" /> Đăng nhập
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        <p className="mt-8 text-center text-xs text-primary-foreground/45">
          © Oasis Realty Vin23 · Dữ liệu nội bộ dành cho thành viên
        </p>
      </div>
    </main>
  )
}
