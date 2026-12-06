'use client'

import { Suspense, useEffect, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { AuthCard, AuthLayout } from '@/components/layouts/auth-layout'
import {
  forgotPasswordAction,
  verifyOtpAction,
} from '@/actions/auth-actions'
import { useTranslation } from '@/lib/i18n/provider'

function VerifyOtpContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const queryEmail = (searchParams.get('email') || '').trim().toLowerCase()

  const { t: dict, dir } = useTranslation()
  const t = dict.authPages.verifyOtp

  const [email, setEmail] = useState(queryEmail)
  const [error, setError] = useState('')
  const [resentMessage, setResentMessage] = useState('')
  const [pending, startTransition] = useTransition()
  const [resending, startResendTransition] = useTransition()

  useEffect(() => {
    try {
      if (queryEmail) {
        sessionStorage.setItem('dd_reset_email', queryEmail)
        setEmail(queryEmail)
        window.history.replaceState({}, '', '/reset-password/verify')
      } else {
        const storedEmail = (
          sessionStorage.getItem('dd_reset_email') || ''
        )
          .trim()
          .toLowerCase()
        if (storedEmail) setEmail(storedEmail)
      }
    } catch {}
  }, [queryEmail])

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')
    setResentMessage('')
    const formData = new FormData(e.currentTarget)
    const rawOtp = ((formData.get('otp') as string) || '').trim()
    const otp = rawOtp
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
      .replace(/\D/g, '')

    if (!email) {
      setError(t.invalidOtpError)
      return
    }

    startTransition(async () => {
      const result = await verifyOtpAction(email, otp)
      if (result.success) {
        try {
          sessionStorage.setItem(
            'dd_reset_payload',
            JSON.stringify({ email, otp })
          )
        } catch {}
        router.push('/reset-password/new')
      } else {
        setError(result.error || t.invalidOtpError)
      }
    })
  }

  const handleResend = () => {
    if (!email) return
    setError('')
    setResentMessage('')
    const fd = new FormData()
    fd.set('email', email)
    fd.set('is_resend', '1')

    startResendTransition(async () => {
      const result = await forgotPasswordAction(fd)
      if (result.success) {
        setResentMessage(t.resentSuccess)
      } else {
        setError(result.error || t.resendError)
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
              {t.subtitlePrefix}{' '}
              <span className="font-bold text-foreground">
                {email || t.emailFallback}
              </span>
            </p>
          </div>

          {resentMessage && (
            <div className="mt-4 rounded-xl bg-emerald-50 p-3 text-center text-xs font-bold text-emerald-700">
              {resentMessage}
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-xl bg-red-50 p-3 text-center text-xs font-bold text-red-600">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
            <div>
              <label
                htmlFor="otp"
                className="mb-2 block text-start text-xs font-bold text-foreground"
              >
                {t.otpLabel}
              </label>
              <input
                id="otp"
                name="otp"
                type="text"
                inputMode="numeric"
                dir="ltr"
                maxLength={6}
                required
                className="h-12 w-full rounded-xl border border-input bg-background px-4 text-center text-lg font-bold tracking-widest focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary,#007a5a)]"
                placeholder="123456"
              />
            </div>

            <button
              type="submit"
              disabled={pending}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary,#007a5a)] px-5 text-sm font-bold text-white transition active:scale-[0.98] hover:bg-[var(--brand-primary-hover,#006248)] disabled:opacity-60"
            >
              {pending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  <span>{t.verifyingBtn}</span>
                </>
              ) : (
                <span>{t.verifyBtn}</span>
              )}
            </button>
          </form>

          <div className="mt-7 flex flex-col items-center gap-2 text-center text-sm text-muted-foreground">
            <button
              type="button"
              onClick={handleResend}
              disabled={resending}
              className="font-bold text-[var(--brand-primary,#007a5a)] hover:underline disabled:opacity-50"
            >
              {resending ? t.resendingBtn : t.resendBtn}
            </button>
            <Link
              href="/reset-password"
              className="text-xs text-muted-foreground hover:underline"
            >
              {t.changeEmailLink}
            </Link>
          </div>
        </div>
      </AuthCard>
    </AuthLayout>
  )
}

export default function VerifyOtpPage() {
  return (
    <Suspense fallback={null}>
      <VerifyOtpContent />
    </Suspense>
  )
}