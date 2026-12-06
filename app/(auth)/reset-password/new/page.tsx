'use client'

import { Suspense, useEffect, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { AuthCard, AuthLayout } from '@/components/layouts/auth-layout'
import { resetPasswordAction } from '@/actions/auth-actions'
import { useTranslation } from '@/lib/i18n/provider'

function NewPasswordContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const queryEmail = (searchParams.get('email') || '').trim().toLowerCase()
  const queryOtp = (searchParams.get('otp') || '').trim()

  const { t: dict, dir } = useTranslation()
  const t = dict.authPages.newPassword
  const regT = dict.authPages.register
  const c = dict.authPages.common

  const [email, setEmail] = useState(queryEmail)
  const [otp, setOtp] = useState(queryOtp)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    try {
      if (queryEmail && queryOtp) {
        setEmail(queryEmail)
        setOtp(queryOtp)
        sessionStorage.setItem(
          'dd_reset_payload',
          JSON.stringify({ email: queryEmail, otp: queryOtp })
        )
        window.history.replaceState({}, '', '/reset-password/new')
        return
      }

      const raw = sessionStorage.getItem('dd_reset_payload')
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed?.email) setEmail(String(parsed.email).trim().toLowerCase())
        if (parsed?.otp) setOtp(String(parsed.otp).trim())
      }
    } catch {}
  }, [queryEmail, queryOtp])

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')

    if (!email || !otp) {
      setError(t.genericError)
      return
    }

    const formData = new FormData(e.currentTarget)
    const password = formData.get('password') as string
    const confirmPassword = formData.get('confirmPassword') as string

    if (password !== confirmPassword) {
      setError(regT.passwordsMismatchError)
      return
    }

    startTransition(async () => {
      const result = await resetPasswordAction(email, otp, password)
      if (result.success) {
        try {
          sessionStorage.removeItem('dd_reset_payload')
          sessionStorage.removeItem('dd_reset_email')
        } catch {}
        setSuccess(true)
        setTimeout(() => router.replace('/login'), 2000)
      } else {
        setError(result.error || t.genericError)
      }
    })
  }

  return (
    <AuthLayout>
      <AuthCard>
        <div dir={dir}>
          <div className="text-center">
            <h1 className="text-2xl font-extrabold tracking-tight text-[var(--brand-navy,#0a1122)] sm:text-3xl">
              {t.title}
            </h1>
            <p className="mt-3 text-xs leading-6 text-muted-foreground sm:text-sm">
              {t.subtitle}
            </p>
          </div>

          {success ? (
            <div className="mt-8 rounded-xl bg-emerald-50 p-4 text-center text-sm font-bold text-emerald-700">
              {t.successBanner}
            </div>
          ) : (
            <>
              {error && (
                <div className="mt-4 rounded-xl bg-red-50 p-3 text-center text-xs font-bold text-red-600">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
                <div>
                  <label
                    htmlFor="password"
                    className="mb-2 block text-start text-xs font-bold text-foreground"
                  >
                    {t.newPasswordLabel}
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
                      className={`h-12 w-full rounded-xl border border-input bg-background pr-11 pl-4 text-left text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary,#007a5a)] ${
                        showPassword ? 'tracking-normal' : 'tracking-widest'
                      }`}
                      placeholder={regT.passwordPlaceholder}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute top-1/2 right-3.5 -translate-y-1/2 text-muted-foreground transition hover:text-foreground"
                      aria-label={
                        showPassword ? c.hidePassAria : c.showPassAria
                      }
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
                    className="mb-2 block text-start text-xs font-bold text-foreground"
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
                      className={`h-12 w-full rounded-xl border border-input bg-background pr-11 pl-4 text-left text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary,#007a5a)] ${
                        showConfirmPassword
                          ? 'tracking-normal'
                          : 'tracking-widest'
                      }`}
                      placeholder={regT.confirmPasswordPlaceholder}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      className="absolute top-1/2 right-3.5 -translate-y-1/2 text-muted-foreground transition hover:text-foreground"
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

                <button
                  type="submit"
                  disabled={pending}
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary,#007a5a)] px-5 text-sm font-bold text-white transition active:scale-[0.98] hover:bg-[var(--brand-primary-hover,#006248)] disabled:opacity-60"
                >
                  {pending ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      <span>{t.savingBtn}</span>
                    </>
                  ) : (
                    <span>{t.saveBtn}</span>
                  )}
                </button>
              </form>
            </>
          )}

          <p className="mt-7 text-center text-sm text-muted-foreground">
            <Link
              href="/login"
              className="font-bold text-[var(--brand-primary,#007a5a)] hover:underline"
            >
              {c.backToLogin}
            </Link>
          </p>
        </div>
      </AuthCard>
    </AuthLayout>
  )
}

export default function NewPasswordPage() {
  return (
    <Suspense fallback={null}>
      <NewPasswordContent />
    </Suspense>
  )
}