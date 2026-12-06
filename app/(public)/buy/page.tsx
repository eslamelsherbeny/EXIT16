'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  getCurrentSellerProfileAction,
  processBuyerStep3Action,
} from '@/actions/submit-forms'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Loader2,
  MessageCircle,
  UserRound,
} from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  getLocalizedDeliveries,
  getLocalizedUnitTypes,
  MoneyField,
  Pills,
  RequiredLabel,
  toEnglishDigits,
} from '@/components/features/seller/seller-shared'
import { splitStoredPhoneToCodeAndLocal } from '@/components/features/seller/seller-contact-step'
import { getLocalizedGeorgiaAreaName } from '@/components/shared/georgia-areas'
import {
  BuyerContactStep,
  type BuyerConflictState,
  type BuyerFormState,
} from '@/components/features/buyer/buyer-contact-step'
import { BuyerLocationModalPicker } from '@/components/features/buyer/buyer-location-modal'
import { validatePhoneForCountry } from '@/lib/utils/phone-validation'
import { useTranslation } from '@/lib/i18n/provider'

const ACTIVE_PLATFORM_COUNTRY = 'GE'
const DEFAULT_PHONE_CODE = '995'
const HAS_TURNSTILE = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY)

function isFullCashPlanOption(plan: string, plansList: string[]): boolean {
  if (!plan) return false
  const lastPlan = plansList[plansList.length - 1]
  if (lastPlan && plan === lastPlan && plansList.length >= 4) return true
  const lower = plan.toLowerCase()
  return (
    lower.includes('كاش') ||
    lower.includes('cash') ||
    lower.includes('полная') ||
    lower.includes('налич') ||
    lower.includes('სრული')
  )
}

function StepValidationBanner({
  missingFields,
  prefixText,
  dir,
}: {
  missingFields: string[]
  prefixText: string
  dir: 'rtl' | 'ltr'
}) {
  if (!missingFields.length) return null
  const sep = dir === 'rtl' ? ' ، ' : ', '
  return (
    <div
      role="alert"
      className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50/90 p-3.5 text-start text-xs leading-relaxed text-red-800 shadow-2xs"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
      <div>
        <strong className="font-extrabold">{prefixText} </strong>
        <span className="font-bold">{missingFields.join(sep)}</span>
      </div>
    </div>
  )
}

