'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import {
  AuthCard,
  AuthLayout,
  TurnstileBox,
} from '@/components/layouts/auth-layout'
import { forgotPasswordAction } from '@/actions/auth-actions'
import { useTranslation } from '@/lib/i18n/provider'

export default function ResetPasswordPage() {
  const router = useRouter()
  const { t: dict, dir } = useTranslation()
  const t = dict.authPages.resetRequest
  const c = dict.authPages.common as Record<string, any>

  const [error, setError] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetKey, setTurnstileResetKey] = useState(0)
  const [pending, startTransition] = useTransition()

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')
    const formData = new FormData(e.currentTarget)

    const token =
      turnstileToken ||
      String(formData.get('cf_turnstile_response') || '').trim()

    if (!token) {
      setError(c.turnstileWaitMessage || c.turnstileText || '')
      return
    }

    formData.set('cf_turnstile_response', token)

    const rawEmail = (formData.get('email') as string) || ''
    const cleanEmail = rawEmail.trim().toLowerCase()

    startTransition(async () => {
      try {
        const result = await forgotPasswordAction(formData)
        if (result.success) {
          try {
            sessionStorage.setItem('dd_reset_email', cleanEmail)
          } catch {}
          router.push('/reset-password/verify')
        } else {
          setError(result.error || t.genericError)
          setTurnstileResetKey((k) => k + 1)
        }
      } catch {
        setError(t.genericError)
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
            <p className="mt-3 text-xs leading-6 text-muted-foreground sm:text-sm">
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

          <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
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

            <TurnstileBox
              resetKey={turnstileResetKey}
              onTokenChange={setTurnstileToken}
            />

            <button
              type="submit"
              disabled={pending}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-5 text-sm font-extrabold text-white shadow-[0_8px_20px_rgba(242,140,22,0.3)] transition hover:brightness-105 active:scale-[0.98] disabled:opacity-60"
            >
              {pending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  <span>{t.sendingBtn}</span>
                </>
              ) : (
                <span>{t.sendOtpBtn}</span>
              )}
            </button>
          </form>

          <p className="mt-7 text-center text-sm text-muted-foreground">
            <Link
              href="/login"
              className="font-bold text-[#2563eb] transition hover:text-[#1e3a8a] hover:underline"
            >
              {c.backToLogin}
            </Link>
          </p>
        </div>
      </AuthCard>
    </AuthLayout>
  )
}