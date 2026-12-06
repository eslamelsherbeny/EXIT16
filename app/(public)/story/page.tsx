import Link from 'next/link'
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Check,
  Handshake,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { getServerI18n } from '@/lib/i18n/server-dictionary'

export const dynamic = 'force-dynamic'

const PILLAR_ICONS = [Sparkles, BadgeCheck, Handshake, ShieldCheck]

export default async function StoryPage() {
  const { dict, dir, isRtl } = await getServerI18n()
  const t = (dict.storyPage || {}) as Record<string, any>

  const pillars: Array<{ title: string; text: string }> = Array.isArray(
    t.standForItems
  )
    ? t.standForItems
    : (t.standards || []).map((item: string) => ({ title: item, text: '' }))

  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight

  return (
    <div dir={dir} className="min-h-screen bg-[#f6f8fc] text-[#0f1d40]">
      {/* Hero Section بهوية DualDealz */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#112447] via-[#172554] to-[#0f1d40] text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 end-1/4 size-80 rounded-full bg-[#f2a516]/15 blur-[100px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 start-1/4 size-80 rounded-full bg-[#2563eb]/15 blur-[100px]"
        />

        <div className="relative z-10 mx-auto max-w-5xl px-5 py-16 text-center sm:px-6 lg:px-8 lg:py-24">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#f2a516]/40 bg-white/10 px-4 py-1.5 text-xs font-extrabold text-[#fde68a] backdrop-blur-md">
            <ShieldCheck className="size-3.5 shrink-0 text-[#f2a516]" />
            <span>{t.heroEyebrow}</span>
          </span>

          <h1 className="mx-auto mt-6 max-w-3xl text-3xl font-extrabold leading-[1.35] tracking-tight sm:text-4xl md:text-5xl">
            {t.heroTitle}
          </h1>

          <p className="mx-auto mt-5 max-w-2xl text-sm leading-8 text-blue-100/85 sm:text-base">
            {t.heroDescription}
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/sell"
              className="inline-flex h-11 items-center justify-center rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-7 text-xs font-extrabold text-white shadow-[0_10px_24px_rgba(242,140,22,0.34)] transition hover:brightness-105 sm:text-sm"
            >
              {t.sellCta}
            </Link>
            <Link
              href="/opportunities"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-white/25 bg-white/10 px-7 text-xs font-bold text-white backdrop-blur-xs transition hover:border-[#f2a516]/60 hover:bg-white/20 sm:text-sm"
            >
              <span>{t.buyCta}</span>
              <ArrowIcon className="size-4 shrink-0" />
            </Link>
          </div>
        </div>
      </section>

      <main className="mx-auto max-w-5xl px-5 py-14 sm:px-6 lg:px-8 lg:py-20">
        {/* The Problem & Our Solution */}
        <section className="rounded-[26px] border border-slate-200/80 bg-white p-6 text-start shadow-xs sm:p-10">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-6">
              <p className="text-xs font-extrabold uppercase tracking-wider text-rose-600">
                {t.sellerProblemBadge}
              </p>
              <p className="mt-3 text-sm leading-8 text-slate-600">
                {t.introP1}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-6">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#2563eb]">
                {t.buyerProblemBadge}
              </p>
              <p className="mt-3 text-sm leading-8 text-slate-600">
                {t.introP2}
              </p>
            </div>
          </div>

          <div className="mt-10 border-t border-slate-100 pt-9">
            <h2 className="text-2xl font-extrabold text-[#0f1d40] sm:text-3xl">
              {t.sec1Title}
            </h2>
            {t.sec1P1 && (
              <p className="mt-3 max-w-3xl text-sm leading-8 text-slate-600 sm:text-base">
                {t.sec1P1}
              </p>
            )}

            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex items-start gap-3.5 rounded-2xl border border-emerald-200/80 bg-[#eaf8f2]/70 p-5">
                <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#007a5a] text-white">
                  <Check className="size-4" />
                </span>
                <p className="text-sm font-bold leading-7 text-[#0f1d40]">
                  {t.sec1Card1}
                </p>
              </div>

              <div className="flex items-start gap-3.5 rounded-2xl border border-blue-200/80 bg-blue-50/60 p-5">
                <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#2563eb] text-white">
                  <Check className="size-4" />
                </span>
                <p className="text-sm font-bold leading-7 text-[#0f1d40]">
                  {t.sec1Card2}
                </p>
              </div>
            </div>

            <div className="mt-7 rounded-2xl border-s-4 border-[#f2a516] bg-[#112447] px-6 py-5 text-center text-base font-extrabold tracking-tight text-white sm:text-lg">
              {t.quote1}
            </div>
          </div>
        </section>

        {/* What We Stand For */}
        <section className="mt-12 rounded-[26px] border border-slate-200/80 bg-white p-6 text-start shadow-xs sm:p-10">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-extrabold text-[#0f1d40] sm:text-3xl">
              {t.standForTitle || t.sec2Title}
            </h2>
            {t.sec2Desc && (
              <p className="mt-2.5 text-sm leading-7 text-slate-500 sm:text-base">
                {t.sec2Desc}
              </p>
            )}
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2">
            {pillars.map((pillar, idx) => {
              const Icon = PILLAR_ICONS[idx % PILLAR_ICONS.length]
              return (
                <div
                  key={pillar.title}
                  className="flex items-start gap-4 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-6 transition hover:border-amber-300/80 hover:bg-white hover:shadow-xs"
                >
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-[#e06d10]">
                    <Icon className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-base font-extrabold text-[#0f1d40]">
                      {pillar.title}
                    </h3>
                    {pillar.text && (
                      <p className="mt-1.5 text-sm leading-7 text-slate-600">
                        {pillar.text}
                      </p>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* Zero Commission Highlight + Final CTA */}
        <section className="mt-12 rounded-[26px] bg-gradient-to-br from-[#112447] via-[#172554] to-[#0f1d40] p-7 text-center text-white shadow-sm sm:p-11">
          <p className="bg-gradient-to-r from-[#f59e0b] via-[#fbbf24] to-[#fde68a] bg-clip-text text-5xl font-black text-transparent sm:text-6xl">
            {t.zeroWord}
          </p>
          <h2 className="mt-3 text-xl font-extrabold sm:text-2xl">
            {t.zeroTitle}
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-8 text-blue-100/85">
            {t.zeroDesc}
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/sell"
              className="inline-flex h-11 items-center justify-center rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-7 text-xs font-extrabold text-white shadow-[0_10px_24px_rgba(242,140,22,0.34)] transition hover:brightness-105 sm:text-sm"
            >
              {t.sellCta}
            </Link>
            <Link
              href="/opportunities"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-white px-7 text-xs font-extrabold text-[#0f1d40] transition hover:bg-slate-100 sm:text-sm"
            >
              <span>{t.buyCta}</span>
              <ArrowIcon className="size-4 shrink-0" />
            </Link>
            <Link
              href="/how-it-works"
              className="inline-flex h-11 items-center justify-center rounded-full border border-white/25 px-6 text-xs font-bold text-white transition hover:border-[#f2a516]/60 hover:bg-white/10 sm:text-sm"
            >
              {dict.navbar?.howItWorks}
            </Link>
          </div>
        </section>
      </main>
    </div>
  )
}