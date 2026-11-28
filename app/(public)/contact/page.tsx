'use client'

import { useState, useTransition } from 'react'
import {
  Clock3,
  Mail,
  MessageCircle,
  ChevronDown,
  Loader2,
  AlertCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { CountrySelector } from '@/components/shared/country-selector'
import { TurnstileBox } from '@/components/layouts/auth-layout'
import { useTranslation } from '@/lib/i18n'
import { submitContactFormAction } from '@/actions/contact-actions'

const required = <span className="text-red-500">*</span>

export default function ContactPage() {
  const { t: dict, dir } = useTranslation()
  const t = dict.publicPages.contact as Record<string, any>

  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [countryCode, setCountryCode] = useState('995')
  const [sent, setSent] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const subjectsList: string[] = Array.isArray(t.subjects) ? t.subjects : []
  const selectedSubject = subject || subjectsList[0] || ''

  const whatsappDigits = String(t.whatsappValue || '').replace(/\D/g, '')
  const whatsappHref = whatsappDigits ? `https://wa.me/${whatsappDigits}` : undefined
  const emailHref = t.emailValue ? `mailto:${String(t.emailValue).trim()}` : undefined

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setErrorMsg(null)

    const formData = new FormData(e.currentTarget)
    formData.set('countryCode', countryCode)
    formData.set('subject', selectedSubject)

    startTransition(async () => {
      const res = await submitContactFormAction(formData)
      if (res.success) {
        setSent(true)
        setName('')
        setPhone('')
        setEmail('')
        setMessage('')
      } else {
        setErrorMsg(
          res.error ||
            (dict.serverActions as Record<string, any>)?.contact?.sendFailed ||
            t.errorSendMsg
        )
      }
    })
  }

  return (
    <div dir={dir} className="min-h-screen bg-white">
      <section className="mx-auto max-w-7xl px-5 pt-14 pb-12 text-center lg:px-8 lg:pt-16">
        <p className="text-sm font-bold text-[var(--brand-primary,#007a5a)]">
          {t.eyebrow}
        </p>
        <h1 className="mx-auto mt-4 max-w-3xl text-3xl font-extrabold leading-tight tracking-tight text-[var(--brand-navy,#0a1122)] sm:text-4xl md:text-5xl">
          {t.title}
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-sm leading-8 text-slate-500 sm:text-base">
          {t.subtitle}
        </p>
      </section>

      <section className="bg-[var(--brand-surface,#f5f6f8)] py-14 sm:py-16">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 lg:grid-cols-12 lg:px-8">
          <aside className="order-1 lg:col-span-4">
            <h2 className="mb-4 text-center text-lg font-extrabold text-[var(--brand-navy,#0a1122)] lg:text-start">
              {t.channelsTitle}
            </h2>
            <div className="flex flex-col gap-4">
              <Info
                icon={<MessageCircle />}
                title={t.whatsappTitle}
                value={t.whatsappValue}
                detail={t.whatsappDetail}
                href={whatsappHref}
                external
              />
              <Info
                icon={<Mail />}
                title={t.emailTitle}
                value={t.emailValue}
                href={emailHref}
              />
              <Info
                icon={<Clock3 />}
                title={t.hoursTitle}
                value={t.hoursValue}
                detail={t.hoursDetail}
              />
            </div>
            <p className="mt-5 rounded-2xl bg-white px-5 py-4 text-center text-xs leading-7 text-slate-500 shadow-sm sm:text-sm">
              {t.channelsFooterNote}
            </p>
          </aside>

          <div className="order-2 rounded-2xl border border-slate-200 bg-white p-6 text-start shadow-sm sm:p-8 lg:col-span-8">
            <h2 className="text-2xl font-extrabold text-[var(--brand-navy,#0a1122)]">
              {t.formTitle}
            </h2>
            <p className="mt-2 text-sm text-slate-500">{t.formSubtitle}</p>

            {sent ? (
              <div className="mt-8 rounded-2xl bg-[var(--brand-primary-light,#eaf8f2)] p-6 text-center text-sm font-bold text-[var(--brand-primary,#007a5a)]">
                {t.sentSuccessMsg}
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-7 flex flex-col gap-5">
                {errorMsg && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700 sm:text-sm">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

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
                  />
                </Field>

                <Field
                  label={
                    <>
                      {t.phoneLabel} {required}
                    </>
                  }
                >
                  <div dir="ltr" className="flex gap-2">
                    <CountrySelector
                      value={countryCode}
                      onChange={setCountryCode}
                    />
                    <Input
                      name="phone"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="flex-1 text-left"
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
                    onChange={(e) => setEmail(e.target.value)}
                    className="text-left"
                    placeholder="name@example.com"
                    disabled={isPending}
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
                      className="h-11 w-full appearance-none rounded-lg border border-slate-200 bg-white px-4 text-sm text-slate-700 outline-none focus:border-[var(--brand-primary,#007a5a)]"
                    >
                      {subjectsList.map((sub: string) => (
                        <option key={sub} value={sub}>
                          {sub}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute top-3 end-4 size-4 text-slate-400" />
                  </div>
                </Field>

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
                  />
                  <div className="text-end text-xs text-slate-400">
                    {message.length} / 4000
                  </div>
                </Field>

                <TurnstileBox />

                <Button
                  type="submit"
                  disabled={isPending}
                  className="h-12 w-full rounded-xl bg-[var(--brand-primary,#007a5a)] font-bold text-white hover:bg-[var(--brand-primary-hover,#006248)]"
                >
                  {isPending ? (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="size-4 animate-spin" />
                      <span>{t.sendingBtn || t.sendBtn}</span>
                    </span>
                  ) : (
                    t.sendBtn
                  )}
                </Button>

                <p className="text-center text-xs text-slate-400">
                  {t.privacyNote}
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
    <label className="grid gap-2 text-sm font-semibold text-[var(--brand-navy,#0a1122)]">
      <span>{label}</span>
      {children}
    </label>
  )
}

function Info({
  icon,
  title,
  value,
  detail,
  href,
  external = false,
}: {
  icon: React.ReactNode
  title: string
  value: string
  detail?: string
  href?: string
  external?: boolean
}) {
  const content = (
    <div className="flex items-center gap-4 rounded-2xl bg-white p-5 shadow-sm transition hover:shadow-md">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--brand-primary-light,#eaf8f2)] text-[var(--brand-primary,#007a5a)]">
        {icon}
      </span>
      <div className="min-w-0 flex-1 text-start">
        <p className="text-xs text-slate-400">{title}</p>
        <p
          dir="ltr"
          className="mt-1 truncate text-start font-bold text-[var(--brand-navy,#0a1122)]"
        >
          {value}
        </p>
        {detail && <p className="mt-1 text-xs text-slate-500">{detail}</p>}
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