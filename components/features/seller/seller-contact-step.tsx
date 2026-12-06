'use client'

import { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  MessageCircle,
  UserCheck,
  UserPlus,
} from 'lucide-react'
import {
  processSellerStep2Action,
  saveSellProgress,
  sendSellerRecoveryLinkAction,
  verifyExistingEmailPasswordAction,
} from '@/actions/submit-forms'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TurnstileBox } from '@/components/layouts/auth-layout'
import { CountrySelector } from '@/components/shared/country-selector'
import {
  getPhoneInputMaxLength,
  getPhonePlaceholder,
  PHONE_COUNTRY_RULES,
  sanitizePhoneInputForCountry,
  validatePhoneForCountry,
} from '@/lib/utils/phone-validation'
import { useTranslation, type LocaleCode } from '@/lib/i18n/provider'
import { getSellerFormTranslations } from './seller-i18n'
import { Field, toEnglishDigits } from './seller-shared'

const HAS_TURNSTILE = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY)

export function getPhonePlaceholderByCode(
  countryCode?: string,
  countryIso?: string
): string {
  return getPhonePlaceholder(countryIso, countryCode)
}

export function splitStoredPhoneToCodeAndLocal(rawPhone?: string | null): {
  code: string
  local: string
  iso: string
} {
  const digits = toEnglishDigits(String(rawPhone || '')).replace(/[^0-9+]/g, '')
  if (!digits) return { code: '995', local: '', iso: 'GE' }

  const withoutPlus = digits.replace(/^\+/, '')
  const sortedRules = Object.values(PHONE_COUNTRY_RULES).sort(
    (a, b) => b.dialCode.length - a.dialCode.length
  )

  for (const rule of sortedRules) {
    if (
      withoutPlus.startsWith(rule.dialCode) &&
      withoutPlus.length >= rule.dialCode.length + rule.minLength - 1
    ) {
      return {
        code: rule.dialCode,
        local: withoutPlus.slice(rule.dialCode.length).replace(/^0+/, ''),
        iso: rule.iso,
      }
    }
  }

  return {
    code: '995',
    local: withoutPlus.replace(/^0+/, ''),
    iso: 'GE',
  }
}

