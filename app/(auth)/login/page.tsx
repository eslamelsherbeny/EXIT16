'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react'
import { AuthCard, AuthLayout } from '@/components/layouts/auth-layout'
import { TurnstileWidget } from '@/components/shared/turnstile-widget'
import { toEnglishDigits } from '@/components/features/seller/seller-shared'
import { loginAction, verifyAccountAction } from '@/actions/auth-actions'
import { useTranslation } from '@/lib/i18n/provider'

const HAS_TURNSTILE = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY)

function getSafeInternalNext(raw: string | null): string {
  const clean = String(raw || '').trim()
  if (
    clean &&
    clean.startsWith('/') &&
    !clean.startsWith('//') &&
    !clean.startsWith('/\\')
  ) {
    return clean
  }
  return ''
}

function LoginContent() {
  const router = useRouter()
  const { t: dict, locale, dir } = useTranslation()
  const t = dict.authPages.login as Record<string, any>
  const c = dict.authPages.common as Record<string, any>

  const searchParams = useSearchParams()
  const isVerifiedParam = searchParams.get('verified') === '1'
  const defaultEmail = searchParams.get('email') || ''
  const verifyToken = searchParams.get('token') || ''
  const nextUrl = getSafeInternalNext(searchParams.get('next'))
  const isAdminRedirect = nextUrl.startsWith('/admin')

  const [identifier, setIdentifier] = useState(defaultEmail)
  const [error, setError] = useState('')
  const [verifiedSuccess, setVerifiedSuccess] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [pending, setPending] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetKey, setTurnstileResetKey] = useState(0)

  useEffect(() => {
    if (defaultEmail) setIdentifier(defaultEmail)
  }, [defaultEmail])

  useEffect(() => {
    setError('')
  }, [locale])

  useEffect(() => {
    if (isVerifiedParam && defaultEmail && verifyToken) {
      if (typeof window !== 'undefined') {
        const cleanUrl = nextUrl
          ? `/login?next=${encodeURIComponent(nextUrl)}`
          : '/login'
        window.history.replaceState({}, '', cleanUrl)
      }

      verifyAccountAction(defaultEmail, verifyToken).then((res) => {
        if (res.success) setVerifiedSuccess(true)
      })
    }
  }, [isVerifiedParam, defaultEmail, verifyToken, nextUrl])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')

    const formData = new FormData(e.currentTarget)
    const token =
      turnstileToken ||
      String(formData.get('cf_turnstile_response') || '').trim()

    if (HAS_TURNSTILE && !token) {
      setError(c.turnstileWaitMessage || c.turnstileText || '')
      return
    }

    setPending(true)

    try {
      const normalizedId = toEnglishDigits(identifier).trim()
      formData.set('emailOrPhone', normalizedId)
      if (token) {
        formData.set('cf_turnstile_response', token)
      }
      if (nextUrl) {
        formData.set('nextUrl', nextUrl)
      }

      const result = await loginAction(formData)

      if (result.success) {
        const safeRedirect =
          getSafeInternalNext(result.redirectTo || nextUrl) || '/account'
        router.replace(safeRedirect)
        router.refresh()
        return
      } else {
        setError(result.error || t.invalidCredentialsError)
        setTurnstileResetKey((k) => k + 1)
        setPending(false)
      }
    } catch {
      setError(t.connectionError)
      setTurnstileResetKey((k) => k + 1)
      setPending(false)
    }
  }

  return (
    <AuthLayout>
      <AuthCard>
        <div dir={dir}>
          {isAdminRedirect && (
            <div className="mb-4 flex items-center justify-center gap-2 rounded-xl border border-[#f2a516]/35 bg-amber-50/80 px-3.5 py-2.5 text-xs font-extrabold text-[#0f1d40]">
              <ShieldCheck className="size-4 shrink-0 text-[#e06d10]" />
              <span>
                {t.adminLoginBanner ||
                  dict.admin?.accessDenied?.staffLoginBtn}
              </span>
            </div>
          )}

          <div className="text-center">
            <h1 className="text-2xl font-extrabold tracking-tight text-[#0f1d40] sm:text-3xl">
              {t.title}
            </h1>
            <p className="mt-2 text-xs text-muted-foreground sm:text-sm">
              {t.subtitle}
            </p>
          </div>

          {verifiedSuccess && !error && (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-[#eaf8f2] p-3 text-center text-xs font-bold text-[#007a5a]">
              {t.verifiedBanner}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-center text-xs font-bold text-red-600"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
            <input type="hidden" name="nextUrl" value={nextUrl} />

            <div>
              <label
                htmlFor="emailOrPhone"
                className="mb-2 block text-start text-xs font-bold text-[#0f1d40]"
              >
                {t.identifierLabel}
              </label>
              <input
                id="emailOrPhone"
                name="emailOrPhone"
                type="text"
                dir="ltr"
                maxLength={160}
                value={identifier}
                onChange={(e) =>
                  setIdentifier(toEnglishDigits(e.target.value))
                }
                required
                className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 px-4 text-left text-sm font-medium text-[#0f1d40] transition focus:border-[#f2a516] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#f2a516]/25"
                placeholder={t.identifierPlaceholder}
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="password"
                  className="text-xs font-bold text-[#0f1d40]"
                >
                  {t.passwordLabel}
                </label>
                <Link
                  href="/reset-password"
                  className="text-xs font-bold text-[#2563eb] transition hover:text-[#1e3a8a] hover:underline"
                >
                  {t.forgotPassLink}
                </Link>
              </div>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  dir="ltr"
                  maxLength={128}
                  required
                  className={`h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 pr-11 pl-4 text-left text-sm font-medium text-[#0f1d40] transition focus:border-[#f2a516] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#f2a516]/25 ${
                    showPassword ? 'tracking-normal' : 'tracking-widest'
                  }`}
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute top-1/2 right-3.5 -translate-y-1/2 text-slate-400 transition hover:text-[#0f1d40]"
                  aria-label={showPassword ? c.hidePassAria : c.showPassAria}
                >
                  {showPassword ? (
                    <EyeOff className="size-5" />
                  ) : (
                    <Eye className="size-5" />
                  )}
                </button>
              </div>
            </div>

            <TurnstileWidget
              resetKey={turnstileResetKey}
              onTokenChange={setTurnstileToken}
            />

            <button
              type="submit"
              disabled={pending}
              className="mt-1 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-5 text-sm font-extrabold text-white shadow-[0_8px_20px_rgba(242,140,22,0.3)] transition hover:brightness-105 active:scale-[0.98] disabled:opacity-60"
            >
              {pending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  <span>{t.submittingBtn}</span>
                </>
              ) : (
                <span>{t.submitBtn}</span>
              )}
            </button>
          </form>

          <p className="mt-7 text-center text-sm text-muted-foreground">
            {t.noAccountText}{' '}
            <Link
              href="/register"
              className="font-bold text-[#2563eb] transition hover:text-[#1e3a8a] hover:underline"
            >
              {t.registerNowLink}
            </Link>
          </p>
        </div>
      </AuthCard>
    </AuthLayout>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginContent />
    </Suspense>
  )
}