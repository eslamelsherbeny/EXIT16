'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Check } from 'lucide-react'
import { Navbar } from '@/components/layouts/site-shell'
import { useTranslation } from '@/lib/i18n/provider'

let turnstileScriptPromise: Promise<void> | null = null

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  if ((window as any).turnstile) return Promise.resolve()
  if (turnstileScriptPromise) return turnstileScriptPromise

  turnstileScriptPromise = new Promise<void>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com/turnstile"]'
    )

    const waitForGlobal = () => {
      let tries = 0
      const interval = window.setInterval(() => {
        tries += 1
        if ((window as any).turnstile || tries > 80) {
          window.clearInterval(interval)
          resolve()
        }
      }, 100)
    }

    if (existing) {
      if ((window as any).turnstile) {
        resolve()
      } else {
        existing.addEventListener('load', () => waitForGlobal(), { once: true })
        waitForGlobal()
      }
      return
    }

    const script = document.createElement('script')
    script.src =
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.defer = true
    script.onload = () => waitForGlobal()
    script.onerror = () => resolve()
    document.head.appendChild(script)
  })

  return turnstileScriptPromise
}

export function AuthLayout({ children }: { children: React.ReactNode }) {
  const { dir } = useTranslation()
  return (
    <div className="flex min-h-screen flex-col bg-[#f6f8fc]" dir={dir}>
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-3 py-6 sm:px-6 sm:py-12">
        <div className="w-full max-w-[440px]">{children}</div>
      </main>
    </div>
  )
}

export function AuthCard({
  children,
  className = '',
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <section
      className={`w-full rounded-[24px] border border-slate-200/85 bg-white px-4 py-5 shadow-[0_14px_45px_rgba(15,29,64,0.07)] sm:p-8 ${className}`}
    >
      {children}
    </section>
  )
}

function CloudflareOfficialLogo() {
  return (
    <svg
      viewBox="0 0 64 28"
      className="h-[14px] w-auto shrink-0 sm:h-[15px]"
      aria-hidden="true"
      fill="none"
    >
      <path
        d="M44.8 19.6h3.9c2.9 0 5.2-2.2 5.2-5 0-2.6-2-4.8-4.6-5-.6-3.8-4-6.6-8-6.6-3.7 0-6.9 2.4-7.8 5.8-.7-.3-1.5-.4-2.3-.4-3.3 0-6 2.5-6.2 5.7-2.4.4-4.2 2.4-4.2 4.8 0 2.7 2.3 4.7 5.1 4.7h18.9v-4z"
        fill="#F48120"
      />
      <path
        d="M50.2 11.2c-.3 0-.6 0-.9.1-.5-2.6-2.8-4.5-5.6-4.5-2.6 0-4.8 1.7-5.5 4.1v12.7h12c2.5 0 4.5-1.9 4.5-4.3 0-2.4-2-4.4-4.5-8.1z"
        fill="#FAAD3F"
      />
    </svg>
  )
}

