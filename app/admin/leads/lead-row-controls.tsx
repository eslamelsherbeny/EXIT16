"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import {
  Check,
  ChevronDown,
  ClipboardList,
  Download,
  FileText,
  Handshake,
  Lock,
  MoreVertical,
  Trash2,
  Trophy,
} from "lucide-react"
import {
  deriveShortUnitCode,
  type BuyerLead,
  type LinkedUnitSummary,
  type parseLeadDetails,
} from "./leads-helpers"

export function resolveLeadDisplayStatus(
  lead: BuyerLead,
  parsed: ReturnType<typeof parseLeadDetails>,
  units: LinkedUnitSummary[]
): {
  key: string
  isAutoLocked: boolean
  activeDealOffer: any | null
  activeDealUnit: LinkedUnitSummary | null
  activeOffersCount: number
} {
  const raw = String(lead.status || "new").trim().toLowerCase()
  const normalizedRaw = raw === "" || raw === "pending" ? "new" : raw

  const soldOffer = parsed.directOffers.find((o) => {
    if (o.status !== "accepted") return false
    const u = units.find((item) => String(item.id) === String(o.property_id))
    return String(u?.status || "").trim().toLowerCase() === "sold"
  })

  if (normalizedRaw === "closed" || Boolean(soldOffer)) {
    const u = soldOffer
      ? units.find((item) => String(item.id) === String(soldOffer.property_id)) ||
        null
      : null
    return {
      key: "closed",
      isAutoLocked: true,
      activeDealOffer: soldOffer || null,
      activeDealUnit: u,
      activeOffersCount: 0,
    }
  }

  const activeDealOffer =
    parsed.directOffers.find((o) => {
      if (o.status !== "accepted") return false
      const u = units.find((item) => String(item.id) === String(o.property_id))
      return String(u?.status || "").trim().toLowerCase() !== "sold"
    }) || null

  if (activeDealOffer) {
    const u =
      units.find(
        (item) => String(item.id) === String(activeDealOffer.property_id)
      ) || null
    return {
      key: "in_deal",
      isAutoLocked: true,
      activeDealOffer,
      activeDealUnit: u,
      activeOffersCount: 1,
    }
  }

  const negotiatingOffers = parsed.directOffers.filter(
    (o) => o.status === "counter_offered"
  )
  const pendingOffers = parsed.directOffers.filter(
    (o) => o.status === "pending_admin" || o.status === "pending_seller"
  )
  const totalActive = negotiatingOffers.length + pendingOffers.length

  if (negotiatingOffers.length > 0) {
    return {
      key: "negotiating",
      isAutoLocked: true,
      activeDealOffer: null,
      activeDealUnit: null,
      activeOffersCount: totalActive,
    }
  }

  if (pendingOffers.length > 0) {
    return {
      key: "has_offer",
      isAutoLocked: true,
      activeDealOffer: null,
      activeDealUnit: null,
      activeOffersCount: totalActive,
    }
  }

  return {
    key: normalizedRaw,
    isAutoLocked: false,
    activeDealOffer: null,
    activeDealUnit: null,
    activeOffersCount: 0,
  }
}

