'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Calculator,
  CheckCircle2,
  FileSearch,
  Info,
  Loader2,
  MessageCircle,
  Printer,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react'
import {
  getContactPrefillProfileAction,
  submitContractReviewAction,
} from '@/actions/contact-actions'
import { useTranslation, getCurrencySymbol, type LocaleCode } from '@/lib/i18n'

const QUICK_MONTHS = [6, 12, 18, 24, 36]

const DIAL_OPTIONS = [
  { code: 'GE', dial: '995' },
  { code: 'EG', dial: '20' },
  { code: 'AE', dial: '971' },
  { code: 'SA', dial: '966' },
  { code: 'KW', dial: '965' },
  { code: 'QA', dial: '974' },
  { code: 'RU', dial: '7' },
  { code: 'UA', dial: '380' },
  { code: 'TR', dial: '90' },
  { code: 'GB', dial: '44' },
  { code: 'US', dial: '1' },
  { code: 'DE', dial: '49' },
] as const

const TURNSTILE_SITE_KEY =
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || ''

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
          theme?: 'light' | 'dark' | 'auto'
        }
      ) => string
      remove?: (widgetId: string) => void
    }
  }
}

function formatNumberInput(val: string) {
  const digits = val.replace(/\D/g, '')
  if (!digits) return ''
  return Number(digits).toLocaleString('en-US')
}

function parseNumberInput(val: string) {
  return Number(val.replace(/,/g, '')) || 0
}

function formatMoney(amount: number, cur: string) {
  const formatted = Math.max(0, Math.round(amount)).toLocaleString('en-US')
  return cur === '$' ? `$${formatted}` : `${formatted} ${cur}`
}

function formatMoneyRange(minVal: number, maxVal: number, cur: string) {
  const a = Math.max(0, Math.round(minVal))
  const b = Math.max(0, Math.round(maxVal))
  if (a === b) return formatMoney(a, cur)
  return `${formatMoney(Math.min(a, b), cur)} – ${formatMoney(Math.max(a, b), cur)}`
}

function splitPrefillPhone(rawPhone: string): {
  countryCode: string
  localPhone: string
} {
  const digits = String(rawPhone || '').replace(/\D/g, '')
  if (!digits) return { countryCode: '995', localPhone: '' }

  const sortedDials = [...DIAL_OPTIONS].sort(
    (a, b) => b.dial.length - a.dial.length
  )
  for (const opt of sortedDials) {
    if (digits.startsWith(opt.dial) && digits.length > opt.dial.length + 4) {
      return {
        countryCode: opt.dial,
        localPhone: digits.slice(opt.dial.length),
      }
    }
  }
  return { countryCode: '995', localPhone: digits }
}

