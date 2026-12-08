'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Clock3,
  HelpCircle,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { CountrySelector } from '@/components/shared/country-selector'
import { TurnstileWidget } from '@/components/shared/turnstile-widget'
import { useTranslation } from '@/lib/i18n/provider'
import {
  getContactPrefillProfileAction,
  submitContactFormAction,
} from '@/actions/contact-actions'

const required = <span className="text-red-500">*</span>
const HAS_TURNSTILE = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY)

const KNOWN_DIAL_CODES = [
  '995',
  '971',
  '966',
  '965',
  '974',
  '973',
  '968',
  '962',
  '961',
  '964',
  '970',
  '972',
  '994',
  '374',
  '380',
  '375',
  '212',
  '213',
  '216',
  '218',
  '249',
  '967',
  '963',
  '20',
  '90',
  '44',
  '49',
  '33',
  '39',
  '34',
  '31',
  '41',
  '43',
  '48',
  '91',
  '7',
  '1',
]

function splitPhoneWithDialCode(rawPhone: string): {
  countryCode: string
  localPhone: string
} {
  const trimmed = rawPhone.trim()
  if (!trimmed) return { countryCode: '995', localPhone: '' }

  let digits = trimmed.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)

  if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
    for (const code of KNOWN_DIAL_CODES) {
      if (digits.startsWith(code) && digits.length > code.length + 5) {
        return {
          countryCode: code,
          localPhone: digits.slice(code.length),
        }
      }
    }
  }

  for (const code of KNOWN_DIAL_CODES) {
    if (
      code.length >= 2 &&
      digits.startsWith(code) &&
      digits.length >= code.length + 8
    ) {
      return {
        countryCode: code,
        localPhone: digits.slice(code.length),
      }
    }
  }

  return {
    countryCode: '995',
    localPhone: digits.replace(/^0+/, ''),
  }
}

