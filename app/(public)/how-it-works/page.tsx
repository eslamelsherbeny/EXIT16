import Link from 'next/link'
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Building2,
  Check,
  FileCheck2,
  Handshake,
  MapPin,
  Plus,
  Scale,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { getServerI18n } from '@/lib/i18n/server-dictionary'

export const dynamic = 'force-dynamic'

const PILLAR_ICONS = [Sparkles, FileCheck2, Handshake, ShieldCheck]

function JourneyCard({
  badge,
  title,
  steps,
  button,
  href,
  tone,
}: {
  badge?: string
  title: string
  steps: string[][]
  button: string
  href: string
  tone: 'emerald' | 'blue'
}) {
  const isEmerald = tone === 'emerald'
  const badgeClasses = isEmerald
    ? 'bg-[#eaf8f2] text-[#007a5a] border-emerald-200/80'
    : 'bg-blue-50 text-[#2563eb] border-blue-200/80'
  const numClasses = isEmerald
    ? 'bg-gradient-to-r from-[#f2a516] to-[#e06d10] text-white shadow-amber-900/15'
    : 'bg-[#112447] text-white shadow-blue-900/10'
  const btnClasses = isEmerald
    ? 'bg-gradient-to-r from-[#f2a516] to-[#e06d10] text-white shadow-[0_8px_20px_rgba(242,140,22,0.28)] hover:brightness-105'
    : 'bg-[#112447] text-white hover:bg-[#1e3a8a]'

  return (
    <section className="flex flex-col justify-between rounded-[24px] border border-slate-200/90 bg-white p-7 text-start shadow-xs md:p-9">
      <div>
        {badge && (
          <span
            className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-extrabold ${badgeClasses}`}
          >
            {badge}
          </span>
        )}
        <h3 className="mt-4 text-xl font-extrabold text-[#0f1d40] sm:text-2xl">
          {title}
        </h3>

        <div className="mt-7 flex flex-col gap-6">
          {steps.map(([stepTitle, description], index) => (
            <div key={stepTitle} className="relative flex gap-4 text-start">
              {index < steps.length - 1 && (
                <span
                  className="absolute top-9 start-[15px] h-[calc(100%+1.5rem)] w-px bg-slate-200"
                  aria-hidden="true"
                />
              )}
              <span
                className={`relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-extrabold shadow-xs ${numClasses}`}
              >
                {index + 1}
              </span>
              <div className="min-w-0">
                <h4 className="text-sm font-extrabold text-[#0f1d40] sm:text-base">
                  {stepTitle}
                </h4>
                <p className="mt-1.5 text-xs leading-7 text-slate-500 sm:text-sm">
                  {description}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-8 border-t border-slate-100 pt-6">
        <Link
          href={href}
          className={`inline-flex h-11 w-full items-center justify-center rounded-full px-7 text-xs font-extrabold transition sm:w-auto sm:text-sm ${btnClasses}`}
        >
          {button}
        </Link>
      </div>
    </section>
  )
}

export default async function HowItWorksPage() {
  const { dict, dir, isRtl } = await getServerI18n()
  const t = (dict.publicPages?.howItWorks || {}) as Record<string, any>
  const h = (dict.home || {}) as Record<string, any>

  const fairStandards = Array.isArray(h?.standards?.items)
    ? h.standards.items
    : []
  const comparisonRows = Array.isArray(h?.comparison?.rows)
    ? h.comparison.rows
    : []
  const metrics: Array<{ value: string; label: string; sub: string }> =
    Array.isArray(t.metrics) ? t.metrics : []

  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight
  const USD = '$'

  return (
    <div dir={dir} className="min-h-screen bg-[#f6f8fc] text-[#0f1d40]">
      {/* 1. Hero Banner بهوية DualDealz */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#112447] via-[#172554] to-[#0f1d40] text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 end-1/4 size-80 rounded-full bg-[#f2a516]/15 blur-[100px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 start-1/4 size-80 rounded-full bg-[#2563eb]/15 blur-[100px]"
        />

        <div className="relative z-10 mx-auto max-w-5xl px-5 pt-14 pb-20 text-center sm:px-6 lg:px-8 lg:pt-20 lg:pb-24">
          {t.eyebrow && (
            <span className="inline-flex items-center gap-2 rounded-full border border-[#f2a516]/40 bg-white/10 px-4 py-1.5 text-xs font-extrabold text-[#fde68a] backdrop-blur-md">
              <Building2 className="size-3.5 shrink-0 text-[#f2a516]" />
              <span>{t.eyebrow}</span>
            </span>
          )}

          <h1 className="mx-auto mt-5 max-w-3xl text-3xl font-extrabold leading-[1.3] tracking-tight sm:text-4xl md:text-5xl">
            {t.title}
          </h1>

          <p className="mx-auto mt-4 max-w-2xl text-sm leading-8 text-blue-100/85 sm:text-base">
            {t.subtitle}
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5 text-xs font-semibold text-blue-100">
            {t.heroBadge1 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 backdrop-blur-xs">
                <BadgeCheck className="size-3.5 text-[#f2a516]" />
                <span>{t.heroBadge1}</span>
              </span>
            )}
            {t.heroBadge2 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 backdrop-blur-xs">
                <MapPin className="size-3.5 text-[#f2a516]" />
                <span>{t.heroBadge2}</span>
              </span>
            )}
            {t.heroBadge3 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 backdrop-blur-xs">
                <ShieldCheck className="size-3.5 text-[#f2a516]" />
                <span>{t.heroBadge3}</span>
              </span>
            )}
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/sell"
              className="inline-flex h-11 items-center justify-center rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-7 text-xs font-extrabold text-white shadow-[0_10px_24px_rgba(242,140,22,0.34)] transition hover:brightness-105 sm:text-sm"
            >
              {t.heroSellCta || h?.audience?.sellerBtn}
            </Link>
            <Link
              href="/opportunities"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-white/25 bg-white/10 px-7 text-xs font-bold text-white backdrop-blur-xs transition hover:border-[#f2a516]/60 hover:bg-white/20 sm:text-sm"
            >
              <span>{t.heroBuyCta || h?.audience?.buyerBtn}</span>
              <ArrowIcon className="size-4 shrink-0" />
            </Link>
          </div>
        </div>
      </section>

      <div className="relative z-10 mx-auto w-full max-w-[1200px] px-4 pb-16 sm:px-6 lg:px-8 lg:pb-20">
        {/* 2. Floating 3-Metric Strip */}
        {metrics.length > 0 && (
          <section className="-mt-10 grid grid-cols-1 gap-4 md:grid-cols-3">
            {metrics.map((m, idx) => (
              <div
                key={m.label}
                className="rounded-[22px] border border-slate-200/90 bg-white p-6 text-start shadow-md"
              >
                <p
                  dir="ltr"
                  className={`inline-block text-3xl font-black tracking-tight tabular-nums sm:text-4xl ${
                    idx === 0
                      ? 'text-[#007a5a]'
                      : idx === 1
                        ? 'text-[#e06d10]'
                        : 'text-[#0f1d40]'
                  }`}
                >
                  {m.value}
                </p>
                <h2 className="mt-2 text-sm font-extrabold text-[#0f1d40] sm:text-base">
                  {m.label}
                </h2>
                <p className="mt-1 text-xs leading-6 text-slate-500">
                  {m.sub}
                </p>
              </div>
            ))}
          </section>
        )}

        {/* 3. Seller vs Buyer Overview */}
        <section className="mt-14">
          <div className="max-w-2xl text-start">
            <h2 className="heading-section">{h?.audience?.title}</h2>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-500 sm:text-base">
              {h?.audience?.subtitle}
            </p>
          </div>

          <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Seller Card */}
            <div className="flex h-full flex-col justify-between rounded-[24px] border border-amber-200/80 bg-white p-6 text-start shadow-xs sm:p-9">
              <div>
                <span className="inline-block rounded-full bg-amber-50 px-3.5 py-1 text-xs font-extrabold text-[#e06d10]">
                  {h?.audience?.sellerBadge}
                </span>
                <h3 className="mt-4 text-xl font-extrabold text-[#0f1d40] sm:text-2xl">
                  {h?.audience?.sellerTitle}
                </h3>
                <p className="mt-3 text-xs leading-[1.9] text-slate-600 sm:text-sm">
                  {h?.audience?.sellerDesc}
                </p>

                <ul className="mt-6 space-y-3">
                  <li className="flex items-start gap-2.5 text-xs font-semibold text-[#0f1d40] sm:text-sm">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#007a5a]" />
                    <span>{h?.audience?.sellerPoint1}</span>
                  </li>
                  <li className="flex items-start gap-2.5 text-xs font-semibold text-[#0f1d40] sm:text-sm">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#007a5a]" />
                    <span>{h?.audience?.sellerPoint2}</span>
                  </li>
                  <li className="flex items-start gap-2.5 text-xs font-semibold text-[#0f1d40] sm:text-sm">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#007a5a]" />
                    <span>{h?.audience?.sellerPoint3}</span>
                  </li>
                </ul>

                <div className="mt-6 rounded-xl border border-[#b8e6d5] bg-[#eaf8f2] px-4 py-3 text-xs font-bold text-[#007a5a] sm:text-sm">
                  {h?.audience?.sellerFreeNote}
                </div>
              </div>

              <div className="mt-7">
                <Link
                  href="/sell"
                  className="inline-flex h-11 items-center justify-center rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-7 text-xs font-extrabold text-white shadow-[0_8px_20px_rgba(242,140,22,0.28)] transition hover:brightness-105 sm:text-sm"
                >
                  {h?.audience?.sellerBtn}
                </Link>
              </div>
            </div>

            {/* Buyer Card */}
            <div className="flex h-full flex-col justify-between rounded-[24px] border border-blue-200/80 bg-gradient-to-br from-white via-[#f4f8ff] to-[#eef6ff] p-6 text-start text-[#0f1d40] shadow-xs sm:p-9">
              <div>
                <span className="inline-block rounded-full bg-blue-100 px-3.5 py-1 text-xs font-extrabold text-[#2563eb]">
                  {h?.audience?.buyerBadge}
                </span>
                <h3 className="mt-4 text-xl font-extrabold text-[#0f1d40] sm:text-2xl">
                  {h?.audience?.buyerTitle}
                </h3>
                <p className="mt-3 text-xs leading-[1.9] text-slate-600 sm:text-sm">
                  {h?.audience?.buyerDesc}
                </p>

                <ul className="mt-6 space-y-3">
                  <li className="flex items-start gap-2.5 text-xs font-semibold text-[#0f1d40] sm:text-sm">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#2563eb]" />
                    <span>{h?.audience?.buyerPoint1}</span>
                  </li>
                  <li className="flex items-start gap-2.5 text-xs font-semibold text-[#0f1d40] sm:text-sm">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#2563eb]" />
                    <span>{h?.audience?.buyerPoint2}</span>
                  </li>
                  <li className="flex items-start gap-2.5 text-xs font-semibold text-[#0f1d40] sm:text-sm">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#2563eb]" />
                    <span>{h?.audience?.buyerPoint3}</span>
                  </li>
                </ul>
              </div>

              <div className="mt-8">
                <Link
                  href="/opportunities"
                  className="inline-flex h-11 items-center justify-center rounded-full bg-[#112447] px-7 text-xs font-extrabold text-white shadow-xs transition hover:bg-[#1e3a8a] sm:text-sm"
                >
                  {h?.audience?.buyerBtn}
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Detailed 5-Step Journeys */}
        <section className="mt-16">
          <div className="max-w-2xl text-start">
            <h2 className="heading-section">{t.journeysTitle || t.title}</h2>
            {t.journeysSubtitle && (
              <p className="mt-2.5 text-sm leading-relaxed text-slate-500 sm:text-base">
                {t.journeysSubtitle}
              </p>
            )}
          </div>

          <div className="mt-7 grid gap-7 md:grid-cols-2">
            <JourneyCard
              badge={t.ownerBadge}
              title={t.ownerTitle}
              steps={t.ownerSteps || []}
              button={t.ownerBtn}
              href="/sell"
              tone="emerald"
            />
            <JourneyCard
              badge={t.buyerBadge}
              title={t.buyerTitle}
              steps={t.buyerSteps || []}
              button={t.buyerBtn}
              href="/buy"
              tone="blue"
            />
          </div>
        </section>

        {/* 5. Comparison Table */}
        {comparisonRows.length > 0 && (
          <section className="mt-16 rounded-[26px] border border-slate-200/80 bg-white p-6 text-start shadow-xs sm:p-10">
            <div className="max-w-2xl">
              <h2 className="heading-section">{h?.comparison?.title}</h2>
              {h?.comparison?.subtitle && (
                <p className="mt-2 text-sm text-slate-500 sm:text-base">
                  {h?.comparison?.subtitle}
                </p>
              )}
            </div>

            <div className="mt-7 overflow-hidden rounded-2xl border border-slate-200">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse text-start text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-xs font-extrabold text-slate-500">
                      <th className="w-[22%] border-b border-slate-200 px-5 py-4 text-start">
                        {h?.comparison?.colCriterion}
                      </th>
                      <th className="w-[37%] border-b border-slate-200 px-5 py-4 text-start text-rose-700">
                        {h?.comparison?.colResale}
                      </th>
                      <th className="w-[41%] border-b border-emerald-200 bg-[#eaf8f2]/80 px-5 py-4 text-start text-[#007a5a]">
                        {h?.comparison?.colExit}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {comparisonRows.map(
                      (row: {
                        criterion: string
                        resale: string
                        exit: string
                      }) => (
                        <tr key={row.criterion}>
                          <td className="px-5 py-4 font-extrabold text-[#0f1d40]">
                            {row.criterion}
                          </td>
                          <td className="px-5 py-4 text-slate-500">
                            <div className="flex items-start gap-2">
                              <X className="mt-0.5 size-4 shrink-0 text-rose-500" />
                              <span>{row.resale}</span>
                            </div>
                          </td>
                          <td className="bg-[#eaf8f2]/35 px-5 py-4 font-semibold text-[#0f1d40]">
                            <div className="flex items-start gap-2">
                              <Check className="mt-0.5 size-4 shrink-0 text-[#007a5a]" />
                              <span>{row.exit}</span>
                            </div>
                          </td>
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* 6. Georgia Example in Numbers ($100,000 / $20,000) */}
        <section className="mt-16 rounded-[26px] border border-slate-200/80 bg-white p-6 shadow-xs sm:p-10">
          <div className="text-start">
            <h2 className="heading-section">{h?.example?.title}</h2>
            <p className="mt-2 text-sm text-slate-500 sm:text-base">
              {h?.example?.subtitle}
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
            {/* Cancellation Penalty Card */}
            <div className="flex h-full flex-col justify-between rounded-[22px] border border-rose-200/70 bg-rose-50/30 p-6 text-start sm:p-8">
              <div>
                <div className="flex items-center justify-start gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#fdecee] text-xs font-bold text-[#d9383a]">
                    ✕
                  </span>
                  <h3 className="text-base font-extrabold text-[#0f1d40]">
                    {h?.example?.lossTitle}
                  </h3>
                </div>

                <div className="mt-6">
                  <p className="text-xs font-medium text-slate-500">
                    {h?.example?.lossDiscountLabel}
                  </p>
                  <p className="mt-1.5 text-2xl font-black text-[#d9383a] tabular-nums sm:text-3xl">
                    <span dir="ltr" className="inline-block">
                      -{USD}
                      {h?.example?.lossDiscountAmount}
                    </span>
                  </p>
                </div>

                <div className="mt-6 flex items-center justify-between border-t border-rose-200/60 pt-5">
                  <div className="text-start">
                    <p className="text-xs text-slate-500">
                      {h?.example?.lossReturnLabel}
                    </p>
                    <p className="mt-1 text-lg font-extrabold text-[#0f1d40] tabular-nums sm:text-xl">
                      <span dir="ltr" className="inline-block">
                        {USD}
                        {h?.example?.lossReturnAmount}
                      </span>
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="text-xs text-slate-500">
                      {h?.example?.lossDurationLabel}
                    </p>
                    <p className="mt-1 text-lg font-extrabold text-[#b45309] sm:text-xl">
                      {h?.example?.lossDurationValue}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-7 rounded-xl bg-[#fef2f2] px-4 py-3 text-center text-xs font-bold text-[#d9383a]">
                {h?.example?.lossFooter}
              </div>
            </div>

            {/* DualDealz Transfer Card */}
            <div className="flex h-full flex-col justify-between rounded-[22px] border-2 border-[#f2a516] bg-white p-6 text-start shadow-xs sm:p-8">
              <div>
                <div className="flex items-center justify-start gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#e3f7ed] text-xs font-bold text-[#007a5a]">
                    ✓
                  </span>
                  <h3 className="text-base font-extrabold text-[#0f1d40]">
                    {h?.example?.winTitle}
                  </h3>
                </div>

                <div className="mt-6">
                  <p className="text-xs font-medium text-slate-500">
                    {h?.example?.winReturnLabel}
                  </p>
                  <p className="mt-1.5 text-2xl font-black text-[#007a5a] tabular-nums sm:text-3xl">
                    <span dir="ltr" className="inline-block">
                      {USD}
                      {h?.example?.winReturnAmount}
                    </span>
                  </p>
                  <p className="mt-1 text-xs font-bold text-[#0f1d40]">
                    {h?.example?.winReturnSub}
                  </p>
                </div>

                <div className="mt-5 border-t border-slate-100 pt-4">
                  <p className="text-xs text-slate-500">
                    {h?.example?.winCommissionLabel}
                  </p>
                  <p className="mt-1 text-2xl font-black text-[#007a5a]">
                    {h?.example?.winCommissionValue}
                  </p>
                  <p className="mt-1 text-xs font-bold text-[#0f1d40]">
                    {h?.example?.winCommissionSub}
                  </p>
                </div>
              </div>

              <div className="mt-7 rounded-xl bg-[#eaf8f2] px-4 py-3 text-center text-xs font-bold text-[#007a5a]">
                {h?.example?.winFooter}
              </div>
            </div>
          </div>

          <p className="mt-5 text-start text-xs leading-relaxed text-slate-400">
            {h?.example?.disclaimer}
          </p>
        </section>

        {/* 7. What We Stand For (4 Core Principles) */}
        <section className="mt-16 rounded-[26px] border border-slate-200/80 bg-white p-6 text-start shadow-xs sm:p-10">
          <div className="max-w-2xl">
            <h2 className="heading-section">{h?.standards?.title}</h2>
            <p className="mt-2 text-sm text-slate-500 sm:text-base">
              {h?.standards?.subtitle}
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2">
            {fairStandards.map((item: any, idx: number) => {
              const Icon = PILLAR_ICONS[idx % PILLAR_ICONS.length]
              return (
                <div
                  key={item.title}
                  className="flex items-start gap-4 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-5 text-start transition hover:border-amber-300/80 hover:bg-white"
                >
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-[#e06d10]">
                    <Icon className="size-5" />
                  </span>
                  <div>
                    <h3 className="text-base font-extrabold text-[#0f1d40]">
                      {item.title}
                    </h3>
                    <p className="mt-1.5 text-xs leading-[1.85] text-slate-600 sm:text-sm">
                      {item.text}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* 8. Transparent Fees & Georgia Legal Protection Box */}
        <section className="mt-12 rounded-[26px] bg-gradient-to-br from-[#112447] via-[#172554] to-[#0f1d40] p-7 text-start text-white shadow-sm md:p-10">
          {t.commissionBadge && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#f2a516]/40 bg-white/10 px-3.5 py-1 text-xs font-extrabold text-[#fde68a]">
              <Scale className="size-3.5 text-[#f2a516]" />
              <span>{t.commissionBadge}</span>
            </span>
          )}
          <h2 className="mt-4 text-xl font-extrabold sm:text-2xl">
            {t.commissionTitle}
          </h2>
          <p className="mt-3 max-w-4xl text-sm leading-8 text-blue-100/85">
            {t.commissionDesc}
          </p>
          <div className="mt-6 rounded-xl border border-white/15 bg-white/10 px-5 py-4 text-xs leading-7 text-blue-100/90 sm:text-sm">
            {t.disclaimerBox}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              href="/contact"
              className="inline-flex h-10 items-center justify-center rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-6 text-xs font-extrabold text-white shadow-xs transition hover:brightness-105 sm:text-sm"
            >
              {t.contactLinkBtn || dict.navbar?.contact}
            </Link>
            <Link
              href="/faq"
              className="inline-flex h-10 items-center justify-center rounded-full border border-white/25 px-6 text-xs font-bold text-white transition hover:border-[#f2a516]/60 hover:bg-white/10 sm:text-sm"
            >
              {t.faqLinkBtn || dict.footer?.faq}
            </Link>
          </div>
        </section>

        {/* 9. Bottom Dual CTA Cards */}
        <section className="mt-12">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="flex h-full flex-col justify-between rounded-[22px] border border-slate-200/80 bg-white p-6 text-start shadow-xs sm:p-9">
              <div>
                <h3 className="text-xl font-extrabold text-[#0f1d40] sm:text-2xl">
                  {h?.bottomCta?.sellerTitle}
                </h3>
                <p className="mt-3 text-xs leading-relaxed text-slate-500 sm:text-sm">
                  {h?.bottomCta?.sellerDesc}
                </p>
              </div>
              <div className="mt-7">
                <Link
                  href="/sell"
                  className="inline-flex h-11 items-center justify-center rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-7 text-xs font-extrabold text-white shadow-[0_8px_20px_rgba(242,140,22,0.28)] transition hover:brightness-105 sm:text-sm"
                >
                  <Plus className="me-1.5 size-4" />
                  <span>{h?.bottomCta?.sellerBtn}</span>
                </Link>
              </div>
            </div>

            <div className="flex h-full flex-col justify-between rounded-[22px] border border-slate-200/80 bg-white p-6 text-start shadow-xs sm:p-9">
              <div>
                <h3 className="text-xl font-extrabold text-[#0f1d40] sm:text-2xl">
                  {h?.bottomCta?.buyerTitle}
                </h3>
                <p className="mt-3 text-xs leading-relaxed text-slate-500 sm:text-sm">
                  {h?.bottomCta?.buyerDesc}
                </p>
              </div>
              <div className="mt-7">
                <Link
                  href="/buy"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-7 text-xs font-bold text-[#0f1d40] transition hover:border-[#2563eb] hover:bg-blue-50/40 hover:text-[#2563eb] sm:text-sm"
                >
                  <span>{h?.bottomCta?.buyerBtn}</span>
                  <ArrowIcon className="size-4 shrink-0" />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}