export function TurnstileBox({
  onTokenChange,
  resetKey = 0,
}: {
  onTokenChange?: (token: string) => void
  resetKey?: number
}) {
  const { t: dict, locale, dir } = useTranslation()
  const c = (dict.authPages?.common as Record<string, any>) || {}
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || ''

  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const onTokenChangeRef = useRef(onTokenChange)

  const [token, setToken] = useState<string>('')
  const [status, setStatus] = useState<'verifying' | 'verified'>('verifying')

  const verifyingText = c.turnstileVerifying || ''
  const verifiedText = c.turnstileVerified || ''
  const privacyText = c.turnstilePrivacy || ''
  const termsText = c.turnstileTerms || ''

  useEffect(() => {
    onTokenChangeRef.current = onTokenChange
  }, [onTokenChange])

  useEffect(() => {
    if (!siteKey) {
      setToken('')
      setStatus('verifying')
      onTokenChangeRef.current?.('')
      const timer = setTimeout(() => {
        setToken('dev-bypass-token')
        setStatus('verified')
        onTokenChangeRef.current?.('dev-bypass-token')
      }, 400)
      return () => clearTimeout(timer)
    }

    let cancelled = false
    setToken('')
    setStatus('verifying')
    onTokenChangeRef.current?.('')

    const updateToken = (tk: string, nextStatus: 'verifying' | 'verified') => {
      if (cancelled) return
      setToken(tk)
      setStatus(nextStatus)
      onTokenChangeRef.current?.(tk)
    }

    loadTurnstileScript().then(() => {
      if (
        cancelled ||
        !containerRef.current ||
        !(window as any).turnstile
      ) {
        return
      }

      if (widgetIdRef.current && (window as any).turnstile.remove) {
        try {
          ;(window as any).turnstile.remove(widgetIdRef.current)
        } catch {}
        widgetIdRef.current = null
      }

      containerRef.current.innerHTML = ''
      try {
        widgetIdRef.current = (window as any).turnstile.render(
          containerRef.current,
          {
            sitekey: siteKey,
            theme: 'light',
            size: 'flexible',
            language:
              locale === 'ar'
                ? 'ar'
                : locale === 'ru'
                  ? 'ru'
                  : locale === 'en'
                    ? 'en'
                    : 'auto',
            callback: (tk: string) => {
              updateToken(tk, 'verified')
            },
            'expired-callback': () => {
              updateToken('', 'verifying')
              if (widgetIdRef.current && (window as any).turnstile?.reset) {
                try {
                  ;(window as any).turnstile.reset(widgetIdRef.current)
                } catch {}
              }
            },
            'timeout-callback': () => {
              updateToken('', 'verifying')
              if (widgetIdRef.current && (window as any).turnstile?.reset) {
                try {
                  ;(window as any).turnstile.reset(widgetIdRef.current)
                } catch {}
              }
            },
            'error-callback': () => {
              updateToken('', 'verifying')
            },
          }
        )
      } catch {}
    })

    return () => {
      cancelled = true
      if (
        widgetIdRef.current &&
        typeof window !== 'undefined' &&
        (window as any).turnstile?.remove
      ) {
        try {
          ;(window as any).turnstile.remove(widgetIdRef.current)
        } catch {}
        widgetIdRef.current = null
      }
    }
  }, [siteKey, locale])

  // تجديد تلقائي للتوكن عند زيادة resetKey بدون إعادة تحميل الصفحة
  useEffect(() => {
    if (!resetKey) return

    setToken('')
    setStatus('verifying')
    onTokenChangeRef.current?.('')

    if (!siteKey) {
      const timer = setTimeout(() => {
        setToken('dev-bypass-token')
        setStatus('verified')
        onTokenChangeRef.current?.('dev-bypass-token')
      }, 300)
      return () => clearTimeout(timer)
    }

    if (widgetIdRef.current && (window as any).turnstile?.reset) {
      try {
        ;(window as any).turnstile.reset(widgetIdRef.current)
      } catch {}
    }
  }, [resetKey, siteKey])

  if (siteKey) {
    return (
      <div className="my-1.5 flex w-full flex-col items-center justify-center overflow-hidden">
        <div
          dir="ltr"
          className="flex min-h-[65px] w-full max-w-full items-center justify-center overflow-hidden rounded-[10px]"
        >
          <div
            ref={containerRef}
            className="flex w-full max-w-[300px] origin-center items-center justify-center transition-transform max-[350px]:scale-[0.85] max-[385px]:scale-[0.92] sm:max-w-full sm:scale-100 [&_iframe]:!max-w-full"
          />
        </div>
        <input
          type="hidden"
          name="cf_turnstile_response"
          value={token}
          data-turnstile-status={status}
        />
      </div>
    )
  }

  return (
    <div className="my-1.5 w-full">
      <div
        dir={dir}
        className="flex h-[62px] w-full items-center justify-between gap-2 rounded-[10px] border border-[#e0e0e0] bg-[#fafafa] px-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)] select-none sm:h-[65px] sm:gap-3 sm:px-4"
        aria-label="Cloudflare Turnstile"
      >
        <input
          type="hidden"
          name="cf_turnstile_response"
          value={token}
          data-turnstile-status={status}
        />

        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          {status === 'verifying' ? (
            <span className="relative flex size-5 shrink-0 items-center justify-center sm:size-6">
              <span className="size-5 animate-spin rounded-full border-[2.5px] border-slate-200 border-t-[#e06d10] sm:size-6" />
            </span>
          ) : (
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#007a5a] text-white shadow-2xs animate-in zoom-in-75 duration-200 sm:size-6">
              <Check className="size-3.5 stroke-[3.2] sm:size-4" />
            </span>
          )}

          <span className="truncate text-xs font-bold text-[#222222] sm:text-[13.5px]">
            {status === 'verifying' ? verifyingText : verifiedText}
          </span>
        </div>

        <div
          dir="ltr"
          className="flex shrink-0 flex-col items-end justify-center text-right font-sans"
        >
          <div className="flex items-center gap-1">
            <CloudflareOfficialLogo />
            <span className="text-[9.5px] font-black tracking-tight text-[#222222] sm:text-[10px]">
              CLOUDFLARE
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[8px] font-medium text-[#767676] sm:text-[8.5px]">
            <Link href="/privacy" className="hover:underline">
              {privacyText}
            </Link>
            <span>•</span>
            <Link href="/terms" className="hover:underline">
              {termsText}
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}