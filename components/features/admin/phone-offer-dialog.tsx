"use client"

import { useEffect, useMemo, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  ExternalLink,
  FileText,
  Handshake,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Phone,
  PhoneCall,
  Search,
  Send,
  Sparkles,
  User,
  Wallet,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { adminCreateOfficialOfferAction } from "@/actions/admin-offer-actions"
import {
  calculateSmartMatch,
  getUnitPricingGuardrails,
} from "@/lib/properties/matcher"
import { getLocalizedGeorgiaAreaName } from "@/components/shared/georgia-areas"
import { toEnglishDigits } from "@/components/features/seller/seller-shared"
import {
  getCurrencySymbol,
  useTranslation,
  type LocaleCode,
} from "@/lib/i18n/provider"

const PENDING_ADMIN_TAG = "__PENDING_ADMIN_VERIFICATION__"

const CLOSED_LEAD_STATUSES = new Set([
  "closed",
  "archived",
  "completed",
  "sold",
  "purchased",
  "cancelled",
  "deleted",
])

function deriveShortCode(id: string, dbCode?: string | null) {
  if (dbCode && String(dbCode).trim()) return String(dbCode).trim()
  const num = String(id || "")
    .replace(/\D/g, "")
    .slice(0, 5)
  return `U-${num.length >= 4 ? num : String(id || "").slice(0, 5).toUpperCase()}`
}

function stripStepPrefix(label?: string | null): string {
  return String(label || "")
    .replace(/^[0-9٠-٩]+\s*[.\-)]\s*/, "")
    .trim()
}

function formatCleanArea(
  rawArea: string | null | undefined,
  locale: LocaleCode
): string {
  const localized = getLocalizedGeorgiaAreaName(rawArea, locale)
  if (locale === "ar") {
    return localized.replace(/\s*\([A-Za-z0-9\s/-]+\)\s*$/g, "").trim()
  }
  return localized
}

function resolveOfferStatus(offer: any): string {
  const diffs = Array.isArray(offer?.diff_reasons) ? offer.diff_reasons : []
  if (
    offer?.status === "pending_admin" ||
    (offer?.status === "recommended" &&
      (offer?.initiated_by === "buyer" || diffs.includes(PENDING_ADMIN_TAG)))
  ) {
    return "pending_admin"
  }
  return String(offer?.status || "")
}

function isSamePersonLeadAndUnit(lead: any, unit: any): boolean {
  if (!lead || !unit) return false
  if (
    lead.user_id &&
    unit.user_id &&
    String(lead.user_id) === String(unit.user_id)
  ) {
    return true
  }
  const lPhone = String(lead.phone || "").replace(/\D/g, "")
  const uPhone = String(unit.phone || "").replace(/\D/g, "")
  if (
    lPhone.length >= 8 &&
    uPhone.length >= 8 &&
    lPhone.slice(-8) === uPhone.slice(-8)
  ) {
    return true
  }
  return false
}

function formatTemplate(
  template: string | undefined,
  vars: Record<string, string | number>
): string {
  let out = String(template || "")
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, String(v))
  }
  return out
}

