'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from '@/lib/i18n/provider'

const TURNSTILE_SITE_KEY =
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || ''

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string
          callback: (token: string) => void
          'expired-callback'?: () => void
          'error-callback'?: () => void
          'timeout-callback'?: () => void
          theme?: 'light' | 'dark' | 'auto'
          language?: string
        }
      ) => string
      reset?: (widgetId?: string) => void
      remove?: (widgetId: string) => void
    }
  }
}

let turnstileScriptPromise: Promise<void> | null = null

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  if (window.turnstile) return Promise.resolve()
  if (turnstileScriptPromise) return turnstileScriptPromise

  turnstileScriptPromise = new Promise<void>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com/turnstile"]'
    )

    const waitForGlobal = () => {
      let tries = 0
      const interval = window.setInterval(() => {
        tries += 1
        if (window.turnstile || tries > 80) {
          window.clearInterval(interval)
          resolve()
        }
      }, 100)
    }

    if (existing) {
      if (window.turnstile) {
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

export type TurnstileWidgetProps = {
  /** زوّد الرقم ده +1 بعد أي خطأ إرسال لتجديد التوكن تلقائياً بدون Reload */
  resetKey?: number
  name?: string
  theme?: 'light' | 'dark' | 'auto'
  className?: string
  onTokenChange?: (token: string) => void
}

export function TurnstileWidget({
  resetKey = 0,
  name = 'cf_turnstile_response',
  theme = 'light',
  className = '',
  onTokenChange,
}: TurnstileWidgetProps) {
  const { t: dict, locale } = useTranslation()
  const c = ((dict.authPages as Record<string, any>)?.common || {}) as Record<
    string,
    string
  >

  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const onTokenChangeRef = useRef(onTokenChange)

  const [token, setToken] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    onTokenChangeRef.current = onTokenChange
  }, [onTokenChange])

  // تحميل ورسم المربع مرة واحدة مع منع إعادة الرسم عند تحديث state الأب
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return

    let cancelled = false

    const updateToken = (next: string) => {
      if (cancelled) return
      setToken(next)
      onTokenChangeRef.current?.(next)
    }

    loadTurnstileScript().then(() => {
      if (cancelled || !containerRef.current || !window.turnstile) return

      if (widgetIdRef.current && window.turnstile.remove) {
        try {
          window.turnstile.remove(widgetIdRef.current)
        } catch {}
        widgetIdRef.current = null
      }

      containerRef.current.innerHTML = ''
      const langMap: Record<string, string> = {
        ar: 'ar',
        en: 'en',
        ru: 'ru',
        ka: 'auto',
      }

      try {
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme,
          language: langMap[locale] || 'auto',
          callback: (newToken: string) => {
            updateToken(newToken)
          },
          'expired-callback': () => {
            updateToken('')
            if (widgetIdRef.current && window.turnstile?.reset) {
              try {
                window.turnstile.reset(widgetIdRef.current)
              } catch {}
            }
          },
          'timeout-callback': () => {
            updateToken('')
            if (widgetIdRef.current && window.turnstile?.reset) {
              try {
                window.turnstile.reset(widgetIdRef.current)
              } catch {}
            }
          },
          'error-callback': () => {
            updateToken('')
          },
        })
        setReady(true)
      } catch {
        setReady(true)
      }
    })

    return () => {
      cancelled = true
      if (widgetIdRef.current && window.turnstile?.remove) {
        try {
          window.turnstile.remove(widgetIdRef.current)
        } catch {}
        widgetIdRef.current = null
      }
    }
  }, [theme, locale])

  // تجديد تلقائي للتوكن بمجرد تغيّر resetKey
  useEffect(() => {
    if (!resetKey || !TURNSTILE_SITE_KEY) return
    setToken('')
    onTokenChangeRef.current?.('')
    if (widgetIdRef.current && window.turnstile?.reset) {
      try {
        window.turnstile.reset(widgetIdRef.current)
      } catch {}
    }
  }, [resetKey])

  if (!TURNSTILE_SITE_KEY) return null

  return (
    <div className={`flex flex-col items-center justify-center ${className}`}>
      <input type="hidden" name={name} value={token} />
      {!ready && (
        <div className="mb-1 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-500">
          <Loader2 className="size-3.5 animate-spin text-[#e06d10]" />
          <span>{c.turnstileVerifying || c.turnstileText}</span>
        </div>
      )}
      <div
        ref={containerRef}
        className="flex min-h-[65px] items-center justify-center"
      />
    </div>
  )
}