export function LeadStatusControl({
  statusInfo,
  label,
  t,
  pending,
  isOpen,
  onToggleOpen,
  onCloseAll,
  onRequestStatusChange,
  onOpenOffersLog,
}: {
  lead: BuyerLead
  statusInfo: ReturnType<typeof resolveLeadDisplayStatus>
  label: string
  t: Record<string, any>
  pending: boolean
  isOpen: boolean
  onToggleOpen: () => void
  onCloseAll: () => void
  onRequestStatusChange: (nextStatus: string) => void
  onOpenOffersLog: () => void
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [openUpward, setOpenUpward] = useState(false)

  const sMenu = (t.statusMenu as Record<string, string>) || {}
  const statuses = (t.statuses as Record<string, string>) || {}
  const currentKey = statusInfo.key
  const isLocked = statusInfo.isAutoLocked

  const badgeTone =
    currentKey === "closed"
      ? "border-[#007a5a] bg-[#007a5a] text-white hover:bg-[#006248]"
      : currentKey === "in_deal"
        ? "border-[#007a5a] bg-[#007a5a] text-white hover:bg-[#006248]"
        : currentKey === "negotiating"
          ? "border-purple-700 bg-purple-700 text-white hover:bg-purple-800"
          : currentKey === "has_offer"
            ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
            : currentKey === "matched"
              ? "border-purple-300 bg-purple-50 text-purple-900"
              : currentKey === "contacted"
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : currentKey === "archived"
                  ? "border-slate-300 bg-slate-100 text-slate-700"
                  : "border-blue-300 bg-blue-50 text-blue-900"

  const stage4Label =
    currentKey === "negotiating"
      ? t.statusNegotiating || t.statusHasActiveOffer
      : t.statusHasActiveOffer

  const pipelineItems: Array<{
    value: string
    label: string
    isAuto: boolean
    isCurrent: boolean
  }> = [
    {
      value: "new",
      label: statuses.new,
      isAuto: false,
      isCurrent: currentKey === "new",
    },
    {
      value: "contacted",
      label: statuses.contacted,
      isAuto: false,
      isCurrent: currentKey === "contacted",
    },
    {
      value: "matched",
      label: statuses.matched,
      isAuto: false,
      isCurrent: currentKey === "matched",
    },
    {
      value: "has_offer",
      label: stage4Label,
      isAuto: true,
      isCurrent: currentKey === "has_offer" || currentKey === "negotiating",
    },
    {
      value: "in_deal",
      label: t.statusInActiveDeal,
      isAuto: true,
      isCurrent: currentKey === "in_deal",
    },
    {
      value: "closed",
      label: t.statusPurchasedLocked || statuses.closed,
      isAuto: true,
      isCurrent: currentKey === "closed",
    },
  ]

  const extraItems: Array<{
    value: string
    label: string
    isCurrent: boolean
  }> = [
    {
      value: "archived",
      label: statuses.archived,
      isCurrent: currentKey === "archived",
    },
  ]

  const lockBanner =
    currentKey === "in_deal"
      ? {
          title: sMenu.lockedInDealTitle,
          desc: sMenu.lockedInDealDesc,
          tone: "border-emerald-200 bg-[#eaf8f2] text-[#0f1d40]",
          btnKind: "deals" as const,
        }
      : currentKey === "has_offer" || currentKey === "negotiating"
        ? {
            title: sMenu.lockedHasOffersTitle,
            desc: sMenu.lockedHasOffersDesc,
            tone: "border-amber-200 bg-amber-50 text-amber-950",
            btnKind: "offers" as const,
          }
        : currentKey === "closed"
          ? {
              title: sMenu.lockedClosedTitle,
              desc: sMenu.lockedClosedDesc,
              tone: "border-slate-200 bg-slate-50 text-[#0f1d40]",
              btnKind: statusInfo.activeDealOffer ? ("deals" as const) : null,
            }
          : null

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!isOpen && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect()
      const spaceBelow = window.innerHeight - rect.bottom
      const spaceAbove = rect.top
      setOpenUpward(spaceBelow < 380 && spaceAbove > spaceBelow)
    }
    onToggleOpen()
  }

  return (
    <div className="relative w-full" onClick={(e) => e.stopPropagation()}>
      <button
        ref={triggerRef}
        type="button"
        disabled={pending}
        onClick={handleToggle}
        className={`inline-flex h-9 w-full items-center justify-between gap-1.5 rounded-xl border px-3 text-[11px] font-extrabold transition focus:outline-none disabled:opacity-50 ${badgeTone}`}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {isLocked && <Lock className="size-3 shrink-0 opacity-85" />}
          <span className="truncate">{label}</span>
        </span>
        <ChevronDown
          className={`size-3.5 shrink-0 opacity-80 transition-transform duration-150 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {isOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute end-0 z-50 max-h-[min(400px,72vh)] w-full min-w-[260px] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 text-start shadow-2xl sm:w-[290px] ${
            openUpward ? "bottom-10" : "top-10"
          }`}
        >
          {lockBanner && (
            <div
              className={`mb-1.5 rounded-xl border p-2 text-[10.5px] ${lockBanner.tone}`}
            >
              <div className="flex items-start gap-1.5">
                <Lock className="mt-0.5 size-3 shrink-0 text-[#007a5a]" />
                <div className="min-w-0 flex-1">
                  <strong className="block text-[11px] font-black">
                    {lockBanner.title}
                  </strong>
                  <p className="mt-0.5 leading-snug opacity-85">
                    {lockBanner.desc}
                  </p>
                </div>
              </div>

              {lockBanner.btnKind === "deals" && (
                <Link
                  href={
                    statusInfo.activeDealOffer
                      ? `/admin/deals?offerId=${statusInfo.activeDealOffer.id}`
                      : "/admin/deals"
                  }
                  onClick={onCloseAll}
                  className="mt-1.5 flex h-7 w-full items-center justify-center gap-1.5 rounded-lg bg-[#007a5a] px-2.5 text-[10.5px] font-extrabold text-white transition hover:bg-[#006248]"
                >
                  <Handshake className="size-3.5" />
                  <span>{sMenu.goToDealsBtn}</span>
                </Link>
              )}

              {lockBanner.btnKind === "offers" && (
                <button
                  type="button"
                  onClick={() => {
                    onCloseAll()
                    onOpenOffersLog()
                  }}
                  className="mt-1.5 flex h-7 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0f1d40] px-2.5 text-[10.5px] font-extrabold text-white transition hover:bg-[#1e293b]"
                >
                  <ClipboardList className="size-3.5 text-emerald-300" />
                  <span>{sMenu.goToOffersBtn}</span>
                </button>
              )}
            </div>
          )}

          <div className="px-2 pt-0.5 pb-1 text-[10px] font-extrabold text-slate-400">
            {sMenu.pipelineGroupLabel}
          </div>

          <div className="space-y-0.5">
            {pipelineItems.map((item) => {
              const isDisabled = isLocked || item.isAuto || item.isCurrent
              return (
                <button
                  key={item.value}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => {
                    onCloseAll()
                    onRequestStatusChange(item.value)
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-[11px] transition ${
                    item.isCurrent
                      ? "bg-[#eaf8f2] font-black text-[#007a5a] ring-1 ring-emerald-200"
                      : isLocked || item.isAuto
                        ? "cursor-not-allowed font-semibold text-slate-400 opacity-60"
                        : "cursor-pointer font-bold text-[#0f1d40] hover:bg-slate-100"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    {item.isCurrent ? (
                      <Check className="size-3.5 shrink-0 text-[#007a5a]" />
                    ) : item.isAuto ? (
                      <Lock className="size-3 shrink-0 text-slate-400" />
                    ) : (
                      <span className="size-1.5 shrink-0 rounded-full bg-slate-300" />
                    )}
                    <span className="truncate">{item.label}</span>
                  </span>

                  {item.isCurrent ? (
                    <span className="shrink-0 rounded-full bg-[#007a5a] px-2 py-0.5 text-[9px] font-extrabold text-white">
                      {sMenu.currentBadge}
                    </span>
                  ) : item.isAuto ? (
                    <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-500">
                      {sMenu.autoBadge}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>

          <div className="my-1.5 border-t border-slate-100" />
          <div className="px-2 pb-1 text-[10px] font-extrabold text-slate-400">
            {sMenu.otherGroupLabel}
          </div>

          <div className="space-y-0.5">
            {extraItems.map((item) => {
              const isDisabled = isLocked || item.isCurrent
              return (
                <button
                  key={item.value}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => {
                    onCloseAll()
                    onRequestStatusChange(item.value)
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-[11px] transition ${
                    item.isCurrent
                      ? "bg-slate-100 font-black text-slate-800 ring-1 ring-slate-200"
                      : isLocked
                        ? "cursor-not-allowed font-semibold text-slate-400 opacity-55"
                        : "cursor-pointer font-bold text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                  {item.isCurrent && (
                    <span className="shrink-0 rounded-full bg-slate-600 px-2 py-0.5 text-[9px] font-extrabold text-white">
                      {sMenu.currentBadge}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

export function LeadThreeDotsMenu({
  isOpen,
  pending,
  expL,
  deleteBtnLabel,
  onToggle,
  onClose,
  onExportExcel,
  onExportPdf,
  onRequestDelete,
}: {
  lead: BuyerLead
  isOpen: boolean
  pending: boolean
  expL: Record<string, any>
  deleteBtnLabel: string
  onToggle: () => void
  onClose: () => void
  onExportExcel: () => void
  onExportPdf: () => void
  onRequestDelete: () => void
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [openUpward, setOpenUpward] = useState(false)

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!isOpen && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect()
      const spaceBelow = window.innerHeight - rect.bottom
      const spaceAbove = rect.top
      setOpenUpward(spaceBelow < 220 && spaceAbove > spaceBelow)
    }
    onToggle()
  }

  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={expL.moreActionsAria}
        onClick={handleToggle}
        className="flex size-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-[#007a5a] hover:bg-slate-50 hover:text-[#0f1d40]"
      >
        <MoreVertical className="size-4" />
      </button>

      {isOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute end-0 z-50 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl ${
            openUpward ? "bottom-9" : "top-9"
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onClose()
              onExportExcel()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-xs font-bold text-[#007a5a] transition hover:bg-[#eaf8f2]"
          >
            <Download className="size-3.5 text-[#007a5a]" />
            <span>{expL.exportRowBtn}</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onClose()
              onExportPdf()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-xs font-bold text-blue-700 transition hover:bg-blue-50"
          >
            <FileText className="size-3.5 text-blue-600" />
            <span>{expL.exportRowPdfBtn}</span>
          </button>

          <div className="my-1 border-t border-slate-100" />

          <button
            type="button"
            disabled={pending}
            onClick={(e) => {
              e.stopPropagation()
              onClose()
              onRequestDelete()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-xs font-bold text-red-600 transition hover:bg-red-50"
          >
            <Trash2 className="size-3.5 text-red-600" />
            <span>{deleteBtnLabel}</span>
          </button>
        </div>
      )}
    </div>
  )
}

export function BuyerOffersLogButton({
  offers,
  label,
  onClick,
}: {
  offers: any[]
  units: LinkedUnitSummary[]
  label: string
  onClick: () => void
}) {
  if (!offers || offers.length === 0) return null

  const hasPendingAdmin = offers.some((o) => o.status === "pending_admin")
  const hasCounter = offers.some((o) => o.status === "counter_offered")
  const hasPendingSeller = offers.some((o) => o.status === "pending_seller")

  const toneClass = hasCounter
    ? "border-purple-300 bg-purple-50 text-purple-900 hover:bg-purple-700 hover:text-white"
    : hasPendingAdmin
      ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-500 hover:text-white"
      : hasPendingSeller
        ? "border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-600 hover:text-white"
        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"

  const dotClass = hasCounter
    ? "bg-purple-600"
    : hasPendingAdmin
      ? "bg-amber-500"
      : hasPendingSeller
        ? "bg-blue-600"
        : "bg-slate-400"

  return (
    <button
      type="button"
      onClick={onClick}
      className={`group inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-[11px] font-extrabold shadow-2xs transition ${toneClass}`}
    >
      <span
        className={`size-2 shrink-0 rounded-full group-hover:bg-white ${dotClass}`}
      />
      <ClipboardList className="size-3.5 shrink-0" />
      <span>
        {label} ({offers.length})
      </span>
    </button>
  )
}

export function CompletedPurchaseSummaryBanner({
  deal,
  leadCur,
  t,
}: {
  deal: { offer: any; unit: LinkedUnitSummary | null } | null
  leadCur: string
  t: Record<string, any>
}) {
  if (!deal) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-[#eaf8f2] px-3 py-1.5 text-[11px] font-extrabold text-[#007a5a]">
        <Trophy className="size-3.5 shrink-0" />
        <span>{t.completedPurchaseNoDeal}</span>
      </span>
    )
  }

  const uCode = deal.unit
    ? deriveShortUnitCode(deal.unit.id, deal.unit.code)
    : ""
  const projName = deal.unit?.project_name || "—"
  const ownerName = deal.unit?.name || "—"
  const amount = `${leadCur}${Number(deal.offer.offered_cash || deal.unit?.paid_amount || 0).toLocaleString("en-US")}`

  const summaryText = String(t.completedPurchaseSummary || "")
    .replace("{project}", projName)
    .replace("{code}", uCode)
    .replace("{owner}", ownerName)
    .replace("{amount}", amount)

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-200 bg-[#eaf8f2] px-3 py-1.5 text-[11px] font-extrabold text-[#0f1d40]">
        <Trophy className="size-3.5 shrink-0 text-[#007a5a]" />
        <span>{summaryText}</span>
      </span>

      <Link
        href={`/admin/deals?offerId=${deal.offer.id}`}
        className="inline-flex h-8 items-center gap-1 rounded-xl bg-[#0f1d40] px-3 text-[11px] font-extrabold text-white transition hover:bg-[#1e293b]"
      >
        <Handshake className="size-3.5 text-emerald-300" />
        <span>{t.openDealFileBtn || t.viewDealBtn}</span>
      </Link>
    </div>
  )
}