export function ContactSection({
  sectionRef,
  onHover,
  isRentDeal,
  loggedUser,
  onUserAuthenticated,
  authMode,
  setAuthMode,
  form,
  update,
  selected,
  toggleMulti,
  error,
  unitId,
  setUnitId,
  setOrderRef,
  fieldErrors = {},
  buildFullFormData,
}: {
  sectionRef: React.RefObject<HTMLElement | null>
  onHover: () => void
  isRentDeal: boolean
  loggedUser: {
    id: string
    name: string
    email: string
    phone: string
  } | null
  onUserAuthenticated?: (
    u: {
      id: string
      name: string
      email: string
      phone: string
    },
    createdUnitId?: string
  ) => void
  authMode: 'sivrce_default' | 'session' | 'register' | 'login'
  setAuthMode: (
    m: 'sivrce_default' | 'session' | 'register' | 'login'
  ) => void
  form: Record<string, string>
  update: (k: string, v: string) => void
  selected: Record<string, string[]>
  toggleMulti: (g: string, v: string) => void
  agreedTerms?: boolean
  setAgreedTerms?: (val: boolean) => void
  error: string
  missingFields?: string[]
  unitId?: string
  setUnitId?: (id: string) => void
  setOrderRef?: (ref: string) => void
  fieldErrors?: Record<string, string>
  buildFullFormData?: (activeUnitId?: string, activeUserId?: string) => FormData
}) {
  const { t: dict, locale } = useTranslation()
  const t = dict.sell.contactStep
  const v = dict.sell.validation
  const authCommonT = ((dict.authPages as Record<string, any>)?.common ||
    {}) as Record<string, string>
  const fT = getSellerFormTranslations(locale as LocaleCode, dict)
  const cT = fT.contactSection

  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [confirmPassword, setConfirmPassword] = useState('')
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({})
  const [stepError, setStepError] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [accountVerifiedMsg, setAccountVerifiedMsg] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetKey, setTurnstileResetKey] = useState(0)

  const [conflictState, setConflictState] = useState<
    | null
    | {
        type: 'email_exists'
        email: string
        userId: string
        unitId: string
        orderRef: string
      }
    | {
        type: 'phone_exists'
        userId: string
        unitId: string
        orderRef: string
      }
  >(null)

  const [existingPass, setExistingPass] = useState('')
  const [showExistingPass, setShowExistingPass] = useState(false)
  const [recoveryLinkSent, setRecoveryLinkSent] = useState(false)

  const activeDialCode = form.countryCode || '995'
  const activeCountryIso = form.userCountry || ''
  const dynamicPhonePlaceholder = getPhonePlaceholder(
    activeCountryIso,
    activeDialCode
  )
  const dynamicPhoneMaxLength = getPhoneInputMaxLength(
    form.phone ?? '',
    activeCountryIso,
    activeDialCode
  )

  const mergedErrors: Record<string, string> = {
    ...fieldErrors,
    ...localErrors,
  }

  const syncLoggedUserFields = (u: {
    name: string
    email: string
    phone: string
  }) => {
    if (u.name) update('name', u.name)
    if (u.email) update('email', u.email)
    if (u.phone) {
      const parsed = splitStoredPhoneToCodeAndLocal(u.phone)
      update('countryCode', parsed.code)
      update('userCountry', parsed.iso)
      update('phone', parsed.local)
    }
  }

  useEffect(() => {
    if (loggedUser) {
      if (!form.phone && loggedUser.phone) {
        syncLoggedUserFields(loggedUser)
      }
      if (authMode === 'sivrce_default') {
        setAuthMode('session')
      }
    } else if (authMode === 'sivrce_default' || authMode === 'session') {
      setAuthMode('register')
    }
  }, [loggedUser, authMode])

  useEffect(() => {
    setLocalErrors({})
    setStepError('')
    setTurnstileToken('')
  }, [locale, authMode])

  const handleCountrySelect = (code: string, iso?: string) => {
    const nextIso = iso || ''
    update('countryCode', code)
    if (nextIso) update('userCountry', nextIso)
    setLocalErrors((prev) => ({ ...prev, phone: '' }))
    const cleaned = sanitizePhoneInputForCountry(form.phone ?? '', nextIso, code)
    if (cleaned !== (form.phone ?? '')) {
      update('phone', cleaned)
    }
  }

  const handlePhoneChange = (rawVal: string) => {
    setLocalErrors((prev) => ({ ...prev, phone: '' }))
    update(
      'phone',
      sanitizePhoneInputForCountry(rawVal, activeCountryIso, activeDialCode)
    )
  }

  const renderMessengersPicker = () => (
    <div>
      <label className="mb-2 block text-start text-xs font-extrabold text-slate-600">
        {cT.messengersLabel}
      </label>
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'whatsapp', label: 'WhatsApp' },
          { id: 'viber', label: 'Viber' },
          { id: 'telegram', label: 'Telegram' },
        ].map((msgApp) => {
          const active = selected.messengers?.includes(msgApp.id)
          return (
            <button
              key={msgApp.id}
              type="button"
              onClick={() => toggleMulti('messengers', msgApp.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-extrabold transition ${
                active
                  ? 'border-[#112447] bg-[#112447] text-white shadow-2xs'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-[#f2a516] hover:bg-slate-50'
              }`}
            >
              <MessageCircle className="size-3.5" />
              <span>{msgApp.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )

  const handleVerifyOrSwitchAccount = async () => {
    setStepError('')
    setAccountVerifiedMsg('')
    const nextErrors: Record<string, string> = {}

    let validatedE164Phone = ''

    if (authMode === 'register') {
      if (!form.name?.trim()) nextErrors.name = v.required

      const phoneCheck = validatePhoneForCountry({
        rawPhone: form.phone ?? '',
        dialCode: activeDialCode,
        countryIso: activeCountryIso,
        locale,
      })
      if (!phoneCheck.valid) {
        nextErrors.phone = phoneCheck.error || v.invalidPhone
      } else {
        validatedE164Phone = phoneCheck.e164
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email ?? ''))
        nextErrors.email = v.invalidEmail
      if ((form.password?.length ?? 0) < 8)
        nextErrors.password = v.shortPassword
      if (form.password !== confirmPassword) {
        nextErrors.confirmPassword = v.passwordMismatch
      }
    } else if (authMode === 'login') {
      if (!form.loginIdentifier?.trim())
        nextErrors.loginIdentifier = v.loginIdRequired
      if (!form.loginPassword?.trim() && !form.password?.trim())
        nextErrors.loginPassword = v.loginPassRequired
    }

    if (Object.keys(nextErrors).length > 0) {
      setLocalErrors(nextErrors)
      return
    }

    if (HAS_TURNSTILE && !turnstileToken) {
      setStepError(authCommonT.turnstileWaitMessage || authCommonT.turnstileText || '')
      return
    }

    setLocalErrors({})
    setIsLoading(true)

    try {
      const fullPhone = validatedE164Phone

      const activeMessengers =
        selected.messengers && selected.messengers.length > 0
          ? selected.messengers
          : ['whatsapp']

      const res = await processSellerStep2Action({
        mode: authMode === 'login' ? 'login' : 'register',
        unitCountry: 'GE',
        userCountry: form.userCountry || 'GE',
        developer: form.developer.trim() || '',
        project: form.project.trim() || '',
        contractPrice:
          Number(
            toEnglishDigits(form.contractPrice || '').replace(/,/g, '')
          ) || 0,
        paidAmount:
          Number(toEnglishDigits(form.paidAmount || '').replace(/,/g, '')) || 0,
        marketPrice:
          Number(toEnglishDigits(form.marketPrice || '').replace(/,/g, '')) ||
          0,
        name: form.name,
        phone: fullPhone,
        email: form.email,
        password:
          authMode === 'login'
            ? form.loginPassword || form.password
            : form.password,
        loginIdentifier: form.loginIdentifier,
        existingUnitId: unitId || undefined,
        contactMessengers: activeMessengers,
        ...(turnstileToken ? { turnstileToken } : {}),
      } as any)

      if (res.status === 'ok') {
        const createdOrUpdatedUnitId = res.unitId || unitId || ''
        if (createdOrUpdatedUnitId && setUnitId) {
          setUnitId(createdOrUpdatedUnitId)
        }
        if (res.orderRef && setOrderRef) setOrderRef(res.orderRef)

        const resolvedName = res.userName || form.name
        const resolvedEmail = res.userEmail || form.email
        const resolvedPhone = res.userPhone || fullPhone

        syncLoggedUserFields({
          name: resolvedName,
          email: resolvedEmail,
          phone: resolvedPhone,
        })

        if (res.userId && createdOrUpdatedUnitId && buildFullFormData) {
          try {
            const fullDraft = buildFullFormData(
              createdOrUpdatedUnitId,
              res.userId
            )
            await saveSellProgress(fullDraft)
          } catch {}
        }

        if (res.userId && onUserAuthenticated) {
          onUserAuthenticated(
            {
              id: res.userId,
              name: resolvedName,
              email: resolvedEmail,
              phone: resolvedPhone,
            },
            createdOrUpdatedUnitId
          )
        }
        setAuthMode('session')
        setAccountVerifiedMsg(cT.accountLinkedSuccessMsg)
        return
      }

      setTurnstileResetKey((k) => k + 1)

      if (res.status === 'email_exists_need_password') {
        if (res.unitId && setUnitId) setUnitId(res.unitId)
        if (res.orderRef && setOrderRef) setOrderRef(res.orderRef)
        setRecoveryLinkSent(false)
        setExistingPass('')
        setConflictState({
          type: 'email_exists',
          email: res.userEmail || form.email || '',
          userId: res.userId || '',
          unitId: res.unitId || '',
          orderRef: res.orderRef || 'DD-VERIFY',
        })
        return
      }

      if (res.status === 'phone_exists_different_email') {
        if (res.unitId && setUnitId) setUnitId(res.unitId)
        if (res.orderRef && setOrderRef) setOrderRef(res.orderRef)
        setRecoveryLinkSent(false)
        setConflictState({
          type: 'phone_exists',
          userId: res.userId || '',
          unitId: res.unitId || '',
          orderRef: res.orderRef || 'DD-VERIFY',
        })
        return
      }

      setStepError(res.error || v.submitFailed)
    } catch {
      setTurnstileResetKey((k) => k + 1)
      setStepError(v.submitFailed)
    } finally {
      setIsLoading(false)
    }
  }

  const handleVerifyExistingEmail = async () => {
    if (!conflictState || conflictState.type !== 'email_exists') return
    if (!existingPass.trim()) {
      setStepError(v.loginPassRequired)
      return
    }
    setIsLoading(true)
    setStepError('')
    try {
      const res = await verifyExistingEmailPasswordAction({
        email: conflictState.email,
        password: existingPass,
      })
      if (!res.success || !res.user) {
        setStepError(res.error || v.loginPassRequired)
        return
      }
      if (conflictState.unitId && setUnitId) setUnitId(conflictState.unitId)
      if (conflictState.orderRef && setOrderRef)
        setOrderRef(conflictState.orderRef)

      syncLoggedUserFields(res.user)

      if (onUserAuthenticated) {
        onUserAuthenticated(res.user, conflictState.unitId)
      }
      setConflictState(null)
      setAuthMode('session')
      setAccountVerifiedMsg(cT.loggedInSyncedSuccessMsg)
    } finally {
      setIsLoading(false)
    }
  }

  const handleSendRecoveryEmail = async () => {
    if (!conflictState) return
    setIsLoading(true)
    setStepError('')
    try {
      const res = await sendSellerRecoveryLinkAction({
        userId: conflictState.userId,
        email:
          conflictState.type === 'email_exists'
            ? conflictState.email
            : undefined,
        unitId: conflictState.unitId,
      })
      if (res.success) {
        setRecoveryLinkSent(true)
      } else {
        setStepError(res.error || v.submitFailed)
      }
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <section
      ref={sectionRef}
      onMouseEnter={onHover}
      className="scroll-mt-32 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-2xs sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-black text-[#0f1d40]">{cT.title}</h2>
          <p className="mt-1 text-xs text-slate-500">
            {isRentDeal ? cT.subtitleRent : cT.subtitleExit}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full bg-red-50 px-3 py-1 text-[11px] font-extrabold text-red-600">
            {fT.requiredBadge}
          </span>
          {loggedUser && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eaf8f2] px-3 py-1 text-xs font-extrabold text-[#007a5a]">
              <CheckCircle2 className="size-3.5" />
              <span>
                {t.connectedBadge} ({loggedUser.name.split(' ')[0]})
              </span>
            </span>
          )}
        </div>
      </div>

      {conflictState?.type === 'email_exists' && (
        <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/40 p-5 text-start">
          <h3 className="text-base font-extrabold text-[#0f1d40]">
            {t.emailExistsTitle}
          </h3>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            {t.emailExistsDesc}{' '}
            <strong className="font-mono text-[#0f1d40]">
              {conflictState.email}
            </strong>
          </p>
          <div className="mt-4">
            <Label className="mb-1.5 block text-start text-xs font-bold">
              {t.yourPasswordLabel}
            </Label>
            <div className="relative">
              <Input
                type={showExistingPass ? 'text' : 'password'}
                dir="ltr"
                value={existingPass}
                onChange={(e) => setExistingPass(e.target.value)}
                className="h-11 rounded-xl bg-white pr-4 pl-16 text-left placeholder:text-[11px] placeholder:font-normal placeholder:text-slate-300 focus:border-[#f2a516] focus-visible:ring-[#f2a516]/25"
              />
              <button
                type="button"
                onClick={() => setShowExistingPass(!showExistingPass)}
                className="absolute top-1/2 left-3 -translate-y-1/2 text-xs font-bold text-[#2563eb]"
              >
                {showExistingPass ? t.hidePass : t.showPass}
              </button>
            </div>
          </div>
          {stepError && (
            <p className="mt-2 text-xs font-bold text-red-600">{stepError}</p>
          )}
          {recoveryLinkSent && (
            <p className="mt-2 text-xs font-bold text-[#007a5a]">
              {t.recoverySentNote}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={isLoading}
              onClick={handleVerifyExistingEmail}
              className="h-10 rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-5 text-xs font-extrabold text-white shadow-xs hover:brightness-105"
            >
              {isLoading ? t.loggingInBtn : t.loginToAccountBtn}
            </Button>
            <button
              type="button"
              onClick={handleSendRecoveryEmail}
              className="text-xs font-bold text-[#2563eb] hover:underline"
            >
              {t.forgotPassBtn}
            </button>
            <button
              type="button"
              onClick={() => setConflictState(null)}
              className="text-xs font-semibold text-slate-500 hover:underline"
            >
              {t.editDataBtn}
            </button>
          </div>
        </div>
      )}

      {conflictState?.type === 'phone_exists' && (
        <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/40 p-5 text-start">
          <h3 className="text-base font-extrabold text-[#0f1d40]">
            {t.phoneExistsTitle}
          </h3>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            {t.phoneExistsDesc1}{' '}
            <strong className="font-mono">{conflictState.orderRef}</strong>{' '}
            {t.phoneExistsDesc2}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {!recoveryLinkSent ? (
              <Button
                type="button"
                disabled={isLoading}
                onClick={handleSendRecoveryEmail}
                className="h-10 rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-5 text-xs font-extrabold text-white shadow-xs hover:brightness-105"
              >
                {isLoading ? t.sendingLinkBtn : t.sendRecoveryBtn}
              </Button>
            ) : (
              <p className="text-xs font-bold text-[#007a5a]">
                {t.phoneRecoverySentNote}
              </p>
            )}
            <button
              type="button"
              onClick={() => setConflictState(null)}
              className="text-xs font-semibold text-slate-500 hover:underline"
            >
              {t.useAnotherPhoneBtn}
            </button>
          </div>
        </div>
      )}

      {!conflictState &&
        loggedUser &&
        (authMode === 'session' || authMode === 'sivrce_default') && (
          <div className="mt-5 space-y-5">
            <div className="rounded-2xl border border-emerald-200/80 bg-[#eaf8f2]/70 p-4 text-start">
              <p className="text-xs font-bold text-[#007a5a]">
                {t.welcomeUser} {loggedUser.name} — {t.sessionAutoLinkDesc}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div id="field-wrap-name">
                <Field
                  error={mergedErrors.name}
                  label={t.nameLabel}
                  id="name"
                  placeholder={cT.namePlaceholder}
                  value={form.name}
                  update={(val) => update('name', val)}
                />
              </div>

              <div id="field-wrap-phone" className="flex flex-col gap-2">
                <Label htmlFor="phone" className="text-start">
                  {t.phoneLabel}
                </Label>
                <div dir="ltr" className="flex items-center gap-2">
                  <CountrySelector
                    value={activeDialCode}
                    onChange={handleCountrySelect}
                  />
                  <Input
                    id="phone"
                    dir="ltr"
                    type="tel"
                    inputMode="tel"
                    maxLength={dynamicPhoneMaxLength}
                    placeholder={dynamicPhonePlaceholder}
                    value={form.phone ?? ''}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    className={`h-12 flex-1 rounded-xl px-3 text-left font-bold placeholder:text-[11px] placeholder:font-normal placeholder:text-slate-300 focus:border-[#f2a516] focus-visible:ring-[#f2a516]/25 ${
                      mergedErrors.phone
                        ? 'border-2 border-red-500 bg-red-50/20'
                        : ''
                    }`}
                  />
                </div>
                {mergedErrors.phone && (
                  <p className="text-start text-xs font-semibold text-red-600">
                    {mergedErrors.phone}
                  </p>
                )}
              </div>
            </div>

            {renderMessengersPicker()}
          </div>
        )}

      {!conflictState &&
        (authMode === 'register' || (!loggedUser && authMode !== 'login')) && (
          <div className="mt-5 space-y-5 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-5">
            <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
              <div className="flex items-center gap-2">
                <UserPlus className="size-4 text-[#e06d10]" />
                <h3 className="text-sm font-black text-[#0f1d40]">
                  {t.tabNewRegister}
                </h3>
              </div>
              {loggedUser && (
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('session')
                    syncLoggedUserFields(loggedUser)
                  }}
                  className="text-xs font-bold text-[#2563eb] hover:underline"
                >
                  {cT.backToCurrentAccountBtn}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div id="field-wrap-name">
                <Field
                  error={mergedErrors.name}
                  label={t.nameLabel}
                  id="name"
                  placeholder={cT.namePlaceholder}
                  value={form.name}
                  update={(value) => update('name', value)}
                />
              </div>

              <div id="field-wrap-phone" className="flex flex-col gap-2">
                <Label htmlFor="phone-reg" className="text-start">
                  {t.phoneLabel}
                </Label>
                <div dir="ltr" className="flex items-center gap-2">
                  <CountrySelector
                    value={activeDialCode}
                    onChange={handleCountrySelect}
                  />
                  <Input
                    id="phone-reg"
                    dir="ltr"
                    type="tel"
                    inputMode="tel"
                    maxLength={dynamicPhoneMaxLength}
                    placeholder={dynamicPhonePlaceholder}
                    value={form.phone ?? ''}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    className={`h-12 flex-1 rounded-xl bg-white px-3 text-left font-bold placeholder:text-[11px] placeholder:font-normal placeholder:text-slate-300 focus:border-[#f2a516] focus-visible:ring-[#f2a516]/25 ${
                      mergedErrors.phone
                        ? 'border-2 border-red-500 bg-red-50/20'
                        : ''
                    }`}
                  />
                </div>
                {mergedErrors.phone && (
                  <p className="text-start text-xs font-semibold text-red-600">
                    {mergedErrors.phone}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div id="field-wrap-email">
                <Field
                  error={mergedErrors.email}
                  label={t.emailLabel}
                  id="email"
                  type="email"
                  placeholder="name@example.com"
                  value={form.email}
                  update={(value) => update('email', value)}
                />
              </div>

              <div id="field-wrap-password" className="flex flex-col gap-2">
                <Label htmlFor="password" className="text-start">
                  {t.passwordLabel} <span className="ms-1 text-red-500">*</span>
                </Label>
                <div className="relative w-full">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    value={form.password ?? ''}
                    onChange={(e) => update('password', e.target.value)}
                    className={`h-12 w-full rounded-xl border-slate-200 bg-white pr-12 pl-4 text-left placeholder:text-[11px] placeholder:font-normal placeholder:text-slate-300 focus:border-[#f2a516] focus-visible:ring-[#f2a516]/25 ${
                      mergedErrors.password
                        ? 'border-2 border-red-500 bg-red-50/20'
                        : ''
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-500 hover:text-[#0f1d40]"
                  >
                    {showPassword ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
                {mergedErrors.password && (
                  <p className="text-start text-xs font-semibold text-red-600">
                    {mergedErrors.password}
                  </p>
                )}
                <span className="text-start text-[11px] font-semibold text-[#007a5a]">
                  {t.passwordHelper}
                </span>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="confirmPassword" className="text-start">
                  {cT.confirmPasswordLabel}{' '}
                  <span className="ms-1 text-red-500">*</span>
                </Label>
                <div className="relative w-full">
                  <Input
                    id="confirmPassword"
                    type={showConfirmPassword ? 'text' : 'password'}
                    dir="ltr"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value)
                      setLocalErrors((prev) => ({
                        ...prev,
                        confirmPassword: '',
                      }))
                    }}
                    className={`h-12 w-full rounded-xl border-slate-200 bg-white pr-12 pl-4 text-left placeholder:text-[11px] placeholder:font-normal placeholder:text-slate-300 focus:border-[#f2a516] focus-visible:ring-[#f2a516]/25 ${
                      mergedErrors.confirmPassword
                        ? 'border-2 border-red-500 bg-red-50/20'
                        : ''
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-500 hover:text-[#0f1d40]"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
                {mergedErrors.confirmPassword && (
                  <p className="text-start text-xs font-semibold text-red-600">
                    {mergedErrors.confirmPassword}
                  </p>
                )}
              </div>
            </div>

            {renderMessengersPicker()}

            <TurnstileBox
              resetKey={turnstileResetKey}
              onTokenChange={setTurnstileToken}
            />

            <Button
              type="button"
              disabled={isLoading}
              onClick={handleVerifyOrSwitchAccount}
              className="h-11 w-full rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] text-xs font-extrabold text-white shadow-[0_8px_20px_rgba(242,140,22,0.28)] hover:brightness-105 sm:text-sm"
            >
              {isLoading ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="size-4 animate-spin" />
                  {t.savingBtn}
                </span>
              ) : (
                cT.createAccountLinkBtn
              )}
            </Button>
          </div>
        )}

      {!conflictState && authMode === 'login' && (
        <div className="mt-5 space-y-5 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-5">
          <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
            <div className="flex items-center gap-2">
              <LogIn className="size-4 text-[#2563eb]" />
              <h3 className="text-sm font-black text-[#0f1d40]">
                {t.tabExistingLogin}
              </h3>
            </div>
            {loggedUser && (
              <button
                type="button"
                onClick={() => {
                  setAuthMode('session')
                  syncLoggedUserFields(loggedUser)
                }}
                className="text-xs font-bold text-[#2563eb] hover:underline"
              >
                {cT.backToCurrentAccountBtn}
              </button>
            )}
          </div>

          <p className="text-start text-xs font-semibold text-slate-600">
            {t.loginBoxDesc}
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div id="field-wrap-loginIdentifier">
              <Field
                error={mergedErrors.loginIdentifier}
                label={t.loginIdLabel}
                id="loginIdentifier"
                value={form.loginIdentifier}
                update={(value) => update('loginIdentifier', value)}
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="loginPassword" className="text-start">
                {t.loginPassLabel}
              </Label>
              <div className="relative w-full">
                <Input
                  id="loginPassword"
                  type={showPassword ? 'text' : 'password'}
                  dir="ltr"
                  value={form.loginPassword ?? form.password ?? ''}
                  onChange={(e) => {
                    update('loginPassword', e.target.value)
                    update('password', e.target.value)
                  }}
                  className={`h-12 w-full rounded-xl border-slate-200 bg-white pr-12 pl-4 text-left placeholder:text-[11px] placeholder:font-normal placeholder:text-slate-300 focus:border-[#f2a516] focus-visible:ring-[#f2a516]/25 ${
                    mergedErrors.loginPassword
                      ? 'border-2 border-red-500 bg-red-50/20'
                      : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-500 hover:text-[#0f1d40]"
                >
                  {showPassword ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
              {mergedErrors.loginPassword && (
                <p className="text-start text-xs font-semibold text-red-600">
                  {mergedErrors.loginPassword}
                </p>
              )}
            </div>
          </div>

          {renderMessengersPicker()}

          <TurnstileBox
            resetKey={turnstileResetKey}
            onTokenChange={setTurnstileToken}
          />

          <Button
            type="button"
            disabled={isLoading}
            onClick={handleVerifyOrSwitchAccount}
            className="h-11 w-full rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] text-xs font-extrabold text-white shadow-[0_8px_20px_rgba(242,140,22,0.28)] hover:brightness-105 sm:text-sm"
          >
            {isLoading ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" />
                {t.savingBtn}
              </span>
            ) : (
              cT.signInSyncPhoneBtn
            )}
          </Button>
        </div>
      )}

      <div className="mt-5 rounded-2xl border border-slate-200/90 bg-[#f8fafc] p-3.5">
        <p className="mb-2.5 text-start text-[11px] font-extrabold text-slate-500">
          {cT.accountOptionsTitle}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {loggedUser && (
            <button
              type="button"
              onClick={() => {
                setAuthMode('session')
                syncLoggedUserFields(loggedUser)
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-extrabold transition ${
                authMode === 'session' || authMode === 'sivrce_default'
                  ? 'border-[#007a5a] bg-[#eaf8f2] text-[#007a5a]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <UserCheck className="size-3.5" />
              <span>
                {t.tabCurrentSession} ({loggedUser.name.split(' ')[0]})
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setAuthMode('register')}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-extrabold transition ${
              authMode === 'register' || (!loggedUser && authMode !== 'login')
                ? 'border-[#112447] bg-[#112447] text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <UserPlus className="size-3.5" />
            <span>{t.tabNewRegister}</span>
          </button>

          <button
            type="button"
            onClick={() => setAuthMode('login')}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-extrabold transition ${
              authMode === 'login'
                ? 'border-[#112447] bg-[#112447] text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <LogIn className="size-3.5" />
            <span>
              {loggedUser ? cT.signInAnotherAccountBtn : t.tabExistingLogin}
            </span>
          </button>
        </div>
      </div>

      {accountVerifiedMsg && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-[#eaf8f2] px-4 py-3 text-xs font-extrabold text-[#007a5a]">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{accountVerifiedMsg}</span>
        </div>
      )}

      {(stepError || error) && (
        <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-red-300 bg-red-50 p-4 text-start text-xs text-red-800">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
          <strong className="block font-extrabold">{stepError || error}</strong>
        </div>
      )}
    </section>
  )
}

export const ContactStep = ContactSection