function escapeHtml(val: unknown): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export default function CalculatorPage() {
  const { t: dict, locale, dir, siteSettings } = useTranslation()
  const activeLocale = (locale as LocaleCode) || 'ar'
  const isRtl = dir === 'rtl'
  const cur = getCurrencySymbol('GE', activeLocale)

  const t = ((dict as Record<string, any>).calculatorPage || {}) as Record<
    string,
    string
  >
  const contactT = ((dict.publicPages as Record<string, any>)?.contact ||
    {}) as Record<string, string>
  const authCommonT = ((dict.authPages as Record<string, any>)?.common ||
    {}) as Record<string, string>
  const locationModalT = ((dict as Record<string, any>).locationModal ||
    {}) as Record<string, string>
  const countryNames = (
    ((dict.common as Record<string, any>)?.countrySelector?.countries || {}) as Record<
      string,
      string
    >
  )

  const rawMinPenaltyPct = Number(
    (siteSettings as Record<string, any>)?.developerPenaltyMin
  )
  const rawMaxPenaltyPct = Number(
    (siteSettings as Record<string, any>)?.developerPenaltyMax
  )
  const rawCommissionPct = Number(siteSettings?.buyerCommission)

  const minPenaltyPct =
    Number.isFinite(rawMinPenaltyPct) && rawMinPenaltyPct > 0
      ? rawMinPenaltyPct
      : 10
  const maxPenaltyPct =
    Number.isFinite(rawMaxPenaltyPct) && rawMaxPenaltyPct >= minPenaltyPct
      ? rawMaxPenaltyPct
      : Math.max(minPenaltyPct, 15)
  const commissionPct =
    Number.isFinite(rawCommissionPct) && rawCommissionPct >= 0
      ? rawCommissionPct
      : 3

  const siteWhatsappRaw = String(
    siteSettings?.whatsappNumber || dict.footer?.phone || ''
  ).trim()
  const siteWaDigits = siteWhatsappRaw.replace(/\D/g, '')

  const [mode, setMode] = useState<'seller' | 'buyer'>('seller')

  // Seller inputs (تفتح فاضية بالكامل)
  const [contractPriceStr, setContractPriceStr] = useState('')
  const [paidAmountStr, setPaidAmountStr] = useState('')
  const [monthsPaidStr, setMonthsPaidStr] = useState('')
  const [sellerCalculated, setSellerCalculated] = useState(false)

  // Buyer inputs (تفتح فاضية بالكامل)
  const [developerTodayStr, setDeveloperTodayStr] = useState('')
  const [oldContractStr, setOldContractStr] = useState('')
  const [buyerCalculated, setBuyerCalculated] = useState(false)

  // Free Contract Review Modal state
  const [reviewOpen, setReviewOpen] = useState(false)
  const [revName, setRevName] = useState('')
  const [revCountryCode, setRevCountryCode] = useState('995')
  const [revPhone, setRevPhone] = useState('')
  const [revEmail, setRevEmail] = useState('')
  const [revDeveloper, setRevDeveloper] = useState('')
  const [revProject, setRevProject] = useState('')
  const [revNotes, setRevNotes] = useState('')
  const [revSubmitting, setRevSubmitting] = useState(false)
  const [revError, setRevError] = useState('')
  const [revSuccessRef, setRevSuccessRef] = useState<string | null>(null)
  const [turnstileToken, setTurnstileToken] = useState('')

  const turnstileBoxRef = useRef<HTMLDivElement>(null)
  const turnstileWidgetIdRef = useRef<string | null>(null)

  // Prefill logged-in user details ONLY for the contact review modal
  useEffect(() => {
    let active = true
    getContactPrefillProfileAction()
      .then((profile) => {
        if (!active || !profile.isLoggedIn) return
        if (profile.name) setRevName((prev) => prev || profile.name)
        if (profile.email) setRevEmail((prev) => prev || profile.email)
        if (profile.phone) {
          const parsed = splitPrefillPhone(profile.phone)
          setRevCountryCode(parsed.countryCode)
          setRevPhone((prev) => prev || parsed.localPhone)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  // Mount Cloudflare Turnstile inside review modal when opened
  useEffect(() => {
    if (!reviewOpen || !TURNSTILE_SITE_KEY || revSuccessRef) return

    let cancelled = false
    setTurnstileToken('')

    const renderWidget = () => {
      if (cancelled || !turnstileBoxRef.current || !window.turnstile) return
      if (turnstileWidgetIdRef.current && window.turnstile.remove) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current)
        } catch {}
        turnstileWidgetIdRef.current = null
      }
      turnstileWidgetIdRef.current = window.turnstile.render(
        turnstileBoxRef.current,
        {
          sitekey: TURNSTILE_SITE_KEY,
          theme: 'light',
          callback: (token: string) => setTurnstileToken(token),
          'expired-callback': () => setTurnstileToken(''),
          'error-callback': () => setTurnstileToken(''),
        }
      )
    }

    if (window.turnstile) {
      renderWidget()
    } else {
      const existing = document.querySelector(
        'script[src*="challenges.cloudflare.com/turnstile"]'
      )
      if (!existing) {
        const script = document.createElement('script')
        script.src =
          'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
        script.async = true
        script.defer = true
        script.onload = renderWidget
        document.head.appendChild(script)
      } else {
        existing.addEventListener('load', renderWidget)
      }
    }

    return () => {
      cancelled = true
      if (turnstileWidgetIdRef.current && window.turnstile?.remove) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current)
        } catch {}
        turnstileWidgetIdRef.current = null
      }
    }
  }, [reviewOpen, revSuccessRef])

  function getAmountHint(num: number) {
    if (!num || num < 10000) return null
    if (num >= 1_000_000) {
      const m = +(num / 1_000_000).toFixed(2)
      return `${m} ${t.millionWord} ${cur}`
    }
    const k = Math.round(num / 1000)
    return `${k} ${t.thousandWord} ${cur}`
  }

  // Seller calculations (accurate, month-based, capped at paidAmount)
  const contractPrice = parseNumberInput(contractPriceStr)
  const paidAmount = parseNumberInput(paidAmountStr)
  const parsedMonths = Math.round(Number(monthsPaidStr) || 0)
  const monthsPaid = Math.min(120, Math.max(1, parsedMonths || 12))

  const isPaidExceedingContract =
    contractPrice > 0 && paidAmount > contractPrice
  const canCalcSeller =
    contractPrice > 0 &&
    paidAmount > 0 &&
    parsedMonths > 0 &&
    !isPaidExceedingContract
  const showSellerResults = sellerCalculated && canCalcSeller

  const rawMinPenalty = Math.round(contractPrice * (minPenaltyPct / 100))
  const rawMaxPenalty = Math.round(contractPrice * (maxPenaltyPct / 100))

  const effectiveMinLoss = Math.min(paidAmount, rawMinPenalty)
  const effectiveMaxLoss = Math.min(paidAmount, rawMaxPenalty)

  const minRefund = Math.max(0, paidAmount - rawMaxPenalty)
  const maxRefund = Math.max(0, paidAmount - rawMinPenalty)

  const isDangerZone = showSellerResults && rawMaxPenalty >= paidAmount
  const lossPctOfPaid =
    paidAmount > 0
      ? Math.min(100, Math.round((effectiveMaxLoss / paidAmount) * 100))
      : 0

  // Buyer calculations (transparent 3% commission breakdown)
  const developerToday = parseNumberInput(developerTodayStr)
  const oldContract = parseNumberInput(oldContractStr)
  const canCalcBuyer = developerToday > 0 && oldContract > 0
  const showBuyerResults = buyerCalculated && canCalcBuyer

  const rawMarketDiff = developerToday - oldContract
  const buyerCommission = Math.round(oldContract * (commissionPct / 100))
  const netBuyerGain = rawMarketDiff - buyerCommission
  const hasPositiveBuyerGain = showBuyerResults && netBuyerGain > 0
  const buyerSavingPct =
    developerToday > 0 && netBuyerGain > 0
      ? Math.round((netBuyerGain / developerToday) * 100)
      : 0

  // WhatsApp prefilled links
  const sellerWaMsg = String(t.whatsappSellerPrefill || '')
    .replace('{contract}', formatMoney(contractPrice, cur))
    .replace('{paid}', formatMoney(paidAmount, cur))
    .replace('{months}', String(monthsPaid))

  const buyerWaMsg = String(t.whatsappBuyerPrefill || '')
    .replace('{contract}', formatMoney(oldContract, cur))
    .replace('{market}', formatMoney(developerToday, cur))

  const sellerWaHref = siteWaDigits
    ? `https://wa.me/${siteWaDigits}?text=${encodeURIComponent(sellerWaMsg)}`
    : '/contact'
  const buyerWaHref = siteWaDigits
    ? `https://wa.me/${siteWaDigits}?text=${encodeURIComponent(buyerWaMsg)}`
    : '/contact'

  const handleClear = () => {
    if (mode === 'seller') {
      setContractPriceStr('')
      setPaidAmountStr('')
      setMonthsPaidStr('')
      setSellerCalculated(false)
    } else {
      setDeveloperTodayStr('')
      setOldContractStr('')
      setBuyerCalculated(false)
    }
  }

  const hasAnyInput =
    mode === 'seller'
      ? Boolean(contractPriceStr || paidAmountStr || monthsPaidStr)
      : Boolean(developerTodayStr || oldContractStr)

  const handlePrintPdfSummary = () => {
    if (typeof window === 'undefined') return
    const win = window.open('', '_blank', 'width=820,height=900')
    if (!win) return

    const dateStr = new Intl.DateTimeFormat(
      activeLocale === 'ar'
        ? 'ar-EG'
        : activeLocale === 'ru'
          ? 'ru-RU'
          : activeLocale === 'ka'
            ? 'ka-GE'
            : 'en-US',
      { year: 'numeric', month: 'long', day: 'numeric' }
    ).format(new Date())

    const align = isRtl ? 'right' : 'left'
    const penaltyRangeStr = formatMoneyRange(rawMinPenalty, rawMaxPenalty, cur)
    const refundRangeStr = formatMoneyRange(minRefund, maxRefund, cur)
    const savingsRangeStr = formatMoneyRange(
      effectiveMinLoss,
      effectiveMaxLoss,
      cur
    )

    const bodyContent =
      mode === 'seller'
        ? `
          <div class="grid">
            <div class="box danger">
              <h3>${escapeHtml(t.cancelScenarioTitle)}</h3>
              <div class="row"><span>${escapeHtml(t.expectedPenaltyLabel)}</span><strong dir="ltr">${escapeHtml(penaltyRangeStr)}</strong></div>
              <div class="row"><span>${escapeHtml(t.refundedAmountLabel)}</span><strong dir="ltr">${escapeHtml(refundRangeStr)}</strong></div>
              <div class="row"><span>${escapeHtml(t.expectedDurationLabel)}</span><strong>${escapeHtml(t.aroundWord)} ${monthsPaid} ${escapeHtml(t.monthsWord)}</strong></div>
              <div class="row"><span>${escapeHtml(t.lossPctOfPaidLabel)}</span><strong dir="ltr">${lossPctOfPaid}%</strong></div>
            </div>
            <div class="box success">
              <h3>${escapeHtml(t.assignScenarioTitle)}</h3>
              <div class="row"><span>${escapeHtml(t.recoveredViaAssignLabel)}</span><strong dir="ltr">${escapeHtml(formatMoney(paidAmount, cur))}</strong></div>
              <div class="row"><span>${escapeHtml(t.commissionLabel)}</span><strong dir="ltr">${escapeHtml(formatMoney(0, cur))}</strong></div>
              <div class="row highlight"><span>${escapeHtml(t.netDiffInFavorLabel)}</span><strong dir="ltr">${escapeHtml(savingsRangeStr)}</strong></div>
            </div>
          </div>
          <div class="meta">
            <div>${escapeHtml(t.contractPriceLabel)}: <strong dir="ltr">${escapeHtml(formatMoney(contractPrice, cur))}</strong></div>
            <div>${escapeHtml(t.paidSoFarLabel)}: <strong dir="ltr">${escapeHtml(formatMoney(paidAmount, cur))}</strong></div>
            <div>${escapeHtml(t.monthsPaidLabel)}: <strong>${monthsPaid} ${escapeHtml(t.monthsWord)}</strong></div>
          </div>
        `
        : `
          <div class="box success">
            <h3>${escapeHtml(t.dayOneGainLabel)}</h3>
            <div class="big" dir="ltr">${escapeHtml(formatMoney(Math.max(0, netBuyerGain), cur))} ${buyerSavingPct > 0 ? `(${buyerSavingPct}%)` : ''}</div>
            <div class="row"><span>${escapeHtml(t.devPriceTodayLabel)}</span><strong dir="ltr">${escapeHtml(formatMoney(developerToday, cur))}</strong></div>
            <div class="row"><span>${escapeHtml(t.oldContractPriceLabel)}</span><strong dir="ltr">${escapeHtml(formatMoney(oldContract, cur))}</strong></div>
            <div class="row"><span>${escapeHtml(t.marketDiffLabel)}</span><strong dir="ltr">${escapeHtml(formatMoney(Math.max(0, rawMarketDiff), cur))}</strong></div>
            <div class="row"><span>${escapeHtml(t.commissionDeductLabel)} (${commissionPct}%)</span><strong dir="ltr">-${escapeHtml(formatMoney(buyerCommission, cur))}</strong></div>
          </div>
        `

    win.document.write(`
      <!doctype html>
      <html lang="${activeLocale}" dir="${dir}">
        <head>
          <meta charset="utf-8" />
          <title>${escapeHtml(t.pdfTitle)}</title>
          <style>
            body { font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif; margin: 0; padding: 32px; color: #0f1d40; background: #fff; text-align: ${align}; }
            .header { background: #112447; color: #fff; padding: 22px 26px; border-radius: 16px; border-bottom: 4px solid #f2a516; display: flex; justify-content: space-between; align-items: center; }
            .brand { font-size: 24px; font-weight: 900; letter-spacing: -0.4px; }
            .brand span { color: #f2a516; }
            .date { font-size: 12px; color: #cbd5e1; }
            h1 { font-size: 20px; margin: 22px 0 14px; }
            .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
            .box { border: 1.5px solid #e2e8f0; border-radius: 14px; padding: 18px; }
            .box.danger { border-color: #fecdd3; background: #fffafb; }
            .box.success { border-color: #a7f3d0; background: #f4fbf8; }
            .box h3 { margin: 0 0 14px; font-size: 15px; }
            .row { display: flex; justify-content: space-between; gap: 10px; padding: 8px 0; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
            .row:last-child { border-bottom: none; }
            .row.highlight strong { color: #007a5a; font-size: 16px; }
            .big { font-size: 28px; font-weight: 900; color: #007a5a; margin: 8px 0 14px; }
            .meta { margin-top: 18px; padding: 14px 18px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; display: flex; flex-wrap: wrap; gap: 20px; font-size: 13px; }
            .footer { margin-top: 24px; padding-top: 14px; border-top: 1px solid #e2e8f0; font-size: 11.5px; color: #64748b; }
            @media print { body { padding: 12px; } }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="brand" dir="ltr">Dual<span>Dealz</span></div>
            <div class="date">${escapeHtml(t.pdfGeneratedOn)}: ${escapeHtml(dateStr)}</div>
          </div>
          <h1>${escapeHtml(t.pdfTitle)}</h1>
          ${bodyContent}
          <div class="footer">
            <div>${escapeHtml(t.pdfDisclaimer)}</div>
            <div style="margin-top:6px;" dir="ltr">dualdealz.com · contact@dualdealz.com</div>
          </div>
        </body>
      </html>
    `)
    win.document.close()
    win.focus()
    setTimeout(() => {
      win.print()
    }, 250)
  }

  const handleReviewSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setRevError('')

    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      setRevError(authCommonT.turnstileWaitMessage || '')
      return
    }

    setRevSubmitting(true)
    try {
      const fd = new FormData()
      fd.set('name', revName.trim())
      fd.set('countryCode', revCountryCode)
      fd.set('phone', revPhone.trim())
      fd.set('email', revEmail.trim())
      fd.set('developer', revDeveloper.trim())
      fd.set('project', revProject.trim())
      fd.set('notes', revNotes.trim())
      fd.set('contractPrice', String(contractPrice))
      fd.set('paidAmount', String(paidAmount))
      fd.set('monthsPaid', String(monthsPaid))
      if (turnstileToken) {
        fd.set('cf_turnstile_response', turnstileToken)
      }

      const res = await submitContractReviewAction(fd)
      if (!res.success) {
        setRevError(res.error || contactT.errorSendMsg || '')
      } else {
        setRevSuccessRef(res.refCode || 'DD-REV')
      }
    } catch {
      setRevError(contactT.errorSendMsg || '')
    } finally {
      setRevSubmitting(false)
    }
  }

  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight

  return (
    <div
      dir={dir}
      className="min-h-screen bg-[#f6f8fc] pb-16 text-[#0f1d40] sm:pb-20"
    >
      {/* 1. هيرو مدمج ومشرق متناسق مع هوية DualDealz */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#112447] via-[#172554] to-[#0f1d40] pt-10 pb-16 text-white sm:pt-14 sm:pb-20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 end-1/4 size-80 rounded-full bg-[#2ee59d]/15 blur-[100px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 start-1/4 size-80 rounded-full bg-[#f2a516]/15 blur-[100px]"
        />

        <div className="relative z-10 mx-auto max-w-[1160px] px-4 text-center sm:px-6">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#f2a516]/40 bg-white/10 px-4 py-1.5 text-[11px] font-bold text-[#fde68a] backdrop-blur-md sm:text-xs">
            <Calculator className="size-3.5 text-[#f2a516]" />
            <span>{t.eyebrow}</span>
          </span>

          <h1 className="mx-auto mt-4 max-w-3xl text-2xl font-black tracking-tight text-white sm:text-4xl lg:text-[42px]">
            {t.title}
          </h1>

          <p className="mx-auto mt-3 max-w-2xl text-xs leading-relaxed text-blue-100/85 sm:text-sm md:text-base">
            {t.subtitle}
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5 text-[11px] font-bold text-blue-100 sm:gap-3 sm:text-xs">
            {[t.trustBadge1, t.trustBadge2, t.trustBadge3].map((badge) => (
              <span
                key={badge}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 backdrop-blur-xs"
              >
                <ShieldCheck className="size-3.5 text-[#f2a516]" />
                <span>{badge}</span>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 2. شريط التبديل (مالك / مشتري) */}
      <div className="relative z-20 mx-auto -mt-7 max-w-[1160px] px-4 sm:px-6">
        <div className="mx-auto grid max-w-[460px] grid-cols-2 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-lg">
          <button
            type="button"
            onClick={() => setMode('seller')}
            className={`flex items-center justify-center gap-2 rounded-xl py-3 text-xs font-extrabold transition sm:text-sm ${
              mode === 'seller'
                ? 'bg-[#112447] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50 hover:text-[#0f1d40]'
            }`}
          >
            <Building2 className="size-4 shrink-0" />
            <span>{t.ownerTab}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('buyer')}
            className={`flex items-center justify-center gap-2 rounded-xl py-3 text-xs font-extrabold transition sm:text-sm ${
              mode === 'buyer'
                ? 'bg-[#112447] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50 hover:text-[#0f1d40]'
            }`}
          >
            <TrendingUp className="size-4 shrink-0" />
            <span>{t.buyerTab}</span>
          </button>
        </div>

        {/* 3. جسم الحاسبة الرئيسي */}
        <div className="mt-7 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* عمود المدخلات */}
          <div className="rounded-[24px] border border-slate-200/90 bg-white p-5 shadow-xs sm:p-7 lg:col-span-5">
            {hasAnyInput && (
              <div className="mb-4 flex items-center justify-end">
                <button
                  type="button"
                  onClick={handleClear}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold text-slate-500 transition hover:bg-slate-100 hover:text-[#0f1d40]"
                >
                  <RotateCcw className="size-3.5" />
                  <span>{locationModalT.clearBtn}</span>
                </button>
              </div>
            )}

            {mode === 'seller' ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (canCalcSeller) setSellerCalculated(true)
                }}
                className="space-y-5 text-start"
              >
                <div>
                  <label className="mb-2 block text-xs font-extrabold text-[#0f1d40] sm:text-sm">
                    {t.contractPriceLabel}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <div dir="ltr" className="relative flex items-center">
                    <span className="pointer-events-none absolute left-3.5 text-sm font-black text-slate-400">
                      {cur}
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      placeholder="100,000"
                      value={contractPriceStr}
                      onChange={(e) => {
                        setContractPriceStr(formatNumberInput(e.target.value))
                      }}
                      className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 pr-4 pl-9 text-base font-bold text-[#0f1d40] tabular-nums transition focus:border-[#007a5a] focus:bg-white focus:outline-none"
                    />
                  </div>
                  {getAmountHint(contractPrice) && (
                    <p className="mt-1.5 text-xs font-bold text-[#007a5a]">
                      {getAmountHint(contractPrice)}
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t.contractPriceHint}
                  </p>
                </div>

                <div>
                  <label className="mb-2 block text-xs font-extrabold text-[#0f1d40] sm:text-sm">
                    {t.paidSoFarLabel} <span className="text-red-500">*</span>
                  </label>
                  <div dir="ltr" className="relative flex items-center">
                    <span className="pointer-events-none absolute left-3.5 text-sm font-black text-slate-400">
                      {cur}
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      placeholder="25,000"
                      value={paidAmountStr}
                      onChange={(e) => {
                        setPaidAmountStr(formatNumberInput(e.target.value))
                      }}
                      className={`h-12 w-full rounded-xl border pr-4 pl-9 text-base font-bold text-[#0f1d40] tabular-nums transition focus:bg-white focus:outline-none ${
                        isPaidExceedingContract
                          ? 'border-red-500 bg-red-50/30'
                          : 'border-slate-200 bg-slate-50/40 focus:border-[#007a5a]'
                      }`}
                    />
                  </div>
                  {isPaidExceedingContract ? (
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-red-600">
                      <AlertCircle className="size-3.5 shrink-0" />
                      <span>{t.paidExceedsContractError}</span>
                    </p>
                  ) : (
                    getAmountHint(paidAmount) && (
                      <p className="mt-1.5 text-xs font-bold text-[#007a5a]">
                        {getAmountHint(paidAmount)}
                      </p>
                    )
                  )}
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t.paidSoFarHint}
                  </p>
                </div>

                <div>
                  <label className="mb-2 block text-xs font-extrabold text-[#0f1d40] sm:text-sm">
                    {t.monthsPaidLabel} <span className="text-red-500">*</span>
                  </label>
                  <div dir="ltr" className="relative flex items-center">
                    <input
                      type="number"
                      min={1}
                      max={120}
                      dir="ltr"
                      placeholder="18"
                      value={monthsPaidStr}
                      onChange={(e) => setMonthsPaidStr(e.target.value)}
                      className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 pr-16 pl-4 text-base font-bold text-[#0f1d40] tabular-nums transition focus:border-[#007a5a] focus:bg-white focus:outline-none"
                    />
                    <span className="pointer-events-none absolute right-3.5 text-xs font-bold text-slate-400">
                      {t.monthUnit}
                    </span>
                  </div>

                  {/* أزرار اختيار سريع بالشهور (سوق جورجيا) */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-400">
                      {t.quickMonthsLabel}
                    </span>
                    {QUICK_MONTHS.map((m) => {
                      const active = Number(monthsPaidStr) === m
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMonthsPaidStr(String(m))}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition ${
                            active
                              ? 'bg-[#112447] text-white shadow-2xs'
                              : 'border border-slate-200 bg-white text-slate-600 hover:border-[#f2a516] hover:text-[#0f1d40]'
                          }`}
                        >
                          <span dir="ltr">{m}</span> {t.monthUnit}
                        </button>
                      )
                    })}
                  </div>

                  <p className="mt-1.5 text-[11px] text-slate-400">
                    {t.monthsPaidHint}
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={!canCalcSeller}
                  className={`h-12 w-full rounded-full text-sm font-extrabold text-white transition ${
                    canCalcSeller
                      ? 'bg-gradient-to-r from-[#f2a516] to-[#e06d10] shadow-[0_8px_20px_rgba(242,140,22,0.3)] hover:brightness-105'
                      : 'cursor-not-allowed bg-slate-300 text-slate-500'
                  }`}
                >
                  {t.calcOwnerBtn}
                </button>
              </form>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (canCalcBuyer) setBuyerCalculated(true)
                }}
                className="space-y-5 text-start"
              >
                <div>
                  <label className="mb-2 block text-xs font-extrabold text-[#0f1d40] sm:text-sm">
                    {t.devPriceTodayLabel}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <div dir="ltr" className="relative flex items-center">
                    <span className="pointer-events-none absolute left-3.5 text-sm font-black text-slate-400">
                      {cur}
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      placeholder="125,000"
                      value={developerTodayStr}
                      onChange={(e) =>
                        setDeveloperTodayStr(formatNumberInput(e.target.value))
                      }
                      className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 pr-4 pl-9 text-base font-bold text-[#0f1d40] tabular-nums transition focus:border-[#007a5a] focus:bg-white focus:outline-none"
                    />
                  </div>
                  {getAmountHint(developerToday) && (
                    <p className="mt-1.5 text-xs font-bold text-[#007a5a]">
                      {getAmountHint(developerToday)}
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t.devPriceTodayHint}
                  </p>
                </div>

                <div>
                  <label className="mb-2 block text-xs font-extrabold text-[#0f1d40] sm:text-sm">
                    {t.oldContractPriceLabel}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <div dir="ltr" className="relative flex items-center">
                    <span className="pointer-events-none absolute left-3.5 text-sm font-black text-slate-400">
                      {cur}
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      placeholder="95,000"
                      value={oldContractStr}
                      onChange={(e) =>
                        setOldContractStr(formatNumberInput(e.target.value))
                      }
                      className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50/40 pr-4 pl-9 text-base font-bold text-[#0f1d40] tabular-nums transition focus:border-[#007a5a] focus:bg-white focus:outline-none"
                    />
                  </div>
                  {getAmountHint(oldContract) && (
                    <p className="mt-1.5 text-xs font-bold text-[#007a5a]">
                      {getAmountHint(oldContract)}
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t.oldContractPriceHint}
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={!canCalcBuyer}
                  className={`h-12 w-full rounded-full text-sm font-extrabold text-white transition ${
                    canCalcBuyer
                      ? 'bg-gradient-to-r from-[#f2a516] to-[#e06d10] shadow-[0_8px_20px_rgba(242,140,22,0.3)] hover:brightness-105'
                      : 'cursor-not-allowed bg-slate-300 text-slate-500'
                  }`}
                >
                  {t.calcBuyerBtn}
                </button>
              </form>
            )}

            {/* زر تحميل ملخص الحسبة يظهر فقط بعد الحساب */}
            {((mode === 'seller' && showSellerResults) ||
              (mode === 'buyer' && showBuyerResults)) && (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={handlePrintPdfSummary}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 text-xs font-extrabold text-[#0f1d40] transition hover:border-[#112447]/30 hover:bg-white"
                >
                  <Printer className="size-4 text-[#2563eb]" />
                  <span>{t.printSummaryBtn}</span>
                </button>
              </div>
            )}
          </div>

          {/* عمود النتائج */}
          <div className="lg:col-span-7">
            {mode === 'seller' ? (
              !showSellerResults ? (
                <div className="flex min-h-[340px] flex-col items-center justify-center gap-3 rounded-[24px] border border-dashed border-slate-300 bg-white/80 p-8 text-center">
                  <div className="flex size-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                    <Calculator className="size-6" />
                  </div>
                  <p className="max-w-sm text-xs font-semibold leading-relaxed text-slate-500 sm:text-sm">
                    {isPaidExceedingContract
                      ? t.paidExceedsContractError
                      : t.ownerEmptyPrompt}
                  </p>
                </div>
              ) : (
                <div className="space-y-4 text-start">
                  {/* شريط التنبيه العلوي: منطقة الخطر أو خسارة ملموسة */}
                  {isDangerZone ? (
                    <div className="rounded-2xl border border-rose-300 bg-rose-50/90 p-4 shadow-2xs">
                      <div className="flex items-center gap-2 text-sm font-black text-rose-800">
                        <AlertTriangle className="size-4.5 shrink-0 text-rose-600" />
                        <span>{t.dangerAlertTitle}</span>
                      </div>
                      <p className="mt-1.5 text-xs font-semibold leading-relaxed text-rose-900">
                        {String(t.dangerAlertBody || '')
                          .replace(
                            '{penalty}',
                            formatMoney(rawMaxPenalty, cur)
                          )
                          .replace('{paid}', formatMoney(paidAmount, cur))}
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-amber-200/90 bg-amber-50/80 p-4 shadow-2xs">
                      <div className="flex items-center gap-2 text-sm font-black text-amber-950">
                        <Info className="size-4 shrink-0 text-[#e06d10]" />
                        <span>{t.lossAlertTitle}</span>
                      </div>
                      <p className="mt-1.5 text-xs font-semibold leading-relaxed text-amber-950/90">
                        {t.lossAlertPrefix}{' '}
                        <strong
                          dir="ltr"
                          className="inline-block font-black text-rose-600 tabular-nums"
                        >
                          {formatMoney(effectiveMaxLoss, cur)}
                        </strong>{' '}
                        {t.lossAlertMiddle}{' '}
                        <strong>
                          {monthsPaid} {t.monthsWord}
                        </strong>
                        .
                      </p>
                    </div>
                  )}

                  {/* كارتا المقارنة جنباً إلى جنب */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {/* سيناريو الإلغاء */}
                    <div className="flex flex-col justify-between rounded-[22px] border border-rose-200/80 bg-white p-5 shadow-2xs">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-black text-[#0f1d40]">
                            {t.cancelScenarioTitle}
                          </h3>
                          <span
                            dir="ltr"
                            className="shrink-0 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-extrabold text-rose-600"
                          >
                            {minPenaltyPct === maxPenaltyPct
                              ? `${minPenaltyPct}%`
                              : `${minPenaltyPct}%–${maxPenaltyPct}%`}
                          </span>
                        </div>

                        <div className="mt-4">
                          <p className="text-[11.5px] font-semibold text-slate-500">
                            {t.expectedPenaltyLabel}
                          </p>
                          <p
                            dir="ltr"
                            className="mt-1 text-lg font-black text-rose-600 tabular-nums sm:text-xl"
                          >
                            {formatMoneyRange(
                              rawMinPenalty,
                              rawMaxPenalty,
                              cur
                            )}
                          </p>
                          <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-400">
                            {t.penaltyBasisHint}
                          </p>
                        </div>

                        <div className="mt-4 border-t border-slate-100 pt-3.5">
                          <p className="text-[11.5px] font-semibold text-slate-500">
                            {t.refundedAmountLabel}
                          </p>
                          <p
                            dir="ltr"
                            className="mt-1 text-lg font-black text-[#0f1d40] tabular-nums"
                          >
                            {formatMoneyRange(minRefund, maxRefund, cur)}
                          </p>
                        </div>

                        <div className="mt-3.5 border-t border-slate-100 pt-3.5">
                          <p className="text-[11.5px] font-semibold text-slate-500">
                            {t.expectedDurationLabel}
                          </p>
                          <p className="mt-1 text-xs font-extrabold text-amber-800">
                            {t.aroundWord} {monthsPaid} {t.monthsWord}{' '}
                            <span className="font-semibold text-slate-500">
                              — {t.sameDurationSuffix}
                            </span>
                          </p>
                        </div>
                      </div>

                      {/* شريط بصري دقيق لنسبة الخسارة */}
                      <div className="mt-4 rounded-xl bg-rose-50/75 p-3">
                        <div className="flex items-center justify-between text-[11px] font-bold text-rose-700">
                          <span>{t.lossPctOfPaidLabel}</span>
                          <span dir="ltr" className="tabular-nums">
                            {lossPctOfPaid}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-rose-200/70">
                          <div
                            className="h-full rounded-full bg-rose-500 transition-all duration-500"
                            style={{ width: `${lossPctOfPaid}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* سيناريو التنازل عبر DualDealz */}
                    <div className="flex flex-col justify-between rounded-[22px] border-2 border-[#f2a516] bg-white p-5 shadow-sm">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-black text-[#0f1d40]">
                            {t.assignScenarioTitle}
                          </h3>
                          <span className="shrink-0 rounded-full bg-[#eaf8f2] px-2.5 py-0.5 text-[11px] font-extrabold text-[#007a5a]">
                            100%
                          </span>
                        </div>

                        <div className="mt-4">
                          <p className="text-[11.5px] font-semibold text-slate-500">
                            {t.recoveredViaAssignLabel}
                          </p>
                          <p
                            dir="ltr"
                            className="mt-1 text-2xl font-black text-[#007a5a] tabular-nums sm:text-[28px]"
                          >
                            {formatMoney(paidAmount, cur)}
                          </p>
                          <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-500">
                            {t.recoveredViaAssignHint}
                          </p>
                        </div>

                        <div className="mt-4 border-t border-slate-100 pt-3.5">
                          <p className="text-[11.5px] font-semibold text-slate-500">
                            {t.commissionLabel}
                          </p>
                          <p
                            dir="ltr"
                            className="mt-1 text-base font-black text-[#007a5a] tabular-nums"
                          >
                            {formatMoney(0, cur)}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 rounded-xl bg-[#eaf8f2] p-3.5">
                        <p className="text-[11px] font-bold text-[#007a5a]">
                          {t.netDiffInFavorLabel}
                        </p>
                        <p
                          dir="ltr"
                          className="mt-1 text-lg font-black text-[#007a5a] tabular-nums sm:text-xl"
                        >
                          +{' '}
                          {formatMoneyRange(
                            effectiveMinLoss,
                            effectiveMaxLoss,
                            cur
                          )}
                        </p>
                        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-emerald-200/70">
                          <div className="h-full w-full rounded-full bg-[#007a5a]" />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* ملاحظة التقدير */}
                  <div className="flex items-start gap-2.5 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-3 text-xs text-slate-700">
                    <span className="mt-0.5 shrink-0 rounded-md bg-blue-100 px-2 py-0.5 text-[10px] font-extrabold text-[#1e3a8a]">
                      {t.estimateBadge}
                    </span>
                    <span className="leading-relaxed font-medium">
                      {t.estimateNote}
                    </span>
                  </div>

                  {/* مسار التحويل الاحترافي: عرض الوحدة للجاهز + مراجعة مجانية / واتساب للمتردد */}
                  <div className="rounded-[22px] bg-gradient-to-br from-[#112447] via-[#172554] to-[#0f1d40] p-5 text-white shadow-lg sm:p-6">
                    <Link
                      href={`/sell?contract=${contractPrice}&paid=${paidAmount}`}
                      className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-6 text-xs font-extrabold text-white shadow-[0_10px_24px_rgba(242,140,22,0.34)] transition hover:brightness-105 sm:text-sm"
                    >
                      <span>{t.sellNowBtn}</span>
                      <ArrowIcon className="size-4 shrink-0" />
                    </Link>
                    <p className="mt-2.5 text-center text-[11.5px] font-medium text-blue-100/80">
                      {t.sellNowSub}
                    </p>

                    <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-white/10 pt-4 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRevError('')
                          setRevSuccessRef(null)
                          setReviewOpen(true)
                        }}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-center text-xs font-bold leading-snug text-white backdrop-blur-xs transition hover:border-[#f2a516]/60 hover:bg-white/15"
                      >
                        <FileSearch className="size-4 shrink-0 text-[#f2a516]" />
                        <span>{t.reviewContractBtn}</span>
                      </button>

                      <a
                        href={sellerWaHref}
                        target={siteWaDigits ? '_blank' : undefined}
                        rel={siteWaDigits ? 'noreferrer' : undefined}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-emerald-400/30 bg-[#007a5a]/90 px-4 py-2 text-center text-xs font-bold leading-snug text-white transition hover:bg-[#007a5a]"
                      >
                        <MessageCircle className="size-4 shrink-0" />
                        <span>{t.whatsappDirectBtn}</span>
                      </a>
                    </div>
                  </div>
                </div>
              )
            ) : !showBuyerResults ? (
              <div className="flex min-h-[340px] flex-col items-center justify-center gap-3 rounded-[24px] border border-dashed border-slate-300 bg-white/80 p-8 text-center">
                <div className="flex size-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                  <TrendingUp className="size-6" />
                </div>
                <p className="max-w-sm text-xs font-semibold leading-relaxed text-slate-500 sm:text-sm">
                  {t.buyerEmptyPrompt}
                </p>
              </div>
            ) : (
              <div className="space-y-4 text-start">
                {!hasPositiveBuyerGain ? (
                  <div className="rounded-[22px] border border-amber-300 bg-amber-50/90 p-5 shadow-2xs">
                    <div className="flex items-center gap-2 text-sm font-black text-amber-900">
                      <AlertTriangle className="size-4.5 shrink-0 text-[#e06d10]" />
                      <span>{t.noGainAlertTitle}</span>
                    </div>
                    <p className="mt-2 text-xs font-semibold leading-relaxed text-amber-950/85">
                      {t.noGainAlertDesc}
                    </p>
                  </div>
                ) : (
                  <div className="rounded-[22px] border-2 border-[#f2a516] bg-white p-6 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-extrabold text-slate-500 sm:text-sm">
                        {t.dayOneGainLabel}
                      </p>
                      <span
                        dir="ltr"
                        className="inline-flex items-center gap-1 rounded-full bg-[#eaf8f2] px-3 py-1 text-xs font-black text-[#007a5a]"
                      >
                        <Sparkles className="size-3.5" />
                        <span>
                          {buyerSavingPct}% {t.savingPctLabel}
                        </span>
                      </span>
                    </div>

                    <p
                      dir="ltr"
                      className="mt-2 text-3xl font-black text-[#007a5a] tabular-nums sm:text-4xl"
                    >
                      + {formatMoney(netBuyerGain, cur)}
                    </p>
                    <p className="mt-1.5 text-xs font-medium text-slate-500">
                      {t.dayOneGainSub}
                    </p>

                    {/* تفصيل المعادلة بشفافية كاملة */}
                    <div className="mt-5 space-y-2.5 rounded-2xl border border-slate-100 bg-slate-50/80 p-4 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-500">
                          {t.devPriceTodayLabel}
                        </span>
                        <strong
                          dir="ltr"
                          className="font-extrabold text-[#0f1d40] tabular-nums"
                        >
                          {formatMoney(developerToday, cur)}
                        </strong>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-500">
                          {t.oldContractPriceLabel}
                        </span>
                        <strong
                          dir="ltr"
                          className="font-extrabold text-[#0f1d40] tabular-nums"
                        >
                          {formatMoney(oldContract, cur)}
                        </strong>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5">
                        <span className="font-semibold text-slate-600">
                          {t.marketDiffLabel}
                        </span>
                        <strong
                          dir="ltr"
                          className="font-extrabold text-[#007a5a] tabular-nums"
                        >
                          + {formatMoney(rawMarketDiff, cur)}
                        </strong>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-500">
                          {t.commissionDeductLabel} ({commissionPct}%)
                        </span>
                        <strong
                          dir="ltr"
                          className="font-extrabold text-slate-600 tabular-nums"
                        >
                          - {formatMoney(buyerCommission, cur)}
                        </strong>
                      </div>
                    </div>
                  </div>
                )}

                {/* مسار التحويل للمشتري */}
                <div className="rounded-[22px] bg-gradient-to-br from-[#112447] via-[#172554] to-[#0f1d40] p-5 text-white shadow-lg sm:p-6">
                  <Link
                    href={`/opportunities?maxContract=${oldContract}`}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-6 text-xs font-extrabold text-white shadow-[0_10px_24px_rgba(242,140,22,0.34)] transition hover:brightness-105 sm:text-sm"
                  >
                    <span>{t.browseOppsBtn}</span>
                    <ArrowIcon className="size-4 shrink-0" />
                  </Link>

                  <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <Link
                      href={`/buy?budget=${oldContract}`}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-center text-xs font-bold leading-snug text-white transition hover:border-[#f2a516]/60 hover:bg-white/15"
                    >
                      <span>{t.registerBuyerBtn}</span>
                    </Link>

                    <a
                      href={buyerWaHref}
                      target={siteWaDigits ? '_blank' : undefined}
                      rel={siteWaDigits ? 'noreferrer' : undefined}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-emerald-400/30 bg-[#007a5a]/90 px-4 py-2 text-center text-xs font-bold leading-snug text-white transition hover:bg-[#007a5a]"
                    >
                      <MessageCircle className="size-4 shrink-0" />
                      <span>
                        {contactT.whatsappCta || contactT.whatsappTitle}
                      </span>
                    </a>
                  </div>
                </div>
              </div>
            )}

            <p className="mt-4 text-center text-[11px] leading-relaxed text-slate-400">
              {t.disclaimer}
            </p>
          </div>
        </div>
      </div>

      {/* 4. مودال طلب المراجعة المجانية للعقد (خطوة واحدة بدون إنشاء حساب) */}
      {reviewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !revSubmitting && setReviewOpen(false)}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-[#0f1d40]/60 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[24px] border border-slate-200 bg-white p-5 text-start shadow-2xl sm:p-7"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-black text-[#0f1d40] sm:text-xl">
                  {t.reviewModalTitle}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {t.reviewModalSubtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !revSubmitting && setReviewOpen(false)}
                aria-label={t.closeModalBtn}
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition hover:bg-slate-200 hover:text-[#0f1d40]"
              >
                <X className="size-4" />
              </button>
            </div>

            {revSuccessRef ? (
              <div className="mt-6 space-y-4 text-center">
                <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-[#eaf8f2] text-[#007a5a]">
                  <CheckCircle2 className="size-8" />
                </div>
                <h3 className="text-lg font-black text-[#0f1d40]">
                  {t.reviewSuccessTitle}
                </h3>
                <p className="text-xs leading-relaxed text-slate-600 sm:text-sm">
                  {t.reviewSuccessDesc}
                </p>

                <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-[#eaf8f2] px-4 py-2 text-xs font-bold text-[#007a5a]">
                  <span>{t.reviewRefLabel}:</span>
                  <span dir="ltr" className="font-mono text-sm font-black">
                    {revSuccessRef}
                  </span>
                </div>

                <div className="flex flex-col gap-2.5 pt-2">
                  {siteWaDigits && (
                    <a
                      href={`https://wa.me/${siteWaDigits}?text=${encodeURIComponent(`${sellerWaMsg} (${revSuccessRef})`)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#007a5a] px-5 text-xs font-extrabold text-white transition hover:bg-[#006248] sm:text-sm"
                    >
                      <MessageCircle className="size-4" />
                      <span>{t.reviewWaConfirmBtn}</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setReviewOpen(false)}
                    className="inline-flex h-10 w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-5 text-xs font-bold text-[#0f1d40] transition hover:bg-slate-50"
                  >
                    {t.closeModalBtn}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleReviewSubmit} className="mt-5 space-y-4">
                {/* ملخص أرقام الحاسبة */}
                <div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-3 text-center">
                  <div>
                    <span className="block text-[10px] font-semibold text-slate-400">
                      {t.contractPriceLabel}
                    </span>
                    <strong
                      dir="ltr"
                      className="mt-0.5 block text-xs font-black text-[#0f1d40] tabular-nums"
                    >
                      {formatMoney(contractPrice, cur)}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[10px] font-semibold text-slate-400">
                      {t.paidSoFarLabel}
                    </span>
                    <strong
                      dir="ltr"
                      className="mt-0.5 block text-xs font-black text-[#007a5a] tabular-nums"
                    >
                      {formatMoney(paidAmount, cur)}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[10px] font-semibold text-slate-400">
                      {t.monthsPaidLabel}
                    </span>
                    <strong className="mt-0.5 block text-xs font-black text-[#0f1d40]">
                      {monthsPaid} {t.monthUnit}
                    </strong>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-extrabold text-[#0f1d40]">
                    {contactT.nameLabel}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={revName}
                    onChange={(e) => setRevName(e.target.value)}
                    placeholder={contactT.namePlaceholder}
                    className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-extrabold text-[#0f1d40]">
                    {contactT.phoneLabel}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <div dir="ltr" className="flex gap-2">
                    <select
                      value={revCountryCode}
                      onChange={(e) => setRevCountryCode(e.target.value)}
                      className="h-11 w-[112px] shrink-0 rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-bold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none"
                    >
                      {DIAL_OPTIONS.map((opt) => (
                        <option key={opt.code} value={opt.dial}>
                          +{opt.dial}{' '}
                          {countryNames[opt.code]
                            ? `(${countryNames[opt.code]})`
                            : opt.code}
                        </option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      required
                      dir="ltr"
                      value={revPhone}
                      onChange={(e) => setRevPhone(e.target.value)}
                      placeholder={contactT.phonePlaceholder}
                      className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-extrabold text-[#0f1d40]">
                    {contactT.emailLabel}
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    value={revEmail}
                    onChange={(e) => setRevEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-extrabold text-[#0f1d40]">
                      {t.developerInputLabel}
                    </label>
                    <input
                      type="text"
                      value={revDeveloper}
                      onChange={(e) => setRevDeveloper(e.target.value)}
                      placeholder={t.developerInputPlaceholder}
                      className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none sm:text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-extrabold text-[#0f1d40]">
                      {t.projectInputLabel}
                    </label>
                    <input
                      type="text"
                      value={revProject}
                      onChange={(e) => setRevProject(e.target.value)}
                      placeholder={t.projectInputPlaceholder}
                      className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none sm:text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-extrabold text-[#0f1d40]">
                    {t.notesInputLabel}
                  </label>
                  <textarea
                    rows={2}
                    value={revNotes}
                    onChange={(e) => setRevNotes(e.target.value)}
                    placeholder={t.notesInputPlaceholder}
                    className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs font-semibold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none sm:text-sm"
                  />
                </div>

                {TURNSTILE_SITE_KEY && (
                  <div className="flex justify-center pt-1">
                    <div ref={turnstileBoxRef} />
                  </div>
                )}

                {revError && (
                  <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-bold text-red-700">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{revError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={revSubmitting}
                  className="inline-flex h-11.5 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-6 text-xs font-extrabold text-white shadow-[0_8px_20px_rgba(242,140,22,0.3)] transition hover:brightness-105 disabled:opacity-60 sm:text-sm"
                >
                  {revSubmitting && <Loader2 className="size-4 animate-spin" />}
                  <span>
                    {revSubmitting
                      ? t.submittingReviewBtn
                      : t.submitReviewBtn}
                  </span>
                </button>

                <p className="text-center text-[11px] text-slate-400">
                  {contactT.privacyNote}
                </p>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  )
}