function BuyersPageContent() {
  const searchParams = useSearchParams()
  const { t: dict, locale, dir, siteSettings } = useTranslation()
  const b = dict.buy
  const bVal = (b.validation as Record<string, string>) || {}
  const bStep3 = (b.stepThree as Record<string, string>) || {}
  const bSuccess =
    ((b as Record<string, any>).successScreen as Record<string, string>) || {}
  const sellVal = (dict.sell?.validation as Record<string, string>) || {}
  const authCommonT = ((dict.authPages as Record<string, any>)?.common ||
    {}) as Record<string, string>
  const phoneMessages = (dict.common as Record<string, any>)?.phoneValidation
  const currency = '$'
  const commPct = String(siteSettings?.buyerCommission || '3')

  const localizedUnitTypes: string[] =
    (dict as Record<string, any>).buyerFunnelPage?.unitTypes ||
    getLocalizedUnitTypes(dict, locale)

  const localizedDeliveries: string[] =
    dict.accountComponents?.buyer?.deliveryPreferences ||
    getLocalizedDeliveries(dict, locale)

  const waPhone = String(
    siteSettings?.whatsappNumber || dict.footer?.phone || '+201018595959'
  ).replace(/\D/g, '')

  const initialBudget = Number(
    toEnglishDigits(searchParams.get('budget') || '').replace(/,/g, '')
  )

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [data, setData] = useState<BuyerFormState>(() => ({
    country: ACTIVE_PLATFORM_COUNTRY,
    residenceCountry: ACTIVE_PLATFORM_COUNTRY,
    available_cash: 0,
    max_installment: 0,
    payment_plan: b.stepOne.paymentPlans[0] || '',
    budget: initialBudget > 0 ? initialBudget : 0,
    unit_types: localizedUnitTypes[0] ? [localizedUnitTypes[0]] : [],
    min_rooms: 0,
    delivery_status: localizedDeliveries[0] || '',
    preferred_areas: [],
    name: '',
    phone: '',
    email: '',
    password: '',
    confirmPassword: '',
    loginIdentifier: '',
    loginPassword: '',
    contactMessengers: ['whatsapp', 'viber'],
  }))

  const [agreedTerms, setAgreedTerms] = useState(false)
  const [areaDisplayLabels, setAreaDisplayLabels] = useState<
    Record<string, string>
  >({})

  const [countryCode, setCountryCode] = useState(DEFAULT_PHONE_CODE)
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [missingFieldsList, setMissingFieldsList] = useState<string[]>([])
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetKey, setTurnstileResetKey] = useState(0)

  const [loggedUser, setLoggedUser] = useState<{
    id: string
    name: string
    email: string
    phone: string
  } | null>(null)

  const [authTab, setAuthTab] = useState<'session' | 'register' | 'login'>(
    'register'
  )

  const [conflictState, setConflictState] =
    useState<BuyerConflictState>(null)

  const [submittedOrder, setSubmittedOrder] = useState<{
    reqId: string
    orderRef: string
    buyerName: string
    availableCash: number
    budget: number
    areas: string[]
  } | null>(null)

  useEffect(() => {
    setData((prev) => ({
      ...prev,
      country: ACTIVE_PLATFORM_COUNTRY,
      residenceCountry: ACTIVE_PLATFORM_COUNTRY,
      payment_plan: b.stepOne.paymentPlans[0] || prev.payment_plan,
      unit_types:
        prev.unit_types.length > 0
          ? prev.unit_types
          : localizedUnitTypes[0]
            ? [localizedUnitTypes[0]]
            : [],
      delivery_status: prev.delivery_status || localizedDeliveries[0] || '',
    }))

    async function checkCurrentSession() {
      const res = await getCurrentSellerProfileAction()
      if (res.isLoggedIn && res.user) {
        setLoggedUser(res.user)
        setAuthTab('session')
        const parsedPhone = splitStoredPhoneToCodeAndLocal(res.user.phone)
        setCountryCode(parsedPhone.code)
        setData((prev) => ({
          ...prev,
          residenceCountry: parsedPhone.iso || prev.residenceCountry,
          name: prev.name || res.user?.name || '',
          email: prev.email || res.user?.email || '',
          phone: prev.phone || parsedPhone.local || '',
          contactMessengers:
            Array.isArray((res.user as any)?.contactMessengers) &&
            (res.user as any).contactMessengers.length > 0
              ? (res.user as any).contactMessengers
              : prev.contactMessengers,
        }))
      }
    }
    checkCurrentSession()
  }, [])

  useEffect(() => {
    setErrors({})
    setMissingFieldsList([])
    setError('')
  }, [locale])

  const cleanLabel = (raw?: string) =>
    String(raw || '')
      .replace(/\*/g, '')
      .replace(/:/g, '')
      .trim()

  const update = <K extends keyof BuyerFormState>(
    key: K,
    value: BuyerFormState[K]
  ) => {
    setData((current) => ({ ...current, [key]: value }))
    setErrors((current) => ({ ...current, [key]: '' }))
    setMissingFieldsList([])
  }

  const nextFromOne = () => {
    const nextErrors: Record<string, string> = {}
    const missing: string[] = []
    const isFullCash = isFullCashPlanOption(
      data.payment_plan,
      b.stepOne.paymentPlans
    )

    if (!data.available_cash || data.available_cash <= 0) {
      nextErrors.available_cash = bVal.required
      missing.push(cleanLabel(b.stepOne.availableCashLabel))
    }

    if (!data.payment_plan) {
      nextErrors.payment_plan = bVal.selectPaymentPlan
      missing.push(cleanLabel(b.stepOne.paymentPlanLabel))
    }

    if (!isFullCash && (!data.max_installment || data.max_installment <= 0)) {
      nextErrors.max_installment = bVal.required
      missing.push(cleanLabel(b.stepOne.maxInstallmentLabel))
    }

    const effectiveBudget =
      isFullCash && !data.budget ? data.available_cash : data.budget

    if (!effectiveBudget || effectiveBudget <= 0) {
      nextErrors.budget = bVal.required
      missing.push(cleanLabel(b.stepOne.budgetLabel))
    } else if (data.available_cash > effectiveBudget) {
      nextErrors.budget = bVal.cashExceedsBudget
      if (!missing.includes(cleanLabel(b.stepOne.budgetLabel))) {
        missing.push(cleanLabel(b.stepOne.budgetLabel))
      }
    }

    if (
      !isFullCash &&
      effectiveBudget > 0 &&
      data.max_installment > 0 &&
      data.max_installment > effectiveBudget
    ) {
      nextErrors.max_installment = bVal.installmentExceedsBudget
      if (!missing.includes(cleanLabel(b.stepOne.maxInstallmentLabel))) {
        missing.push(cleanLabel(b.stepOne.maxInstallmentLabel))
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      setMissingFieldsList(missing)
      return
    }

    if (isFullCash && !data.budget) {
      update('budget', data.available_cash)
    }

    setErrors({})
    setMissingFieldsList([])
    window.scrollTo({ top: 0, behavior: 'smooth' })
    setStep(2)
  }

  const nextFromTwo = () => {
    const nextErrors: Record<string, string> = {}
    const missing: string[] = []

    if (!data.unit_types.length) {
      nextErrors.unit_types = bVal.selectUnitType
      missing.push(cleanLabel(b.stepTwo.unitTypeLabel))
    }
    if (!data.delivery_status) {
      nextErrors.delivery_status = bVal.selectDeliveryStatus
      missing.push(cleanLabel(b.stepTwo.deliveryStatusLabel))
    }
    if (!data.preferred_areas.length) {
      nextErrors.preferred_areas = bVal.selectAtLeastOneArea
      missing.push(cleanLabel(b.stepTwo.areasLabelPrefix))
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      setMissingFieldsList(missing)
      return
    }

    setErrors({})
    setMissingFieldsList([])
    setTurnstileToken('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
    setStep(3)
  }

  const showWhatsAppSuccessScreen = (info?: {
    reqId?: string
    orderRef?: string
  }) => {
    const effectiveName =
      authTab === 'session' && loggedUser
        ? loggedUser.name
        : data.name.trim() || loggedUser?.name || ''

    setSubmittedOrder({
      reqId: info?.reqId || '',
      orderRef: info?.orderRef || 'DD-BUY',
      buyerName: effectiveName,
      availableCash: Number(data.available_cash) || 0,
      budget: Number(data.budget) || Number(data.available_cash) || 0,
      areas: data.preferred_areas.map(
        (a) => areaDisplayLabels[a] || getLocalizedGeorgiaAreaName(a, locale)
      ),
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleFinalSubmit = async () => {
    setError('')
    const nextErrors: Record<string, string> = {}
    const missing: string[] = []
    let validatedE164Phone = ''

    if (authTab === 'register') {
      if (!data.name.trim()) {
        nextErrors.name = bVal.required
        missing.push(cleanLabel(b.stepThree.nameLabel))
      }

      const phoneCheck = validatePhoneForCountry({
        rawPhone: data.phone || '',
        dialCode: countryCode,
        countryIso: data.residenceCountry,
        locale,
        messages: phoneMessages,
      })
      if (!phoneCheck.valid) {
        nextErrors.phone = phoneCheck.error || bVal.invalidPhone
        missing.push(cleanLabel(b.stepThree.phoneLabel))
      } else {
        validatedE164Phone = phoneCheck.e164
      }

      if (
        !data.email.trim() ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)
      ) {
        nextErrors.email = bVal.invalidEmail
        missing.push(cleanLabel(b.stepThree.emailLabel))
      }
      if (data.password.length < 8) {
        nextErrors.password = bVal.shortPassword
        missing.push(cleanLabel(b.stepThree.passwordLabel))
      }
      if (data.password !== (data.confirmPassword || '')) {
        nextErrors.confirmPassword = bVal.passwordMismatch
        missing.push(cleanLabel((b.stepThree as any).confirmPasswordLabel))
      }
    } else if (authTab === 'login') {
      if (!data.loginIdentifier?.trim()) {
        nextErrors.loginIdentifier = bVal.loginIdRequired
        missing.push(cleanLabel(b.stepThree.loginIdLabel))
      }
      if (!data.loginPassword?.trim()) {
        nextErrors.loginPassword = bVal.loginPassRequired
        missing.push(cleanLabel(b.stepThree.loginPassLabel))
      }
    }

    if (!agreedTerms) {
      nextErrors.agreedTerms = bVal.termsRequired || bVal.required
      missing.push(bStep3.termsLinkText || bVal.required)
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      setMissingFieldsList(missing)
      if (nextErrors.agreedTerms && Object.keys(nextErrors).length === 1) {
        document
          .getElementById('field-wrap-buyer-agreedTerms')
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      return
    }

    if (HAS_TURNSTILE && !turnstileToken) {
      setError(
        authCommonT.turnstileWaitMessage || authCommonT.turnstileText || ''
      )
      return
    }

    setErrors({})
    setMissingFieldsList([])
    setIsSubmitting(true)

    try {
      const cleanPhoneDigits = toEnglishDigits(data.phone || '').replace(
        /\D/g,
        ''
      )
      const fullPhone =
        validatedE164Phone ||
        (cleanPhoneDigits
          ? `+${countryCode.replace('+', '')}${cleanPhoneDigits.replace(/^0+/, '')}`
          : '')

      const res = await processBuyerStep3Action({
        mode: authTab,
        country: ACTIVE_PLATFORM_COUNTRY,
        userCountry: data.residenceCountry || ACTIVE_PLATFORM_COUNTRY,
        available_cash: Number(data.available_cash) || 0,
        max_installment: Number(data.max_installment) || 0,
        payment_plan: data.payment_plan,
        budget: Number(data.budget) || Number(data.available_cash) || 0,
        unit_types: data.unit_types,
        min_rooms: Number.parseInt(String(data.min_rooms), 10) || 0,
        delivery_status: data.delivery_status,
        preferred_areas: data.preferred_areas,
        name: data.name.trim(),
        phone: fullPhone,
        email: data.email.trim(),
        password: authTab === 'login' ? data.loginPassword : data.password,
        loginIdentifier: data.loginIdentifier,
        contactMessengers:
          data.contactMessengers && data.contactMessengers.length > 0
            ? data.contactMessengers
            : ['whatsapp'],
        ...(turnstileToken ? { turnstileToken } : {}),
      } as any)

      if (res.status === 'ok') {
        showWhatsAppSuccessScreen({
          reqId: res.unitId,
          orderRef: res.orderRef,
        })
        return
      }

      // تجديد توكن Cloudflare تلقائياً بعد أي محاولة لم تكتمل
      setTurnstileResetKey((k) => k + 1)

      if (res.status === 'email_exists_need_password') {
        setConflictState({
          type: 'email_exists',
          email: res.userEmail || data.email.trim(),
          userId: res.userId || '',
          orderRef: res.orderRef || '',
        })
        return
      }

      if (res.status === 'phone_exists_different_email') {
        setConflictState({
          type: 'phone_exists',
          userId: res.userId || '',
          orderRef: res.orderRef || '',
        })
        return
      }

      setError(res.error ?? bVal.submitFailed)
    } catch {
      setTurnstileResetKey((k) => k + 1)
      setError(bVal.submitFailed)
    } finally {
      setIsSubmitting(false)
    }
  }

  const missingPrefix =
    sellVal.missingBannerPrefix || bVal.missingBannerPrefix || ''

  const siteOrigin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://dualdealz.com'

  if (submittedOrder) {
    const areasText = submittedOrder.areas.join(dir === 'rtl' ? '، ' : ', ')
    const cleanVerifyLink = `${siteOrigin}/api/verify${submittedOrder.reqId ? `?leadId=${encodeURIComponent(submittedOrder.reqId)}` : ''}`
    const waConfirmMessage = `${bSuccess.waMsgPrefix} (${submittedOrder.orderRef}) — ${b.stepOne.availableCashLabel}: ($${submittedOrder.availableCash.toLocaleString('en-US')}) — ${b.stepOne.budgetLabel}: ($${submittedOrder.budget.toLocaleString('en-US')}) — ${b.stepTwo.areasLabelPrefix}: (${areasText}).\n${cleanVerifyLink}`

    return (
      <main
        dir={dir}
        className="min-h-screen bg-[#f6f8fc] px-4 py-10 text-[#0f1d40] sm:px-6 lg:py-16"
      >
        <div className="mx-auto max-w-2xl">
          <section className="rounded-3xl border-2 border-[#007a5a] bg-white p-5 text-center shadow-md sm:p-10">
            <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-full bg-[#eaf8f2] text-[#007a5a] shadow-xs">
              <CheckCircle2 className="size-9" />
            </div>

            <span className="inline-block rounded-full bg-[#eaf8f2] px-3.5 py-1 font-mono text-xs font-extrabold text-[#007a5a]">
              {bSuccess.orderRefPrefix} #{submittedOrder.orderRef}
            </span>

            <h1 className="mt-3 text-xl font-black text-[#0f1d40] sm:text-3xl">
              {bSuccess.title}
            </h1>

            <p className="mx-auto mt-3 max-w-lg text-xs leading-relaxed font-semibold text-slate-600 sm:text-sm">
              {bSuccess.subtitle}
            </p>

            <div className="mt-5 grid grid-cols-2 gap-3 rounded-2xl border border-slate-100 bg-[#f8faf9] p-4 text-start text-xs sm:grid-cols-3">
              <div>
                <span className="block text-[11px] text-slate-400">
                  {b.stepOne.availableCashLabel}
                </span>
                <strong className="mt-1 block text-sm font-black text-[#007a5a]">
                  <span dir="ltr" className="inline-block tabular-nums">
                    {currency}
                    {submittedOrder.availableCash.toLocaleString('en-US')}
                  </span>
                </strong>
              </div>

              <div>
                <span className="block text-[11px] text-slate-400">
                  {b.stepOne.budgetLabel}
                </span>
                <strong className="mt-1 block text-sm font-black text-[#0f1d40]">
                  <span dir="ltr" className="inline-block tabular-nums">
                    {currency}
                    {submittedOrder.budget.toLocaleString('en-US')}
                  </span>
                </strong>
              </div>

              <div className="col-span-2 sm:col-span-1">
                <span className="block text-[11px] text-slate-400">
                  {b.stepTwo.areasLabelPrefix}
                </span>
                <strong className="mt-1 block truncate text-xs font-extrabold text-[#0f1d40]">
                  📍 {areasText}
                </strong>
              </div>
            </div>

            <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <a
                href={`https://wa.me/${waPhone}?text=${encodeURIComponent(waConfirmMessage)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#25D366] px-6 text-xs font-extrabold text-white shadow-md transition hover:opacity-95 sm:w-auto sm:text-sm"
              >
                <MessageCircle className="size-4 shrink-0" />
                <span>{bSuccess.confirmWaBtn}</span>
              </a>

              <Link
                href="/account?view=buyer"
                className="inline-flex h-12 w-full items-center justify-center rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-6 text-xs font-extrabold text-white shadow-[0_8px_20px_rgba(242,140,22,0.3)] transition hover:brightness-105 sm:w-auto sm:text-sm"
              >
                {bSuccess.goToAccountBtn}
              </Link>
            </div>
          </section>
        </div>
      </main>
    )
  }

  return (
    <main
      dir={dir}
      className="min-h-screen bg-[#f6f8fc] px-3 py-8 text-[#0f1d40] sm:px-6 sm:py-12 lg:py-16"
    >
      <div className="mx-auto max-w-3xl">
        <header className="px-1 text-center">
          <h1 className="text-2xl font-black tracking-tight text-[#0f1d40] sm:text-4xl">
            {b.header.title}
          </h1>
          <p className="mx-auto mt-3 max-w-2xl text-xs leading-6 text-slate-600 sm:mt-4 sm:text-sm sm:leading-7">
            {b.header.description}
          </p>
        </header>

        {step <= 2 && (
          <>
            <div className="mt-6 flex flex-col gap-3 sm:mt-8 sm:gap-4">
              {b.header.benefits.map((rawItem, index) => {
                const item = String(rawItem)
                  .replace(/1\.25%/g, `${commPct}%`)
                  .replace(/3%/g, `${commPct}%`)
                return (
                  <div
                    key={rawItem}
                    className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-start text-xs leading-relaxed sm:items-center sm:gap-3 sm:px-5 sm:text-sm ${
                      index === 3
                        ? 'border-amber-300/80 bg-amber-50/70 font-bold text-[#0f1d40]'
                        : index === 4
                          ? 'border-slate-300 bg-slate-100/60 font-semibold text-[#0f1d40]'
                          : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <Check
                      className={`mt-0.5 size-4 shrink-0 sm:mt-0 ${
                        index === 3 ? 'text-[#e06d10]' : 'text-[#007a5a]'
                      }`}
                    />
                    <span>{item}</span>
                  </div>
                )
              })}
            </div>
            <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 text-start shadow-2xs sm:mt-8 sm:p-5">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[#0f1d40] sm:text-sm">
                <UserRound className="size-4 shrink-0 text-[#e06d10]" />
                <span>{b.header.directBuyerTitle}</span>
              </div>
              <p className="mt-1.5 text-xs leading-6 text-slate-600">
                {b.header.directBuyerDesc}
              </p>
            </div>
          </>
        )}

        <div className="mt-6 rounded-[24px] border border-slate-200/85 bg-white p-4 shadow-sm sm:p-7">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-black text-[#0f1d40] sm:text-xl">
              {b.header.stepTitles[step - 1]}
            </h2>
            <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-bold text-slate-700 sm:text-xs">
              {b.header.stepWord} {step} {b.header.ofWord} 3
            </span>
          </div>

          <div className="mt-4 flex gap-1.5 sm:mt-5">
            {[1, 2, 3].map((item) => (
              <span
                key={item}
                className={`h-1.5 flex-1 rounded-full transition-colors ${
                  item <= step
                    ? 'bg-gradient-to-r from-[#f2a516] to-[#e06d10]'
                    : 'bg-slate-200'
                }`}
              />
            ))}
          </div>

          <div className="mt-6 sm:mt-7">
            {step === 1 && (
              <BuyerStepOne data={data} update={update} errors={errors} />
            )}
            {step === 2 && (
              <BuyerStepTwo
                data={data}
                update={update}
                errors={errors}
                unitTypesList={localizedUnitTypes}
                deliveriesList={localizedDeliveries}
                areaDisplayLabels={areaDisplayLabels}
                setAreaDisplayLabels={setAreaDisplayLabels}
              />
            )}
            {step === 3 && (
              <BuyerContactStep
                data={data}
                update={update}
                errors={errors}
                countryCode={countryCode}
                setCountryCode={setCountryCode}
                passwordVisible={passwordVisible}
                setPasswordVisible={setPasswordVisible}
                loggedUser={loggedUser}
                authTab={authTab}
                setAuthTab={(tab) => {
                  setAuthTab(tab)
                  setErrors({})
                  setMissingFieldsList([])
                  setError('')
                  setTurnstileToken('')
                }}
                agreedTerms={agreedTerms}
                setAgreedTerms={(val) => {
                  setAgreedTerms(val)
                  setErrors((prev) => ({ ...prev, agreedTerms: '' }))
                  setMissingFieldsList([])
                }}
                commissionPct={commPct}
                conflictState={conflictState}
                setConflictState={setConflictState}
                turnstileResetKey={turnstileResetKey}
                onTurnstileTokenChange={setTurnstileToken}
                onSuccessRedirect={(info) => {
                  showWhatsAppSuccessScreen(info)
                }}
              />
            )}
          </div>

          <StepValidationBanner
            missingFields={missingFieldsList}
            prefixText={missingPrefix}
            dir={dir}
          />

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-xl border border-red-200 bg-red-50 p-3 text-center text-xs font-bold text-red-700 sm:text-sm"
            >
              {error}
            </div>
          )}

          {!(step === 3 && conflictState) && (
            <div className="mt-6 flex gap-2.5 sm:mt-7 sm:gap-3">
              {step > 1 && (
                <button
                  type="button"
                  data-testid="buy-back-btn"
                  onClick={() => {
                    setMissingFieldsList([])
                    setErrors({})
                    setError('')
                    setTurnstileToken('')
                    window.scrollTo({ top: 0, behavior: 'smooth' })
                    setStep((step - 1) as 1 | 2)
                  }}
                  className="h-12 rounded-full border border-slate-300 bg-white px-5 text-xs font-bold text-[#0f1d40] transition hover:bg-slate-50 sm:px-7 sm:text-sm"
                >
                  {b.actions.backBtn}
                </button>
              )}
              <button
                type="button"
                data-testid="buy-next-submit-btn"
                disabled={isSubmitting}
                onClick={
                  step === 1
                    ? nextFromOne
                    : step === 2
                      ? nextFromTwo
                      : handleFinalSubmit
                }
                className={`h-12 flex-1 rounded-full px-4 text-xs font-extrabold text-white transition active:scale-[0.98] disabled:opacity-60 sm:px-5 sm:text-sm ${
                  step === 3
                    ? 'bg-gradient-to-r from-[#f2a516] to-[#e06d10] shadow-[0_8px_20px_rgba(242,140,22,0.3)] hover:brightness-105'
                    : 'bg-[#112447] hover:bg-[#1e3a8a]'
                }`}
              >
                {isSubmitting ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="size-4 animate-spin" />
                    {b.actions.savingBtn}
                  </span>
                ) : step === 3 ? (
                  authTab === 'session' ? (
                    b.actions.confirmWithSessionBtn
                  ) : (
                    b.actions.submitBtn
                  )
                ) : (
                  b.actions.nextBtn
                )}
              </button>
            </div>
          )}
        </div>

        {step <= 2 && (
          <div className="mt-6 flex flex-col items-stretch justify-between gap-3.5 rounded-2xl border border-[#1e293b] bg-gradient-to-r from-[#112447] to-[#172554] p-4 text-white shadow-sm sm:flex-row sm:items-center sm:px-6 sm:py-4">
            <div className="flex items-center gap-3 text-start">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#25D366]/15 text-[#25D366]">
                <MessageCircle className="size-5" />
              </span>
              <span className="text-xs font-bold leading-relaxed text-white/95 sm:text-sm">
                {b.header.whatsappBarText}
              </span>
            </div>
            <a
              href={`https://wa.me/${waPhone}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-[#25D366] px-5 text-xs font-extrabold text-white shadow-xs transition active:scale-[0.98] hover:bg-[#20bd5a] sm:h-10 sm:text-sm"
            >
              <MessageCircle className="size-4 shrink-0" />
              <span>{b.header.whatsappBarBtn}</span>
            </a>
          </div>
        )}
      </div>
    </main>
  )
}

function BuyerStepOne({
  data,
  update,
  errors,
}: {
  data: BuyerFormState
  update: <K extends keyof BuyerFormState>(
    key: K,
    value: BuyerFormState[K]
  ) => void
  errors?: Record<string, string>
}) {
  const { t: dict } = useTranslation()
  const t = dict.buy.stepOne
  const currency = '$'
  const isFullCash = isFullCashPlanOption(data.payment_plan, t.paymentPlans)

  return (
    <div className="flex flex-col gap-6">
      <MoneyField
        error={errors?.available_cash}
        label={t.availableCashLabel}
        value={data.available_cash ? String(data.available_cash) : ''}
        currencySymbol={currency}
        helper={t.availableCashHelper}
        update={(val) => {
          const num = Number(val) || 0
          update('available_cash', num)
          if (isFullCash) {
            update('budget', num)
          }
        }}
      />

      <fieldset>
        <legend className="mb-3 text-start text-sm font-bold">
          <RequiredLabel>{t.paymentPlanLabel}</RequiredLabel>
        </legend>
        <div
          className={`grid gap-2 ${
            errors?.payment_plan
              ? 'rounded-xl border border-red-500 bg-red-50/20 p-2.5'
              : ''
          }`}
        >
          {t.paymentPlans.map((item) => (
            <label
              key={item}
              className={`flex cursor-pointer items-center justify-between rounded-xl border px-4 py-3 text-xs transition sm:text-sm ${
                data.payment_plan === item
                  ? 'border-[#007a5a] bg-[#eaf8f2] font-bold text-[#007a5a]'
                  : 'border-slate-200 bg-white hover:border-[#f2a516]/60'
              }`}
            >
              <span>{item}</span>
              <input
                type="radio"
                checked={data.payment_plan === item}
                onChange={() => {
                  update('payment_plan', item)
                  if (isFullCashPlanOption(item, t.paymentPlans)) {
                    update('max_installment', 0)
                    if (data.available_cash > 0 && !data.budget) {
                      update('budget', data.available_cash)
                    }
                  }
                }}
                className="accent-[#007a5a]"
              />
            </label>
          ))}
        </div>
        {errors?.payment_plan && (
          <p className="mt-1.5 text-start text-xs font-semibold text-red-600">
            {errors.payment_plan}
          </p>
        )}
      </fieldset>

      {!isFullCash && (
        <MoneyField
          error={errors?.max_installment}
          label={t.maxInstallmentLabel}
          value={data.max_installment ? String(data.max_installment) : ''}
          currencySymbol={currency}
          update={(val) => update('max_installment', Number(val) || 0)}
        />
      )}

      <MoneyField
        error={errors?.budget}
        label={t.budgetLabel}
        value={data.budget ? String(data.budget) : ''}
        currencySymbol={currency}
        helper={t.budgetHelper}
        update={(val) => update('budget', Number(val) || 0)}
      />
    </div>
  )
}

function BuyerStepTwo({
  data,
  update,
  errors,
  unitTypesList,
  deliveriesList,
  areaDisplayLabels,
  setAreaDisplayLabels,
}: {
  data: BuyerFormState
  update: <K extends keyof BuyerFormState>(
    key: K,
    value: BuyerFormState[K]
  ) => void
  errors?: Record<string, string>
  unitTypesList: string[]
  deliveriesList: string[]
  areaDisplayLabels: Record<string, string>
  setAreaDisplayLabels: React.Dispatch<
    React.SetStateAction<Record<string, string>>
  >
}) {
  const { t: dict } = useTranslation()
  const t = dict.buy.stepTwo
  const sDetails = (dict.sell?.extraLabels as Record<string, any>) || {}

  const roomQuickOptions = [1, 2, 3, 4]

  return (
    <div className="flex flex-col gap-6">
      <fieldset>
        <legend className="mb-1 text-start text-sm font-bold">
          <RequiredLabel>{t.unitTypeLabel}</RequiredLabel>
        </legend>
        <p className="mb-3 text-start text-xs text-slate-500">
          {t.unitTypeHelper}
        </p>
        <Pills
          error={errors?.unit_types}
          items={unitTypesList}
          selected={data.unit_types}
          multi
          onToggle={(item) =>
            update(
              'unit_types',
              data.unit_types.includes(item)
                ? data.unit_types.filter((tp) => tp !== item)
                : [...data.unit_types, item]
            )
          }
        />
      </fieldset>

      <div>
        <Label htmlFor="rooms" className="block text-start font-bold">
          {t.minRoomsLabel}
        </Label>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {roomQuickOptions.map((rm) => {
            const active = data.min_rooms === rm
            return (
              <button
                key={rm}
                type="button"
                onClick={() => update('min_rooms', active ? 0 : rm)}
                className={`h-11 min-w-[56px] rounded-xl border px-3 text-sm font-extrabold transition sm:min-w-[60px] sm:px-3.5 ${
                  active
                    ? 'border-[#007a5a] bg-[#eaf8f2] text-[#007a5a]'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#f2a516]/60'
                }`}
              >
                <span dir="ltr">+{rm}</span>
              </button>
            )
          })}
          <Input
            id="rooms"
            type="text"
            inputMode="numeric"
            dir="ltr"
            value={data.min_rooms || ''}
            onChange={(event) => {
              const clean = toEnglishDigits(event.target.value).replace(
                /[^0-9]/g,
                ''
              )
              update('min_rooms', Number(clean) || 0)
            }}
            className="h-11 w-24 rounded-xl text-center text-base font-bold sm:w-28"
            placeholder={t.minRoomsPlaceholder}
          />
        </div>
        <p className="mt-2 text-start text-xs text-slate-500">
          {t.minRoomsHelper}
        </p>
      </div>

      <fieldset>
        <legend className="mb-3 text-start text-sm font-bold">
          <RequiredLabel>{t.deliveryStatusLabel}</RequiredLabel>
        </legend>
        <div
          className={`grid gap-2 ${
            errors?.delivery_status
              ? 'rounded-xl border border-red-500 bg-red-50/20 p-2.5'
              : ''
          }`}
        >
          {deliveriesList.map((item) => (
            <label
              key={item}
              className={`flex cursor-pointer items-center justify-between rounded-xl border px-4 py-3 text-xs transition sm:text-sm ${
                data.delivery_status === item
                  ? 'border-[#007a5a] bg-[#eaf8f2] font-bold text-[#007a5a]'
                  : 'border-slate-200 bg-white hover:border-[#f2a516]/60'
              }`}
            >
              <span>{item}</span>
              <input
                type="radio"
                checked={data.delivery_status === item}
                onChange={() => update('delivery_status', item)}
                className="accent-[#007a5a]"
              />
            </label>
          ))}
        </div>
        {errors?.delivery_status && (
          <p className="mt-1.5 text-start text-xs font-semibold text-red-600">
            {errors.delivery_status}
          </p>
        )}
      </fieldset>

      <BuyerLocationModalPicker
        label={sDetails.georgiaLocationLabel || `${t.areasLabelPrefix} *`}
        selectedAreas={data.preferred_areas}
        areaDisplayLabels={areaDisplayLabels}
        error={errors?.preferred_areas}
        onChangeAreas={(nextIds, nextLabels) => {
          setAreaDisplayLabels(nextLabels)
          update('preferred_areas', nextIds)
        }}
      />
    </div>
  )
}

export default function BuyersPage() {
  return (
    <Suspense fallback={null}>
      <BuyersPageContent />
    </Suspense>
  )
}