export default function ContactPage() {
  const { t: dict, dir, isRtl, siteSettings, hasSession } = useTranslation()
  const t = dict.publicPages.contact as Record<string, any>
  const authCommonT = ((dict.authPages as Record<string, any>)?.common ||
    {}) as Record<string, string>

  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [countryCode, setCountryCode] = useState('995')
  const [sent, setSent] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetKey, setTurnstileResetKey] = useState(0)
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    if (!hasSession) return
    let active = true

    getContactPrefillProfileAction()
      .then((profile) => {
        if (!active || !profile?.isLoggedIn) return
        if (profile.name) {
          setName((prev) => prev || profile.name)
        }
        if (profile.email) {
          setEmail((prev) => prev || profile.email)
        }
        if (profile.phone) {
          const parsed = splitPhoneWithDialCode(profile.phone)
          setPhone((prev) => {
            if (prev) return prev
            setCountryCode(parsed.countryCode)
            return parsed.localPhone
          })
        }
      })
      .catch(() => {})

    return () => {
      active = false
    }
  }, [hasSession])

  const subjectsList: string[] = Array.isArray(t.subjects) ? t.subjects : []
  const selectedSubject = subject || subjectsList[0] || ''

  const activeWhatsapp = String(
    siteSettings?.whatsappNumber || t.whatsappValue || dict.footer?.phone || ''
  ).trim()
  const rawSupportEmail = String(siteSettings?.supportEmail || '').trim()
  const activeEmail =
    rawSupportEmail && !rawSupportEmail.toLowerCase().includes('aqarexit')
      ? rawSupportEmail
      : String(
          t.emailValue || dict.footer?.email || 'info@dualdealz.com'
        ).trim()

  const whatsappDigits = activeWhatsapp.replace(/\D/g, '')
  const whatsappHref = whatsappDigits
    ? `https://wa.me/${whatsappDigits}`
    : undefined
  const emailHref = activeEmail ? `mailto:${activeEmail}` : undefined

  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setErrorMsg(null)

    if (!phone.trim() && !email.trim()) {
      setErrorMsg(t.contactMethodRequiredError)
      return
    }

    const formData = new FormData(e.currentTarget)
    const token =
      turnstileToken ||
      String(formData.get('cf_turnstile_response') || '').trim()

    if (HAS_TURNSTILE && !token) {
      setErrorMsg(
        authCommonT.turnstileWaitMessage || authCommonT.turnstileText || ''
      )
      return
    }

    formData.set('countryCode', countryCode)
    formData.set('subject', selectedSubject)
    if (token) {
      formData.set('cf_turnstile_response', token)
    }

    startTransition(async () => {
      try {
        const res = await submitContactFormAction(formData)
        if (res.success) {
          setSent(true)
          setMessage('')
          setTurnstileToken('')
          if (!hasSession) {
            setName('')
            setPhone('')
            setEmail('')
          }
        } else {
          setErrorMsg(
            res.error ||
              (dict.serverActions as Record<string, any>)?.contact?.sendFailed ||
              t.errorSendMsg
          )
          setTurnstileResetKey((k) => k + 1)
        }
      } catch {
        setErrorMsg(
          (dict.serverActions as Record<string, any>)?.contact?.sendFailed ||
            t.errorSendMsg
        )
        setTurnstileResetKey((k) => k + 1)
      }
    })
  }

  return (
    <div dir={dir} className="min-h-screen bg-[#f6f8fc] text-[#0f1d40]">
      {/* Hero Banner */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#112447] via-[#172554] to-[#0f1d40] text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 end-1/4 size-80 rounded-full bg-[#2ee59d]/12 blur-[100px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 start-1/4 size-80 rounded-full bg-[#f2a516]/15 blur-[100px]"
        />

        <div className="relative z-10 mx-auto max-w-5xl px-5 pt-14 pb-20 text-center sm:px-6 lg:px-8 lg:pt-20 lg:pb-24">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#f2a516]/40 bg-white/10 px-4 py-1.5 text-xs font-extrabold text-[#fde68a] backdrop-blur-md">
            <Sparkles className="size-3.5 shrink-0 text-[#f2a516]" />
            <span>{t.eyebrow}</span>
          </span>

          <h1 className="mx-auto mt-5 max-w-3xl text-3xl font-extrabold leading-[1.3] tracking-tight sm:text-4xl md:text-5xl">
            {t.title}
          </h1>

          <p className="mx-auto mt-4 max-w-2xl text-sm leading-8 text-blue-100/85 sm:text-base">
            {t.subtitle}
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5 text-xs font-semibold text-blue-100">
            {t.trustBadge1 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 backdrop-blur-xs">
                <ShieldCheck className="size-3.5 text-[#f2a516]" />
                <span>{t.trustBadge1}</span>
              </span>
            )}
            {t.trustBadge2 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 backdrop-blur-xs">
                <MapPin className="size-3.5 text-[#f2a516]" />
                <span>{t.trustBadge2}</span>
              </span>
            )}
            {t.trustBadge3 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 backdrop-blur-xs">
                <Clock3 className="size-3.5 text-[#f2a516]" />
                <span>{t.trustBadge3}</span>
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Main Content */}
      <section className="relative z-10 mx-auto -mt-10 max-w-6xl px-5 pb-16 sm:px-6 lg:px-8 lg:pb-20">
        <div className="grid gap-7 lg:grid-cols-12">
          {/* Contact Channels Sidebar */}
          <aside className="order-2 flex flex-col gap-4 lg:order-1 lg:col-span-5">
            <div className="rounded-[24px] border border-slate-200/80 bg-white p-6 shadow-sm sm:p-7">
              <h2 className="text-start text-lg font-extrabold text-[#0f1d40]">
                {t.channelsTitle}
              </h2>

              <div className="mt-5 flex flex-col gap-3.5">
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noreferrer"
                  className="group flex items-start gap-4 rounded-2xl border border-emerald-200/90 bg-gradient-to-br from-[#eaf8f2] to-white p-4 text-start transition hover:border-[#007a5a] hover:shadow-md"
                >
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#007a5a] text-white shadow-xs transition group-hover:scale-105">
                    <MessageCircle className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#007a5a]">
                      {t.whatsappTitle}
                    </p>
                    <p className="mt-1 truncate text-base font-extrabold text-[#0f1d40]">
                      <span dir="ltr" className="inline-block">
                        {activeWhatsapp}
                      </span>
                    </p>
                    {t.whatsappDetail && (
                      <p className="mt-1 text-xs text-slate-500">
                        {t.whatsappDetail}
                      </p>
                    )}
                    {t.whatsappCta && (
                      <span className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-extrabold text-[#007a5a] group-hover:underline">
                        <span>{t.whatsappCta}</span>
                        <ArrowIcon className="size-3.5" />
                      </span>
                    )}
                  </div>
                </a>

                <InfoCard
                  icon={<Mail className="size-5" />}
                  title={t.emailTitle}
                  value={activeEmail}
                  detail={t.emailDetail}
                  href={emailHref}
                  ltrValue
                />

                <InfoCard
                  icon={<Clock3 className="size-5" />}
                  title={t.hoursTitle}
                  value={t.hoursValue}
                  detail={t.hoursDetail}
                />

                {t.locationValue && (
                  <InfoCard
                    icon={<MapPin className="size-5" />}
                    title={t.locationTitle}
                    value={t.locationValue}
                    detail={t.locationDetail}
                  />
                )}
              </div>

              {t.channelsFooterNote && (
                <p className="mt-5 rounded-xl border border-slate-100 bg-slate-50 px-4 py-3 text-start text-xs leading-6 text-slate-500">
                  {t.channelsFooterNote}
                </p>
              )}
            </div>

            {/* Helpful Quick Links Card */}
            <div className="rounded-[24px] border border-slate-200/80 bg-white p-6 text-start shadow-sm">
              <div className="flex items-center gap-2 text-sm font-extrabold text-[#0f1d40]">
                <HelpCircle className="size-4 text-[#e06d10]" />
                <span>{t.quickLinksTitle}</span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <Link
                  href="/faq"
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50/70 px-3 text-xs font-bold text-[#0f1d40] transition hover:border-[#f2a516] hover:bg-amber-50/50 hover:text-[#0f1d40]"
                >
                  {t.faqLinkLabel}
                </Link>
                <Link
                  href="/how-it-works"
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50/70 px-3 text-xs font-bold text-[#0f1d40] transition hover:border-[#f2a516] hover:bg-amber-50/50 hover:text-[#0f1d40]"
                >
                  {t.howItWorksLinkLabel}
                </Link>
              </div>
            </div>
          </aside>

          {/* Contact Form Card */}
          <div className="order-1 rounded-[24px] border border-slate-200/80 bg-white p-6 text-start shadow-sm sm:p-9 lg:order-2 lg:col-span-7">
            <div className="flex items-start gap-3.5 border-b border-slate-100 pb-6">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-[#e06d10]">
                <Send className="size-5" />
              </span>
              <div>
                <h2 className="text-xl font-extrabold text-[#0f1d40] sm:text-2xl">
                  {t.formTitle}
                </h2>
                <p className="mt-1.5 text-xs leading-6 text-slate-500 sm:text-sm">
                  {t.formSubtitle}
                </p>
              </div>
            </div>

            {sent ? (
              <div className="mt-8 rounded-2xl border border-emerald-200 bg-[#eaf8f2]/80 p-7 text-center">
                <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-[#007a5a] text-white shadow-sm">
                  <CheckCircle2 className="size-7" />
                </span>
                <h3 className="mt-4 text-lg font-extrabold text-[#0f1d40]">
                  {t.sentSuccessTitle || t.sentSuccessMsg}
                </h3>
                <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-slate-600">
                  {t.sentSuccessMsg}
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setSent(false)
                      setTurnstileToken('')
                      setTurnstileResetKey(0)
                    }}
                    className="h-10 rounded-full border-slate-300 px-5 text-xs font-bold"
                  >
                    {t.sendAnotherBtn}
                  </Button>
                  <Link
                    href="/opportunities"
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-5 text-xs font-bold text-white shadow-xs transition hover:brightness-105"
                  >
                    <span>{t.browseOppsBtn}</span>
                    <ArrowIcon className="size-3.5" />
                  </Link>
                </div>
              </div>
            ) : (
              <form
                onSubmit={handleSubmit}
                className="mt-6 flex flex-col gap-5"
              >
                {errorMsg && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700 sm:text-sm">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <Field
                    label={
                      <>
                        {t.nameLabel} {required}
                      </>
                    }
                  >
                    <Input
                      name="name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t.namePlaceholder}
                      disabled={isPending}
                      className="h-11 rounded-xl border-slate-200 bg-slate-50/40 focus:border-[#f2a516] focus:bg-white focus-visible:ring-[#f2a516]/25"
                    />
                  </Field>

                  <Field
                    label={
                      <>
                        {t.subjectLabel} {required}
                      </>
                    }
                  >
                    <div className="relative">
                      <select
                        name="subject"
                        value={selectedSubject}
                        onChange={(e) => setSubject(e.target.value)}
                        disabled={isPending}
                        className="h-11 w-full appearance-none rounded-xl border border-slate-200 bg-slate-50/40 px-4 pe-10 text-sm text-slate-700 outline-none transition focus:border-[#f2a516] focus:bg-white focus:ring-2 focus:ring-[#f2a516]/25"
                      >
                        {subjectsList.map((sub: string) => (
                          <option key={sub} value={sub}>
                            {sub}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute top-3.5 end-3.5 size-4 text-slate-400" />
                    </div>
                  </Field>
                </div>

                <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4 sm:p-5">
                  <p className="text-xs font-extrabold text-slate-600">
                    {t.contactMethodGroupTitle} {required}
                  </p>

                  <Field label={t.phoneLabel}>
                    <div dir="ltr" className="flex gap-2">
                      <CountrySelector
                        value={countryCode}
                        onChange={setCountryCode}
                        heightClass="h-11"
                      />
                      <Input
                        name="phone"
                        value={phone}
                        onChange={(e) => {
                          setPhone(e.target.value)
                          if (errorMsg) setErrorMsg(null)
                        }}
                        className="h-11 flex-1 rounded-xl border-slate-200 bg-white text-left focus:border-[#f2a516] focus-visible:ring-[#f2a516]/25"
                        type="tel"
                        dir="ltr"
                        placeholder={t.phonePlaceholder}
                        disabled={isPending}
                      />
                    </div>
                  </Field>

                  <Field label={t.emailLabel}>
                    <Input
                      name="email"
                      type="email"
                      dir="ltr"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value)
                        if (errorMsg) setErrorMsg(null)
                      }}
                      className="h-11 rounded-xl border-slate-200 bg-white text-left focus:border-[#f2a516] focus-visible:ring-[#f2a516]/25"
                      placeholder="name@example.com"
                      disabled={isPending}
                    />
                  </Field>
                </div>

                <Field
                  label={
                    <>
                      {t.messageLabel} {required}
                    </>
                  }
                >
                  <Textarea
                    name="message"
                    required
                    rows={5}
                    maxLength={4000}
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    placeholder={t.messagePlaceholder}
                    disabled={isPending}
                    className="rounded-xl border-slate-200 bg-slate-50/40 focus:border-[#f2a516] focus:bg-white focus-visible:ring-[#f2a516]/25"
                  />
                  <div className="text-end text-xs text-slate-400">
                    <span dir="ltr" className="inline-block tabular-nums">
                      {message.length} / 4000
                    </span>
                  </div>
                </Field>

                <TurnstileWidget
                  resetKey={turnstileResetKey}
                  onTokenChange={setTurnstileToken}
                />

                <Button
                  type="submit"
                  disabled={isPending}
                  className="h-12 w-full rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] text-sm font-extrabold text-white shadow-[0_8px_20px_rgba(242,140,22,0.3)] transition hover:brightness-105"
                >
                  {isPending ? (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="size-4 animate-spin" />
                      <span>{t.sendingBtn || t.sendBtn}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-2">
                      <Send className="size-4" />
                      <span>{t.sendBtn}</span>
                    </span>
                  )}
                </Button>

                <p className="flex items-center justify-center gap-1.5 text-center text-xs text-slate-400">
                  <ShieldCheck className="size-3.5 shrink-0 text-[#007a5a]" />
                  <span>{t.privacyNote}</span>
                </p>
              </form>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}

function Field({
  label,
  children,
}: {
  label: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <label className="grid gap-2 text-sm font-semibold text-[#0f1d40]">
      <span>{label}</span>
      {children}
    </label>
  )
}

function InfoCard({
  icon,
  title,
  value,
  detail,
  href,
  external = false,
  ltrValue = false,
}: {
  icon: React.ReactNode
  title: string
  value: string
  detail?: string
  href?: string
  external?: boolean
  ltrValue?: boolean
}) {
  const content = (
    <div className="flex items-start gap-3.5 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4 text-start transition hover:border-amber-300/80 hover:bg-white hover:shadow-xs">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-[#e06d10]">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-slate-400">{title}</p>
        <p className="mt-1 truncate text-sm font-extrabold text-[#0f1d40]">
          {ltrValue ? (
            <span dir="ltr" className="inline-block">
              {value}
            </span>
          ) : (
            value
          )}
        </p>
        {detail && <p className="mt-0.5 text-xs text-slate-500">{detail}</p>}
      </div>
    </div>
  )

  if (href) {
    return (
      <a
        href={href}
        target={external ? '_blank' : undefined}
        rel={external ? 'noreferrer' : undefined}
        className="block"
      >
        {content}
      </a>
    )
  }

  return content
}