'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { AuthCard, AuthLayout } from '@/components/layouts/auth-layout'
import { TurnstileWidget } from '@/components/shared/turnstile-widget'
import { CountrySelector } from '@/components/shared/country-selector'
import { registerAction } from '@/actions/auth-actions'
import {
  getPhoneInputMaxLength,
  getPhonePlaceholder,
  sanitizePhoneInputForCountry,
  validatePhoneForCountry,
} from '@/lib/utils/phone-validation'
import { useTranslation } from '@/lib/i18n/provider'

const HAS_TURNSTILE = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY)

export default function RegisterPage() {
  const router = useRouter()
  const { t: dict, locale, dir } = useTranslation()
  const t = dict.authPages.register
  const c = dict.authPages.common as Record<string, any>

  const [error, setError] = useState('')
  const [phoneError, setPhoneError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [pending, startTransition] = useTransition()

  const [phoneCode, setPhoneCode] = useState('995')
  const [countryIso, setCountryIso] = useState('GE')
  const [phoneNumber, setPhoneNumber] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetKey, setTurnstileResetKey] = useState(0)

  useEffect(() => {
    setError('')
    setPhoneError('')
  }, [locale])

  const dynamicPlaceholder = getPhonePlaceholder(countryIso, phoneCode)
  const dynamicMaxLength = getPhoneInputMaxLength(
    phoneNumber,
    countryIso,
    phoneCode
  )

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')
    setPhoneError('')

    const formData = new FormData(e.currentTarget)

    const phoneCheck = validatePhoneForCountry({
      rawPhone: phoneNumber,
      dialCode: phoneCode,
      countryIso,
      locale,
    })

    if (!phoneCheck.valid) {
      setPhoneError(phoneCheck.error || t.genericError)
      setError(phoneCheck.error || t.genericError)
      return
    }

    const password = String(formData.get('password') || '')
    const confirmPassword = String(formData.get('confirmPassword') || '')

    if (password !== confirmPassword) {
      setError(t.passwordsMismatchError)
      return
    }

    const token =
      turnstileToken ||
      String(formData.get('cf_turnstile_response') || '').trim()

    if (HAS_TURNSTILE && !token) {
      setError(c.turnstileWaitMessage || c.turnstileText || '')
      return
    }

    formData.set('phone', phoneCheck.e164)
    formData.set('country', countryIso || 'GE')
    if (token) {
      formData.set('cf_turnstile_response', token)
    }

    startTransition(async () => {
      const result = await registerAction(formData)
      if (result.success) {
        router.replace(result.redirectTo || '/account')
        router.refresh()
      } else {
        setError(result.error || t.genericError)
        setTurnstileResetKey((k) => k + 1)
      }
    })
  }

  return (
    <AuthLayout>
      <AuthCard>
        <div dir={dir}>
          <div className="text-center">
            <h1 className="text-2xl font-extrabold tracking-tight text-[#0f1d40] sm:text-3xl">
              {t.title}
            </h1>
            <p className="mt-2 text-xs text-muted-foreground sm:text-sm">
              {t.subtitle}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-center text-xs font-bold text-red-600"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
            <div>
              <label
                htmlFor="name"
                className="mb-2 block text-start text-xs font-bold text-[#0f1d40]"
              >
                {t.nameLabel}
              </label>
              <input
                id="name"
                name="name"
                type="text"
                maxLength={120}
                required
                className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 px-4 text-start text-sm font-medium text-[#0f1d40] transition focus:border-[#f2a516] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#f2a516]/25"
                placeholder={t.namePlaceholder}
              />
            </div>

            <div>
              <label
                htmlFor="phone"
                className="mb-2 block text-start text-xs font-bold text-[#0f1d40]"
              >
                {t.phoneLabel}
              </label>
              <div dir="ltr" className="flex items-center gap-2">
                <CountrySelector
                  value={phoneCode}
                  onChange={(code, iso) => {
                    const nextIso = iso || ''
                    setPhoneCode(code)
                    setCountryIso(nextIso)
                    setPhoneError('')
                    setPhoneNumber((prev) =>
                      sanitizePhoneInputForCountry(prev, nextIso, code)
                    )
                  }}
                />
                <input
                  id="phone"
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  maxLength={dynamicMaxLength}
                  value={phoneNumber}
                  onChange={(e) => {
                    setPhoneError('')
                    setPhoneNumber(
                      sanitizePhoneInputForCountry(
                        e.target.value,
                        countryIso,
                        phoneCode
                      )
                    )
                  }}
                  required
                  className={`h-12 min-w-0 flex-1 rounded-xl border px-3.5 text-left text-sm font-medium text-[#0f1d40] transition focus:bg-white focus:outline-none focus:ring-2 ${
                    phoneError
                      ? 'border-red-500 bg-red-50/20 focus:ring-red-500/25'
                      : 'border-slate-200 bg-slate-50/40 focus:border-[#f2a516] focus:ring-[#f2a516]/25'
                  }`}
                  placeholder={dynamicPlaceholder}
                />
              </div>
              {phoneError && (
                <p className="mt-1.5 text-start text-[11px] font-bold text-red-600">
                  {phoneError}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="email"
                className="mb-2 block text-start text-xs font-bold text-[#0f1d40]"
              >
                {t.emailLabel}
              </label>
              <input
                id="email"
                name="email"
                type="email"
                dir="ltr"
                maxLength={160}
                required
                className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 px-4 text-left text-sm font-medium text-[#0f1d40] transition focus:border-[#f2a516] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#f2a516]/25"
                placeholder="name@example.com"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-2 block text-start text-xs font-bold text-[#0f1d40]"
              >
                {t.passwordLabel}
              </label>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  dir="ltr"
                  required
                  minLength={8}
                  maxLength={128}
                  className={`h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 pr-11 pl-4 text-left text-sm font-medium text-[#0f1d40] transition focus:border-[#f2a516] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#f2a516]/25 ${
                    showPassword ? 'tracking-normal' : 'tracking-widest'
                  }`}
                  placeholder={t.passwordPlaceholder}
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

            <div>
              <label
                htmlFor="confirmPassword"
                className="mb-2 block text-start text-xs font-bold text-[#0f1d40]"
              >
                {t.confirmPasswordLabel}
              </label>
              <div className="relative">
                <input
                  id="confirmPassword"
                  name="confirmPassword"
                  type={showConfirmPassword ? 'text' : 'password'}
                  dir="ltr"
                  required
                  minLength={8}
                  maxLength={128}
                  className={`h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 pr-11 pl-4 text-left text-sm font-medium text-[#0f1d40] transition focus:border-[#f2a516] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#f2a516]/25 ${
                    showConfirmPassword ? 'tracking-normal' : 'tracking-widest'
                  }`}
                  placeholder={t.confirmPasswordPlaceholder}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  className="absolute top-1/2 right-3.5 -translate-y-1/2 text-slate-400 transition hover:text-[#0f1d40]"
                  aria-label={
                    showConfirmPassword ? c.hidePassAria : c.showPassAria
                  }
                >
                  {showConfirmPassword ? (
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

          <p className="mt-4 text-center text-[11px] leading-5 text-muted-foreground">
            {t.termsNote}
          </p>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {t.haveAccountText}{' '}
            <Link
              href="/login"
              className="font-bold text-[#2563eb] transition hover:text-[#1e3a8a] hover:underline"
            >
              {t.loginHereLink}
            </Link>
          </p>
        </div>
      </AuthCard>
    </AuthLayout>
  )
}