function formatShortDate(raw?: string | null): string {
  if (!raw) return ""
  const dt = new Date(raw)
  if (Number.isNaN(dt.getTime())) return ""
  const dd = String(dt.getDate()).padStart(2, "0")
  const mm = String(dt.getMonth() + 1).padStart(2, "0")
  const yyyy = dt.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

export function PhoneOfferDialog({
  open,
  onClose,
  leads,
  units,
  offers = [],
  preselectedLeadId,
  preselectedUnitId,
  onSuccess,
}: {
  open: boolean
  onClose: () => void
  leads: any[]
  units: any[]
  offers?: any[]
  preselectedLeadId?: string | null
  preselectedUnitId?: string | null
  onSuccess?: (info: { offerId?: string; isDirectDeal: boolean }) => void
}) {
  const router = useRouter()
  const { t: dict, locale, dir } = useTranslation()
  const adminDict = (dict?.admin || {}) as Record<string, any>
  const d = (adminDict.dealsPage || {}) as Record<string, string>
  const sm = (adminDict.smartMatch || {}) as Record<string, string>
  const leadsAdmin = (adminDict.leadsAdmin || {}) as Record<string, string>
  const offersLog = (adminDict.propertiesAdmin?.offersLog || {}) as Record<
    string,
    string
  >
  const cur = getCurrencySymbol("GE", locale)

  const [buyerQuery, setBuyerQuery] = useState("")
  const [unitQuery, setUnitQuery] = useState("")
  const [selectedLeadId, setSelectedLeadId] = useState<string>(
    preselectedLeadId || ""
  )
  const [selectedUnitId, setSelectedUnitId] = useState<string>(
    preselectedUnitId || ""
  )
  const [mobileStep, setMobileStep] = useState<"pick" | "offer">(
    preselectedLeadId && preselectedUnitId ? "offer" : "pick"
  )
  const [cashStr, setCashStr] = useState("")
  const [readiness, setReadiness] = useState<"48h" | "1_week" | "2_weeks">(
    "48h"
  )
  const [confirmAction, setConfirmAction] = useState<
    "send_to_seller" | "direct_accept_deal" | null
  >(null)
  const [unitOffersOpen, setUnitOffersOpen] = useState(false)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    if (!open) return
    setBuyerQuery("")
    setUnitQuery("")
    setSelectedLeadId(preselectedLeadId || "")
    setSelectedUnitId(preselectedUnitId || "")
    setMobileStep(preselectedLeadId && preselectedUnitId ? "offer" : "pick")
    setCashStr("")
    setReadiness("48h")
    setConfirmAction(null)
    setUnitOffersOpen(false)
    setErrorText(null)
  }, [open, preselectedLeadId, preselectedUnitId])

  const {
    activeDealUnitIds,
    activeDealBuyerUserIds,
    activeDealLeadIds,
    unitActiveOffersMap,
  } = useMemo(() => {
    const unitStMap = new Map<string, string>()
    for (const u of units || []) {
      unitStMap.set(String(u.id), String(u.status || "").trim().toLowerCase())
    }

    const dealUnits = new Set<string>()
    const dealBuyerUsers = new Set<string>()
    const dealLeads = new Set<string>()
    const activeMap = new Map<string, any[]>()

    for (const o of offers || []) {
      const st = resolveOfferStatus(o)
      const pid = String(o.property_id || "")
      const uSt = unitStMap.get(pid)

      if (st === "accepted" && uSt !== "sold" && uSt !== "deleted_by_seller") {
        if (pid) dealUnits.add(pid)
        if (o.buyer_user_id) dealBuyerUsers.add(String(o.buyer_user_id))
        if (o.lead_id) dealLeads.add(String(o.lead_id))
      }

      if (
        st === "pending_admin" ||
        st === "pending_seller" ||
        st === "counter_offered"
      ) {
        const list = activeMap.get(pid) || []
        list.push({ ...o, _resolvedStatus: st })
        activeMap.set(pid, list)
      }
    }

    for (const [pid, list] of activeMap.entries()) {
      list.sort(
        (a, b) => Number(b.offered_cash || 0) - Number(a.offered_cash || 0)
      )
      activeMap.set(pid, list)
    }

    return {
      activeDealUnitIds: dealUnits,
      activeDealBuyerUserIds: dealBuyerUsers,
      activeDealLeadIds: dealLeads,
      unitActiveOffersMap: activeMap,
    }
  }, [units, offers])

  const eligibleUnits = useMemo(
    () =>
      (units || []).filter((u) => {
        const st = String(u.status || "").trim().toLowerCase()
        const isLive =
          st === "active" ||
          st === "approved" ||
          st === "published" ||
          st === "offer_received"
        return isLive && !activeDealUnitIds.has(String(u.id))
      }),
    [units, activeDealUnitIds]
  )

  const eligibleLeads = useMemo(
    () =>
      (leads || []).filter((l) => {
        const st = String(l.status || "new").trim().toLowerCase()
        if (CLOSED_LEAD_STATUSES.has(st)) return false
        if (activeDealLeadIds.has(String(l.id))) return false
        if (l.user_id && activeDealBuyerUserIds.has(String(l.user_id))) {
          return false
        }
        return true
      }),
    [leads, activeDealLeadIds, activeDealBuyerUserIds]
  )

  const resolvedLeadId = preselectedLeadId || selectedLeadId
  const resolvedUnitId = preselectedUnitId || selectedUnitId

  const selectedLead = eligibleLeads.find(
    (l) => String(l.id) === String(resolvedLeadId)
  )
  const selectedUnit = eligibleUnits.find(
    (u) => String(u.id) === String(resolvedUnitId)
  )

  const guardrails = selectedUnit
    ? getUnitPricingGuardrails(selectedUnit)
    : null

  const selectedUnitActiveOffers = selectedUnit
    ? unitActiveOffersMap.get(String(selectedUnit.id)) || []
    : []

  const selectedUnitTopOfferCash =
    selectedUnitActiveOffers.length > 0
      ? Number(selectedUnitActiveOffers[0].offered_cash || 0)
      : 0

  useEffect(() => {
    if (selectedUnit && !cashStr) {
      const g = getUnitPricingGuardrails(selectedUnit)
      setCashStr(g.requiredCash.toLocaleString("en-US"))
    }
  }, [selectedUnit, cashStr])

  const filteredLeads = useMemo(() => {
    const q = buyerQuery.trim().toLowerCase()
    const base = selectedUnit
      ? eligibleLeads.filter((l) => !isSamePersonLeadAndUnit(l, selectedUnit))
      : eligibleLeads
    if (!q) return base.slice(0, 20)
    return base
      .filter((l) =>
        `${l.name || ""} ${l.phone || ""} ${l.email || ""}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 20)
  }, [eligibleLeads, buyerQuery, selectedUnit])

  const unitMatchScoreMap = useMemo(() => {
    const map = new Map<string, number>()
    if (!selectedLead) return map
    for (const u of eligibleUnits) {
      if (isSamePersonLeadAndUnit(selectedLead, u)) continue
      const res = calculateSmartMatch(u, selectedLead, undefined, locale)
      map.set(String(u.id), res.score)
    }
    return map
  }, [eligibleUnits, selectedLead, locale])

  const filteredUnits = useMemo(() => {
    const q = unitQuery.trim().toLowerCase()
    const base = selectedLead
      ? eligibleUnits.filter((u) => !isSamePersonLeadAndUnit(selectedLead, u))
      : eligibleUnits
    const matched = q
      ? base.filter((u) => {
          const code = deriveShortCode(u.id, u.code).toLowerCase()
          return `${code} ${u.project_name || ""} ${u.area || ""} ${u.name || ""}`
            .toLowerCase()
            .includes(q)
        })
      : base

    const sorted = [...matched].sort((a, b) => {
      if (selectedLead) {
        const scoreA = unitMatchScoreMap.get(String(a.id)) || 0
        const scoreB = unitMatchScoreMap.get(String(b.id)) || 0
        if (scoreB !== scoreA) return scoreB - scoreA
      }
      return 0
    })

    return sorted.slice(0, 25)
  }, [eligibleUnits, unitQuery, selectedLead, unitMatchScoreMap])

  const resolveOfferBuyer = (offer: any) => {
    const matchedLead = (leads || []).find(
      (l) =>
        (offer.lead_id && String(l.id) === String(offer.lead_id)) ||
        (offer.buyer_user_id &&
          l.user_id &&
          String(l.user_id) === String(offer.buyer_user_id))
    )
    const name =
      offer.buyer_name || matchedLead?.name || d.buyerFallback || "Buyer"
    const phone = offer.buyer_phone || matchedLead?.phone || ""
    return { name, phone }
  }

  const handleSelectLead = (l: any) => {
    setSelectedLeadId(String(l.id))
    setConfirmAction(null)
    setErrorText(null)
    if (preselectedUnitId || selectedUnitId) {
      setMobileStep("offer")
    }
  }

  const handleSelectUnit = (u: any) => {
    setSelectedUnitId(String(u.id))
    const g = getUnitPricingGuardrails(u)
    setCashStr(g.requiredCash.toLocaleString("en-US"))
    setConfirmAction(null)
    setErrorText(null)
    if (preselectedLeadId || selectedLeadId) {
      setMobileStep("offer")
    }
  }

  const validateOfferInputs = (): number | null => {
    if (!selectedLead || !selectedUnit || !guardrails) return null

    if (isSamePersonLeadAndUnit(selectedLead, selectedUnit)) {
      setErrorText(d.actionErrorFallback)
      return null
    }

    const parsedCash =
      Number(toEnglishDigits(cashStr).replace(/,/g, "")) ||
      guardrails.requiredCash

    if (
      !Number.isFinite(parsedCash) ||
      parsedCash <= 0 ||
      parsedCash > guardrails.requiredCash
    ) {
      setErrorText(d.invalidOfferAmountErr || sm.invalidCustomPriceErr)
      return null
    }

    setErrorText(null)
    return guardrails.allowNegotiation ? parsedCash : guardrails.requiredCash
  }

  const handleRequestConfirm = (
    targetMode: "send_to_seller" | "direct_accept_deal"
  ) => {
    const validCash = validateOfferInputs()
    if (validCash === null) return
    setConfirmAction(targetMode)
  }

  const handleConfirmExecute = () => {
    if (!confirmAction || !selectedLead || !selectedUnit) return
    const validCash = validateOfferInputs()
    if (validCash === null) return

    const chosenMode = confirmAction
    startTransition(async () => {
      const res = await adminCreateOfficialOfferAction({
        propertyId: String(selectedUnit.id),
        leadId: String(selectedLead.id),
        offeredCash: validCash,
        paymentReadiness: readiness,
        mode: chosenMode,
      })

      if (!res.success) {
        setErrorText(res.error || d.actionErrorFallback)
        setConfirmAction(null)
        return
      }

      setConfirmAction(null)
      onSuccess?.({
        offerId: res.offerId,
        isDirectDeal: Boolean(res.isDirectDeal),
      })
      onClose()
      router.refresh()
    })
  }

  const buyerStepTitle = preselectedUnitId
    ? stripStepPrefix(d.selectBuyerLabel)
    : d.selectBuyerLabel
  const unitStepTitle = preselectedLeadId
    ? stripStepPrefix(d.selectUnitLabel)
    : d.selectUnitLabel

  const emptyTitle =
    !selectedLead && !selectedUnit
      ? d.phoneEmptySelectBothTitle
      : !selectedUnit
        ? d.phoneEmptySelectUnitTitle
        : d.phoneEmptySelectBuyerTitle

  const emptySubtitle =
    !selectedLead && !selectedUnit
      ? d.phoneEmptySelectBothSub
      : !selectedUnit
        ? d.phoneEmptySelectUnitSub
        : d.phoneEmptySelectBuyerSub

  const showBothPickers = !preselectedLeadId && !preselectedUnitId
  const hidePickers = Boolean(preselectedLeadId && preselectedUnitId)
  const canOpenOfferStep = Boolean(selectedLead && selectedUnit && guardrails)
  const BackIcon = dir === "rtl" ? ArrowRight : ArrowLeft

  const displayFinalAmount = guardrails
    ? guardrails.allowNegotiation
      ? cashStr || guardrails.requiredCash.toLocaleString("en-US")
      : guardrails.requiredCash.toLocaleString("en-US")
    : ""

  const selectedUnitCode = selectedUnit
    ? deriveShortCode(selectedUnit.id, selectedUnit.code)
    : ""

  const sellerDisplayName = selectedUnit?.name || d.sellerFallback

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
        <DialogContent
          dir={dir}
          className={`flex max-h-[92dvh] w-[96vw] max-w-none flex-col gap-0 overflow-hidden rounded-2xl p-0 text-start ${
            hidePickers
              ? "sm:max-w-lg"
              : "sm:max-w-4xl lg:max-w-5xl xl:max-w-[1120px] md:h-[min(86dvh,780px)]"
          }`}
        >
          {/* الهيدر الثابت */}
          <DialogHeader className="shrink-0 space-y-0 border-b border-slate-200/80 bg-white px-5 py-4 pe-14 text-start sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#eaf8f2] text-[#007a5a]">
                  <PhoneCall className="size-5" />
                </span>
                <div className="min-w-0">
                  <DialogTitle className="text-base font-black text-[#0f1d40] sm:text-lg">
                    {d.phoneModalTitle}
                  </DialogTitle>
                  <DialogDescription className="mt-0.5 text-start text-xs text-slate-500">
                    {d.phoneModalSubtitle}
                  </DialogDescription>
                </div>
              </div>

              {/* شريط المشتري المحدد مسبقاً مدمج بأناقة في الهيدر */}
              {preselectedLeadId && selectedLead && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200/90 bg-[#eaf8f2]/75 px-3.5 py-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#0f1d40]">
                    <User className="size-3.5 shrink-0 text-[#007a5a]" />
                    <span>{selectedLead.name}</span>
                  </span>
                  <span className="text-slate-300">|</span>
                  <span
                    dir="ltr"
                    className="inline-flex items-center gap-1 font-mono text-[11.5px] font-semibold text-slate-600"
                  >
                    <Phone className="size-3 shrink-0 text-slate-400" />
                    <span>{selectedLead.phone}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-0.5 text-[11.5px]">
                    <Wallet className="size-3 text-[#007a5a]" />
                    <span className="font-bold text-slate-500">
                      {leadsAdmin.cashLabel}
                    </span>
                    <strong
                      dir="ltr"
                      className="font-black text-[#007a5a] tabular-nums"
                    >
                      {cur}
                      {Number(
                        selectedLead.available_cash || selectedLead.budget || 0
                      ).toLocaleString("en-US")}
                    </strong>
                  </span>
                  {Number(selectedLead.max_installment || 0) > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-0.5 text-[11.5px]">
                      <span className="font-bold text-slate-500">
                        {leadsAdmin.installmentLabel}
                      </span>
                      <strong
                        dir="ltr"
                        className="font-extrabold text-[#0f1d40] tabular-nums"
                      >
                        {cur}
                        {Number(selectedLead.max_installment).toLocaleString(
                          "en-US"
                        )}
                      </strong>
                    </span>
                  )}
                </div>
              )}

              {/* شريط الوحدة المحددة مسبقاً */}
              {preselectedUnitId && selectedUnit && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2">
                  <span
                    dir="ltr"
                    className="rounded-md bg-[#0f1d40] px-2 py-0.5 font-mono text-[11px] font-bold text-white"
                  >
                    {selectedUnitCode}
                  </span>
                  <strong className="text-xs font-black text-[#0f1d40]">
                    {selectedUnit.project_name || d.unitFallback}
                  </strong>
                  <span className="text-[11px] font-semibold text-slate-500">
                    · {formatCleanArea(selectedUnit.area, locale)}
                  </span>
                  <strong
                    dir="ltr"
                    className="text-sm font-black text-[#007a5a] tabular-nums"
                  >
                    {cur}
                    {Number(selectedUnit.paid_amount || 0).toLocaleString(
                      "en-US"
                    )}
                  </strong>
                  <a
                    href={`/opportunities/${selectedUnit.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-[#0f1d40] hover:border-[#007a5a] hover:text-[#007a5a]"
                  >
                    <ExternalLink className="size-3 text-[#007a5a]" />
                    <span>{d.phoneViewUnitOnSiteBtn}</span>
                  </a>
                </div>
              )}
            </div>

            {/* شريط التنقل بين الخطوتين على الموبايل فقط */}
            {!hidePickers && (
              <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 md:hidden">
                <button
                  type="button"
                  onClick={() => setMobileStep("pick")}
                  className={`rounded-lg py-1.5 text-[11px] font-extrabold transition ${
                    mobileStep === "pick"
                      ? "bg-white text-[#0f1d40] shadow-2xs"
                      : "text-slate-500"
                  }`}
                >
                  {showBothPickers
                    ? d.phoneMobileStepPickBoth
                    : d.phoneMobileStepPick}
                </button>
                <button
                  type="button"
                  disabled={!canOpenOfferStep}
                  onClick={() => canOpenOfferStep && setMobileStep("offer")}
                  className={`rounded-lg py-1.5 text-[11px] font-extrabold transition disabled:opacity-40 ${
                    mobileStep === "offer"
                      ? "bg-[#007a5a] text-white shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  {d.phoneMobileStepOffer}
                </button>
              </div>
            )}
          </DialogHeader>

          {/* المحتوى الرئيسي: تقسيم نظيف بعمودين مستقلين بدون Scroll مزدوج */}
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-12 md:overflow-hidden">
            {/* عمود الاختيار (يمين في العربي) */}
            {!hidePickers && (
              <div
                className={`min-h-0 flex-col bg-slate-50/50 md:col-span-7 md:flex md:overflow-hidden ${
                  mobileStep === "pick" ? "flex" : "hidden"
                }`}
              >
                <div className="flex min-h-0 flex-1 flex-col divide-y divide-slate-200/70 overflow-y-auto">
                  {!preselectedLeadId && (
                    <div
                      className={`flex flex-col ${
                        showBothPickers ? "shrink-0" : "min-h-0 flex-1"
                      }`}
                    >
                      <div className="sticky top-0 z-10 space-y-2.5 border-b border-slate-200/70 bg-slate-50/95 px-5 py-3.5 backdrop-blur-xs">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs font-black text-[#0f1d40]">
                            <User className="size-4 text-[#007a5a]" />
                            <span>{buyerStepTitle}</span>
                          </label>
                          <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200 tabular-nums">
                            {filteredLeads.length}
                          </span>
                        </div>

                        <div className="relative">
                          <Search className="pointer-events-none absolute top-1/2 end-3.5 size-4 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            value={buyerQuery}
                            onChange={(e) => setBuyerQuery(e.target.value)}
                            placeholder={d.searchBuyerPlaceholder}
                            className="h-10 w-full rounded-xl border border-slate-200 bg-white ps-3.5 pe-10 text-xs font-semibold shadow-2xs focus:border-[#007a5a] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div
                        className={`space-y-2.5 p-4 sm:px-5 ${
                          showBothPickers ? "max-h-56 overflow-y-auto" : ""
                        }`}
                      >
                        {filteredLeads.length === 0 ? (
                          <p className="rounded-xl border border-dashed border-slate-200 bg-white py-8 text-center text-xs font-semibold text-slate-400">
                            {d.noBuyersMatch}
                          </p>
                        ) : (
                          filteredLeads.map((l) => {
                            const isPicked =
                              String(l.id) === String(resolvedLeadId)
                            return (
                              <button
                                key={l.id}
                                type="button"
                                onClick={() => handleSelectLead(l)}
                                className={`flex w-full min-w-0 items-center justify-between gap-3 rounded-xl border p-3.5 text-start transition ${
                                  isPicked
                                    ? "border-[#007a5a] bg-[#eaf8f2]/85 ring-2 ring-[#007a5a]/20"
                                    : "border-slate-200/90 bg-white hover:border-slate-300 hover:shadow-2xs"
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-black text-[#0f1d40]">
                                    {l.name}
                                  </p>
                                  <p
                                    dir="ltr"
                                    className="mt-0.5 truncate font-mono text-xs text-slate-500"
                                  >
                                    {l.phone}
                                  </p>
                                </div>
                                <div className="flex shrink-0 items-center gap-2.5">
                                  <span
                                    dir="ltr"
                                    className="text-sm font-black text-[#007a5a] tabular-nums"
                                  >
                                    {cur}
                                    {Number(
                                      l.available_cash || l.budget || 0
                                    ).toLocaleString("en-US")}
                                  </span>
                                  {isPicked && (
                                    <span className="flex size-5.5 items-center justify-center rounded-full bg-[#007a5a] text-white">
                                      <Check className="size-3.5 stroke-[2.8]" />
                                    </span>
                                  )}
                                </div>
                              </button>
                            )
                          })
                        )}
                      </div>
                    </div>
                  )}

                  {!preselectedUnitId && (
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="sticky top-0 z-10 space-y-2.5 border-b border-slate-200/70 bg-slate-50/95 px-5 py-3.5 backdrop-blur-xs">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs font-black text-[#0f1d40]">
                            <Building2 className="size-4 text-[#007a5a]" />
                            <span>{unitStepTitle}</span>
                          </label>
                          <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200 tabular-nums">
                            {filteredUnits.length}
                          </span>
                        </div>

                        <div className="relative">
                          <Search className="pointer-events-none absolute top-1/2 end-3.5 size-4 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            value={unitQuery}
                            onChange={(e) => setUnitQuery(e.target.value)}
                            placeholder={d.searchUnitPlaceholder}
                            className="h-10 w-full rounded-xl border border-slate-200 bg-white ps-3.5 pe-10 text-xs font-semibold shadow-2xs focus:border-[#007a5a] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="space-y-3 p-4 sm:px-5">
                        {filteredUnits.length === 0 ? (
                          <p className="rounded-xl border border-dashed border-slate-200 bg-white py-10 text-center text-xs font-semibold text-slate-400">
                            {d.noUnitsMatch}
                          </p>
                        ) : (
                          filteredUnits.map((u) => {
                            const isPicked =
                              String(u.id) === String(resolvedUnitId)
                            const code = deriveShortCode(u.id, u.code)
                            const activeOffers =
                              unitActiveOffersMap.get(String(u.id)) || []
                            const topCash =
                              activeOffers.length > 0
                                ? Number(activeOffers[0].offered_cash || 0)
                                : 0
                            const cleanArea = formatCleanArea(u.area, locale)
                            const uGuard = getUnitPricingGuardrails(u)
                            const matchScore =
                              unitMatchScoreMap.get(String(u.id)) || 0

                            return (
                              <div
                                key={u.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => handleSelectUnit(u)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault()
                                    handleSelectUnit(u)
                                  }
                                }}
                                className={`cursor-pointer rounded-2xl border p-4 text-start transition ${
                                  isPicked
                                    ? "border-[#007a5a] bg-[#eaf8f2]/80 ring-2 ring-[#007a5a]/20"
                                    : "border-slate-200/90 bg-white hover:border-slate-300 hover:shadow-xs"
                                }`}
                              >
                                {/* الصف الأول: الكود + المشروع + التوافق | السعر */}
                                <div className="flex items-start justify-between gap-3">
                                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                                    <span
                                      dir="ltr"
                                      className="shrink-0 rounded-md bg-[#0f1d40] px-2 py-0.5 font-mono text-[10.5px] font-bold text-white"
                                    >
                                      {code}
                                    </span>
                                    <span className="text-sm font-black text-[#0f1d40]">
                                      {u.project_name || d.unitFallback}
                                    </span>
                                    {matchScore >= 60 && (
                                      <span
                                        className={`shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-extrabold ${
                                          matchScore >= 80
                                            ? "bg-[#007a5a] text-white"
                                            : "bg-emerald-50 text-[#007a5a] ring-1 ring-emerald-200"
                                        }`}
                                      >
                                        🎯 {sm.matchScorePrefix} {matchScore}%
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex shrink-0 items-center gap-2">
                                    <span
                                      dir="ltr"
                                      className="text-base font-black text-[#007a5a] tabular-nums"
                                    >
                                      {cur}
                                      {Number(
                                        u.paid_amount || 0
                                      ).toLocaleString("en-US")}
                                    </span>
                                    {isPicked && (
                                      <span className="flex size-5.5 items-center justify-center rounded-full bg-[#007a5a] text-white">
                                        <Check className="size-3.5 stroke-[2.8]" />
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {/* الصف الثاني: المنطقة · المالك · الشارات */}
                                <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-slate-600">
                                  <span className="inline-flex items-center gap-1 font-semibold">
                                    <MapPin className="size-3.5 shrink-0 text-[#007a5a]" />
                                    <span>{cleanArea}</span>
                                  </span>
                                  <span className="text-slate-300">·</span>
                                  <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                                    <User className="size-3 shrink-0 text-slate-400" />
                                    <span>{u.name}</span>
                                  </span>
                                  {uGuard.allowNegotiation && (
                                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10.5px] font-bold text-amber-800 ring-1 ring-amber-200/80">
                                      {sm.negotiableUnitBadge}
                                    </span>
                                  )}
                                  {activeOffers.length > 0 && (
                                    <span className="inline-flex items-center gap-1 rounded-md bg-purple-50 px-2 py-0.5 text-[10.5px] font-extrabold text-purple-900 ring-1 ring-purple-200/80">
                                      <FileText className="size-3 shrink-0 text-purple-600" />
                                      <span>
                                        {activeOffers.length === 1
                                          ? formatTemplate(
                                              d.phoneUnitOffersSingle,
                                              {
                                                amount: `${cur}${topCash.toLocaleString("en-US")}`,
                                              }
                                            )
                                          : formatTemplate(
                                              d.phoneUnitOffersMulti,
                                              {
                                                count: activeOffers.length,
                                                amount: `${cur}${topCash.toLocaleString("en-US")}`,
                                              }
                                            )}
                                      </span>
                                    </span>
                                  )}
                                </div>

                                {/* الصف الثالث: أزرار سريعة مريحة بدون أي تزاحم */}
                                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
                                  <a
                                    href={`/admin/properties?q=${encodeURIComponent(code)}&unitId=${encodeURIComponent(u.id)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-[11px] font-bold text-[#0f1d40] transition hover:border-[#0f1d40] hover:bg-[#0f1d40] hover:text-white"
                                  >
                                    <Building2 className="size-3.5" />
                                    <span>{d.phoneUnitDetailsAdminBtn}</span>
                                  </a>

                                  <a
                                    href={`/opportunities/${u.id}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-700 transition hover:border-[#007a5a] hover:text-[#007a5a]"
                                  >
                                    <ExternalLink className="size-3.5 text-[#007a5a]" />
                                    <span>{d.phoneViewUnitOnSiteBtn}</span>
                                  </a>
                                </div>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {canOpenOfferStep && (
                  <div className="shrink-0 border-t border-slate-200 bg-white p-3 md:hidden">
                    <button
                      type="button"
                      onClick={() => setMobileStep("offer")}
                      className="inline-flex h-10.5 w-full items-center justify-center gap-2 rounded-xl bg-[#007a5a] text-xs font-extrabold text-white shadow-xs"
                    >
                      <span>{d.phoneContinueToOfferBtn}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* عمود تفاصيل العرض والتنفيذ (يسار في العربي) */}
            <div
              className={`min-h-0 flex-col bg-white md:flex md:overflow-y-auto md:border-s md:border-slate-200/80 ${
                hidePickers ? "md:col-span-12" : "md:col-span-5"
              } ${hidePickers || mobileStep === "offer" ? "flex" : "hidden"}`}
            >
              {selectedLead && selectedUnit && guardrails ? (
                <div className="flex flex-1 flex-col justify-between gap-5 p-5 sm:p-6">
                  <div className="space-y-4">
                    {/* رجوع للموبايل فقط */}
                    {!hidePickers && (
                      <button
                        type="button"
                        onClick={() => setMobileStep("pick")}
                        className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#007a5a] md:hidden"
                      >
                        <BackIcon className="size-4" />
                        <span>
                          {preselectedUnitId
                            ? d.phoneChangeBuyerBtn
                            : d.phoneChangeUnitBtn}
                        </span>
                      </button>
                    )}

                    {/* ملخص الوحدة المختارة + بيانات المالك */}
                    <div className="rounded-2xl border border-emerald-200/80 bg-[#eaf8f2]/55 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          dir="ltr"
                          className="rounded-md bg-[#0f1d40] px-2.5 py-0.5 font-mono text-[11px] font-bold text-white"
                        >
                          {selectedUnitCode}
                        </span>
                        <span
                          dir="ltr"
                          className="text-lg font-black text-[#007a5a] tabular-nums"
                        >
                          {cur}
                          {guardrails.requiredCash.toLocaleString("en-US")}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-black text-[#0f1d40]">
                        {selectedUnit.project_name || d.unitFallback}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-slate-600">
                        <span>{formatCleanArea(selectedUnit.area, locale)}</span>
                        <span className="text-slate-300">·</span>
                        <span>{sellerDisplayName}</span>
                      </div>
                      {selectedUnit.phone && (
                        <p
                          dir="ltr"
                          className="mt-1.5 inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-600"
                        >
                          <Phone className="size-3.5 text-[#007a5a]" />
                          <span>{selectedUnit.phone}</span>
                        </p>
                      )}
                    </div>

                    {/* شريط عروض الوحدة */}
                    {selectedUnitActiveOffers.length > 0 && (
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-purple-200 bg-purple-50/80 px-3.5 py-3 text-xs text-purple-950">
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText className="size-4 shrink-0 text-purple-600" />
                          <span className="leading-snug font-bold">
                            {selectedUnitActiveOffers.length === 1
                              ? formatTemplate(d.phoneUnitOffersDetailSingle, {
                                  amount: `${cur}${selectedUnitTopOfferCash.toLocaleString("en-US")}`,
                                })
                              : formatTemplate(d.phoneUnitOffersDetailMulti, {
                                  count: selectedUnitActiveOffers.length,
                                  amount: `${cur}${selectedUnitTopOfferCash.toLocaleString("en-US")}`,
                                })}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setUnitOffersOpen(true)}
                          className="shrink-0 rounded-lg border border-purple-300 bg-white px-3 py-1.5 text-[11px] font-extrabold text-purple-800 shadow-2xs transition hover:bg-purple-700 hover:text-white"
                        >
                          {d.phoneViewUnitOffersLink}
                        </button>
                      </div>
                    )}

                    {/* مبلغ العرض */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-black text-[#0f1d40]">
                          {d.offeredCashHeader} ({cur})
                        </label>
                        {guardrails.allowNegotiation ? (
                          <span className="rounded-md bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-900">
                            🔒 {d.secretSellerMinLabel}:{" "}
                            <strong dir="ltr">
                              {cur}
                              {guardrails.minAllowedOfferCash.toLocaleString(
                                "en-US"
                              )}
                            </strong>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600">
                            <Lock className="size-3" />
                            <span>{sm.fixedPriceUnitBadge}</span>
                          </span>
                        )}
                      </div>

                      <input
                        type="text"
                        dir="ltr"
                        readOnly={!guardrails.allowNegotiation}
                        value={displayFinalAmount}
                        onChange={(e) => {
                          const digits = toEnglishDigits(
                            e.target.value
                          ).replace(/\D/g, "")
                          setCashStr(
                            digits ? Number(digits).toLocaleString("en-US") : ""
                          )
                          setErrorText(null)
                        }}
                        className={`h-12 w-full rounded-xl border px-4 text-lg font-black text-[#0f1d40] focus:outline-none ${
                          guardrails.allowNegotiation
                            ? "border-emerald-400 bg-white focus:border-[#007a5a] focus:ring-2 focus:ring-[#007a5a]/15"
                            : "cursor-not-allowed border-slate-200 bg-slate-100"
                        }`}
                      />
                    </div>

                    {/* جاهزية الدفع */}
                    <div className="space-y-2">
                      <span className="block text-xs font-extrabold text-slate-600">
                        {d.readinessLabel}
                      </span>
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            ["48h", d.readiness48h],
                            ["1_week", d.readiness1Week],
                            ["2_weeks", d.readiness2Weeks],
                          ] as const
                        ).map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setReadiness(k)}
                            className={`rounded-xl border px-2.5 py-2.5 text-xs font-extrabold transition ${
                              readiness === k
                                ? "border-[#007a5a] bg-[#007a5a] text-white shadow-2xs"
                                : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white"
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    {errorText && (
                      <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-600">
                        {errorText}
                      </p>
                    )}
                  </div>

                  {/* زرارين واضحين ومريحين في أسفل العمود */}
                  <div className="space-y-2.5 border-t border-slate-100 pt-4">
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleRequestConfirm("send_to_seller")}
                      className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0f1d40] px-4 text-xs font-black text-white shadow-sm transition hover:bg-[#1e293b] disabled:opacity-50 sm:text-[13px]"
                    >
                      <Send className="size-4 shrink-0" />
                      <span>{d.offerModeSendLabel}</span>
                      <span
                        dir="ltr"
                        className="rounded-md bg-white/15 px-2 py-0.5 font-mono text-xs font-bold"
                      >
                        {cur}
                        {displayFinalAmount}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleRequestConfirm("direct_accept_deal")}
                      className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#007a5a] px-4 text-xs font-black text-white shadow-sm transition hover:bg-[#006248] disabled:opacity-50 sm:text-[13px]"
                    >
                      <Handshake className="size-4 shrink-0" />
                      <span>{d.offerModeDirectLabel}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                  <span className="flex size-14 items-center justify-center rounded-2xl bg-[#eaf8f2] text-[#007a5a]">
                    <Sparkles className="size-7" />
                  </span>
                  <h4 className="mt-4 text-base font-black text-[#0f1d40]">
                    {emptyTitle}
                  </h4>
                  <p className="mt-2 max-w-[290px] text-xs leading-relaxed font-medium text-slate-500">
                    {emptySubtitle}
                  </p>
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* نافذة التأكيد المنبثقة (قبول / تراجع) */}
      <Dialog
        open={confirmAction !== null}
        onOpenChange={(v) => !v && !isPending && setConfirmAction(null)}
      >
        <DialogContent
          dir={dir}
          className="w-[92vw] max-w-md rounded-2xl p-5 text-start"
        >
          <DialogHeader className="text-start">
            <div className="flex items-center gap-2.5">
              <span
                className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${
                  confirmAction === "direct_accept_deal"
                    ? "bg-amber-100 text-amber-700"
                    : "bg-slate-100 text-[#0f1d40]"
                }`}
              >
                {confirmAction === "direct_accept_deal" ? (
                  <AlertTriangle className="size-5" />
                ) : (
                  <Send className="size-4.5" />
                )}
              </span>
              <DialogTitle className="text-sm font-black text-[#0f1d40] sm:text-base">
                {confirmAction === "direct_accept_deal"
                  ? d.phoneConfirmDirectTitle
                  : d.phoneConfirmSendTitle}
              </DialogTitle>
            </div>
          </DialogHeader>

          <div className="mt-2 space-y-2 text-xs leading-relaxed">
            {confirmAction === "direct_accept_deal" ? (
              <>
                <p className="font-bold text-[#0f1d40]">
                  {formatTemplate(d.phoneConfirmDirectSummary, {
                    buyer: selectedLead?.name || d.buyerFallback,
                    seller: sellerDisplayName,
                    amount: `${cur}${displayFinalAmount}`,
                  })}
                </p>
                <p className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 font-semibold text-amber-950">
                  {d.offerModeDirectWarn}
                </p>
              </>
            ) : (
              <p className="font-semibold text-slate-600">
                {formatTemplate(d.phoneConfirmSendSummary, {
                  buyer: selectedLead?.name || d.buyerFallback,
                  seller: sellerDisplayName,
                  amount: `${cur}${displayFinalAmount}`,
                })}
              </p>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={isPending}
              onClick={handleConfirmExecute}
              className={`inline-flex h-10.5 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-black text-white shadow-xs transition disabled:opacity-50 ${
                confirmAction === "direct_accept_deal"
                  ? "bg-[#007a5a] hover:bg-[#006248]"
                  : "bg-[#0f1d40] hover:bg-[#1e293b]"
              }`}
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : confirmAction === "direct_accept_deal" ? (
                <Handshake className="size-4" />
              ) : (
                <Check className="size-4" />
              )}
              <span>
                {confirmAction === "direct_accept_deal"
                  ? d.phoneConfirmDirectBtn
                  : d.phoneConfirmSendBtn}
              </span>
            </button>

            <button
              type="button"
              disabled={isPending}
              onClick={() => setConfirmAction(null)}
              className="inline-flex h-10.5 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              {d.confirmBackBtn}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* نافذة العروض النشطة على الوحدة */}
      <Dialog open={unitOffersOpen} onOpenChange={setUnitOffersOpen}>
        <DialogContent
          dir={dir}
          className="flex max-h-[85dvh] w-[94vw] max-w-lg flex-col overflow-hidden rounded-2xl p-0 text-start"
        >
          <DialogHeader className="shrink-0 border-b border-slate-100 bg-white px-5 pt-5 pb-3.5 text-start">
            <div className="flex flex-wrap items-center gap-2">
              <FileText className="size-4.5 text-[#007a5a]" />
              <DialogTitle className="text-sm font-black text-[#0f1d40] sm:text-base">
                {offersLog.title}:{" "}
                <span className="text-[#007a5a]">
                  {selectedUnit?.project_name || d.unitFallback}
                </span>
              </DialogTitle>
              {selectedUnitCode && (
                <span
                  dir="ltr"
                  className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-[#0f1d40]"
                >
                  {selectedUnitCode}
                </span>
              )}
            </div>
            <DialogDescription className="mt-1 text-start text-xs text-slate-500">
              {offersLog.subtitle}
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-50/50 p-4">
            {selectedUnitActiveOffers.length === 0 ? (
              <p className="py-8 text-center text-xs font-semibold text-slate-400">
                {offersLog.emptyText}
              </p>
            ) : (
              selectedUnitActiveOffers.map((o) => {
                const { name, phone } = resolveOfferBuyer(o)
                const cleanPhone = String(phone || "").replace(/\D/g, "")
                const st = o._resolvedStatus || resolveOfferStatus(o)
                const statusBadge =
                  st === "pending_admin"
                    ? sm.offerPendingAdminTag
                    : st === "counter_offered"
                      ? sm.offerCounterTag
                      : sm.offerPendingTag
                const statusColor =
                  st === "pending_admin"
                    ? "bg-amber-50 text-amber-800 border-amber-200"
                    : st === "counter_offered"
                      ? "bg-purple-50 text-purple-800 border-purple-200"
                      : "bg-sky-50 text-sky-800 border-sky-200"

                return (
                  <div
                    key={o.id}
                    className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-black text-[#0f1d40]">
                          {name}
                        </p>
                        {phone && (
                          <p
                            dir="ltr"
                            className="mt-0.5 font-mono text-[11px] font-semibold text-slate-500"
                          >
                            {phone}
                          </p>
                        )}
                      </div>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-extrabold ${statusColor}`}
                      >
                        {statusBadge}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
                      <div>
                        <span className="block text-[10.5px] font-bold text-slate-500">
                          {offersLog.buyerOfferedShort}
                        </span>
                        <strong
                          dir="ltr"
                          className="text-sm font-black text-[#007a5a] tabular-nums"
                        >
                          {cur}
                          {Number(o.offered_cash || 0).toLocaleString("en-US")}
                        </strong>
                      </div>

                      {Number(o.seller_counter_cash || 0) > 0 && (
                        <div>
                          <span className="block text-[10.5px] font-bold text-slate-500">
                            {offersLog.ownerCounterShort}
                          </span>
                          <strong
                            dir="ltr"
                            className="text-sm font-black text-purple-700 tabular-nums"
                          >
                            {cur}
                            {Number(o.seller_counter_cash).toLocaleString(
                              "en-US"
                            )}
                          </strong>
                        </div>
                      )}

                      {o.created_at && (
                        <span className="font-mono text-[10.5px] font-semibold text-slate-400">
                          {formatShortDate(o.created_at)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {cleanPhone && (
                        <a
                          href={`https://wa.me/${cleanPhone}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#25D366] px-3 text-[11px] font-extrabold text-white transition hover:bg-[#1ebe5d]"
                        >
                          <MessageCircle className="size-3.5" />
                          <span>{d.buyerWaBtn}</span>
                        </a>
                      )}

                      <Link
                        href={`/admin/offers?q=${encodeURIComponent(selectedUnitCode)}`}
                        onClick={() => {
                          setUnitOffersOpen(false)
                          onClose()
                        }}
                        className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#0f1d40] px-3 text-[11px] font-extrabold text-white transition hover:bg-[#1e293b]"
                      >
                        <FileText className="size-3.5" />
                        <span>{offersLog.openOfferBtn}</span>
                      </Link>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}