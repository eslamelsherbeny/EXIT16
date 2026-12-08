"use client"

import { useMemo, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  Handshake,
  Info,
  Loader2,
  Lock,
  MessageCircle,
  Phone,
  Search,
  Send,
  Sparkles,
  Star,
  Wallet,
  XCircle,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { getLocalizedGeorgiaAreaName } from "@/components/shared/georgia-areas"
import { getCurrencySymbol, useTranslation } from "@/lib/i18n/provider"
import {
  calculateSmartMatch,
  getUnitPricingGuardrails,
  type MatchableBuyer,
  type MatchableUnit,
} from "@/lib/properties/matcher"
import {
  adminCreateOfficialOfferAction,
  adminSendBulkRecommendationsAction,
  adminSendRecommendationAction,
  adminWithdrawPendingOfferAction,
} from "@/actions/admin-offer-actions"

const PENDING_ADMIN_TAG = "__PENDING_ADMIN_VERIFICATION__"
const PRIORITY_RETURNED_TAG = "__PRIORITY_FROM_BACKUP__"
const AUTO_PUBLISH_THRESHOLD = 80
const SITE_FALLBACK_ORIGIN = "https://dualdealz.com"

const CLOSED_LEAD_STATUSES = new Set([
  "closed",
  "archived",
  "completed",
  "sold",
  "purchased",
  "cancelled",
  "deleted",
])

function toAsciiDigits(raw: string): string {
  return String(raw || "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
}

function deriveShortUnitCode(id: string, dbCode?: string | null) {
  if (dbCode && String(dbCode).trim()) return String(dbCode).trim()
  const numericCode = String(id || "")
    .replace(/\D/g, "")
    .slice(0, 5)
  const fallbackCode = String(id || "")
    .slice(0, 5)
    .toUpperCase()
  return `U-${numericCode.length >= 4 ? numericCode : fallbackCode}`
}

function isUnitEligibleForSmartMatch(status?: string | null): boolean {
  const clean = String(status || "active").trim().toLowerCase()
  return (
    clean === "active" ||
    clean === "approved" ||
    clean === "published" ||
    clean === "offer_received"
  )
}

function isSameBuyerOffer(offer: any, buyer: MatchableBuyer): boolean {
  if (!offer || !buyer) return false
  if (String(offer.lead_id || "") === String(buyer.id)) return true
  if (
    buyer.user_id &&
    offer.buyer_user_id &&
    String(offer.buyer_user_id) === String(buyer.user_id)
  ) {
    return true
  }
  const bDigits = String(buyer.phone || "").replace(/\D/g, "")
  const oDigits = String(offer.buyer_phone || "").replace(/\D/g, "")
  if (
    bDigits.length >= 8 &&
    oDigits.length >= 8 &&
    bDigits.slice(-8) === oDigits.slice(-8)
  ) {
    return true
  }
  return false
}

function cleanAreaName(rawArea: string | null | undefined, locale: string) {
  const localized = getLocalizedGeorgiaAreaName(rawArea, locale as any)
  if (locale === "ar") {
    return localized.replace(/\s*\([A-Za-z0-9\s/-]+\)\s*$/g, "").trim()
  }
  return localized
}

function formatReasonForAdmin(
  text: string,
  locale: string,
  matcherDict: Record<string, any>,
  smDict: Record<string, any>
): string {
  let formatted = text
  if (matcherDict?.cashExact && smDict?.adminCashMatch) {
    formatted = formatted.replace(matcherDict.cashExact, smDict.adminCashMatch)
  }
  if (matcherDict?.cashSlightlyHigher && smDict?.adminCashHigher) {
    formatted = formatted.replace(
      matcherDict.cashSlightlyHigher,
      smDict.adminCashHigher
    )
  }
  if (matcherDict?.instMatch && smDict?.adminInstMatch) {
    formatted = formatted.replace(matcherDict.instMatch, smDict.adminInstMatch)
  }
  if (matcherDict?.instHigher && smDict?.adminInstHigher) {
    formatted = formatted.replace(
      matcherDict.instHigher,
      smDict.adminInstHigher
    )
  }
  if (matcherDict?.buyerAskedRooms && smDict?.adminBuyerAskedRooms) {
    formatted = formatted.replace(
      `(${matcherDict.buyerAskedRooms} `,
      `(${smDict.adminBuyerAskedRooms} `
    )
  }
  if (locale === "ar") {
    formatted = formatted.replace(/\s*\([A-Za-z0-9\s/-]+\)\s*$/g, "")
  }
  return formatted
}

function resolveEffectiveOfferStatus(offer: any): string {
  if (!offer) return ""
  const diffs = Array.isArray(offer.diff_reasons) ? offer.diff_reasons : []
  if (
    offer.status === "pending_admin" ||
    (offer.status === "recommended" &&
      (offer.initiated_by === "buyer" || diffs.includes(PENDING_ADMIN_TAG)))
  ) {
    return "pending_admin"
  }
  return offer.status || "recommended"
}

function isNegotiatingStatus(status: string): boolean {
  return (
    status === "pending_admin" ||
    status === "pending_seller" ||
    status === "counter_offered"
  )
}

function resolveOfferRoute(status: string, offerId: string): string {
  if (status === "accepted" || status === "unit_locked") {
    return `/admin/deals?offerId=${offerId}`
  }
  return `/admin/offers?offerId=${offerId}`
}

function getNegotiationBadgeText(
  locale: string,
  count: number,
  maxCash: number,
  cur: string
): string {
  const formatted = `${cur}${maxCash.toLocaleString("en-US")}`
  if (locale === "ar") {
    return `قيد التفاوض (${count}) · أعلى عرض ${formatted}`
  }
  if (locale === "ru") {
    return `В переговорах (${count}) · макс. ${formatted}`
  }
  if (locale === "ka") {
    return `მოლაპარაკებაშია (${count}) · მაქს. ${formatted}`
  }
  return `In Negotiation (${count}) · Top offer ${formatted}`
}

function UnitNegotiabilityBadge({
  unit,
  cur,
  sm,
}: {
  unit: MatchableUnit
  cur: string
  sm: Record<string, any>
}) {
  const guardrails = getUnitPricingGuardrails(unit)
  if (guardrails.allowNegotiation) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-extrabold text-amber-900">
        <span>💬 {sm.negotiableUnitBadge}</span>
        <span className="text-amber-700/80">·</span>
        <span>
          {sm.sellerMinFloorHint}:{" "}
          <strong dir="ltr" className="inline-block">
            {cur}
            {guardrails.minAllowedOfferCash.toLocaleString("en-US")}
          </strong>
        </span>
      </span>
    )
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
      <Lock className="size-3 shrink-0 text-slate-500" />
      <span>{sm.fixedPriceUnitBadge}</span>
    </span>
  )
}

function InlineOfferComposer({
  unit,
  buyerName,
  cur,
  sm,
  mode,
  setMode,
  dealMode,
  setDealMode,
  customPriceStr,
  setCustomPriceStr,
  errorText,
  isBusy,
  onConfirm,
  onCancel,
}: {
  unit: MatchableUnit
  buyerName: string
  cur: string
  sm: Record<string, any>
  mode: "full" | "custom"
  setMode: (m: "full" | "custom") => void
  dealMode: "send_to_seller" | "direct_accept_deal"
  setDealMode: (m: "send_to_seller" | "direct_accept_deal") => void
  customPriceStr: string
  setCustomPriceStr: (s: string) => void
  errorText: string | null
  isBusy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const guardrails = getUnitPricingGuardrails(unit)

  return (
    <div className="mt-3 rounded-xl border border-emerald-200 bg-[#eaf8f2]/70 p-3 text-xs">
      <p className="font-black text-[#0f1d40]">
        {sm.offerBoxTitle} ({buyerName})
      </p>

      {guardrails.allowNegotiation ? (
        <div className="mt-2.5 space-y-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setMode("full")}
              className={`rounded-lg border px-3 py-2 text-start text-[11px] font-extrabold transition ${
                mode === "full"
                  ? "border-[#007a5a] bg-[#007a5a] text-white shadow-2xs"
                  : "border-slate-200 bg-white text-[#0f1d40] hover:border-[#007a5a]"
              }`}
            >
              <div>{sm.fullPriceChoice}</div>
              <div
                dir="ltr"
                className={`mt-0.5 inline-block font-mono text-xs ${
                  mode === "full" ? "text-emerald-100" : "text-[#007a5a]"
                }`}
              >
                {cur}
                {guardrails.requiredCash.toLocaleString("en-US")}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setMode("custom")}
              className={`rounded-lg border px-3 py-2 text-start text-[11px] font-extrabold transition ${
                mode === "custom"
                  ? "border-[#007a5a] bg-[#007a5a] text-white shadow-2xs"
                  : "border-slate-200 bg-white text-[#0f1d40] hover:border-[#007a5a]"
              }`}
            >
              <div>{sm.customPriceChoice}</div>
              <div
                className={`mt-0.5 text-[10px] ${
                  mode === "custom" ? "text-emerald-100" : "text-slate-500"
                }`}
              >
                {sm.sellerMinFloorHint}:{" "}
                <span dir="ltr" className="inline-block font-mono">
                  {cur}
                  {guardrails.minAllowedOfferCash.toLocaleString("en-US")}
                </span>
              </div>
            </button>
          </div>

          {mode === "custom" && (
            <div>
              <input
                type="text"
                dir="ltr"
                value={customPriceStr}
                onChange={(e) => {
                  const digits = toAsciiDigits(e.target.value).replace(
                    /[^\d]/g,
                    ""
                  )
                  setCustomPriceStr(
                    digits ? Number(digits).toLocaleString("en-US") : ""
                  )
                }}
                placeholder={`${guardrails.minAllowedOfferCash.toLocaleString("en-US")}`}
                className="h-9 w-full rounded-lg border border-emerald-400 bg-white px-3 text-sm font-black text-[#0f1d40] focus:outline-none"
              />
            </div>
          )}
        </div>
      ) : (
        <div className="mt-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold text-slate-700">
          🔒 {sm.fixedPriceNotice}:{" "}
          <strong dir="ltr" className="inline-block text-[#007a5a]">
            {cur}
            {guardrails.requiredCash.toLocaleString("en-US")}
          </strong>
        </div>
      )}

      <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setDealMode("send_to_seller")}
          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-start text-[11px] font-extrabold transition ${
            dealMode === "send_to_seller"
              ? "border-[#0f1d40] bg-[#0f1d40] text-white"
              : "border-slate-200 bg-white text-[#0f1d40]"
          }`}
        >
          <Send className="size-3.5 shrink-0" />
          <span>{sm.offerModeSendShort}</span>
        </button>

        <button
          type="button"
          onClick={() => setDealMode("direct_accept_deal")}
          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-start text-[11px] font-extrabold transition ${
            dealMode === "direct_accept_deal"
              ? "border-[#007a5a] bg-[#007a5a] text-white"
              : "border-emerald-200 bg-white text-[#007a5a]"
          }`}
        >
          <Handshake className="size-3.5 shrink-0" />
          <span>{sm.offerModeDirectShort}</span>
        </button>
      </div>

      {dealMode === "direct_accept_deal" && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[10.5px] font-bold text-amber-900">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
          <span>{sm.directAcceptConfirmWarn}</span>
        </div>
      )}

      {errorText && (
        <p className="mt-2 text-[11px] font-extrabold text-red-600">
          {errorText}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isBusy}
          onClick={onConfirm}
          className={`inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-[11px] font-extrabold text-white transition disabled:opacity-50 ${
            dealMode === "direct_accept_deal"
              ? "bg-[#007a5a] hover:bg-[#006248]"
              : "bg-[#0f1d40] hover:bg-[#1e293b]"
          }`}
        >
          {isBusy ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : dealMode === "direct_accept_deal" ? (
            <Handshake className="size-3.5 shrink-0" />
          ) : (
            <Check className="size-3.5 shrink-0" />
          )}
          <span>
            {dealMode === "direct_accept_deal"
              ? sm.directAcceptPhoneBtn
              : sm.confirmSendOfferToOwnerBtn}
          </span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={onCancel}
          className="inline-flex h-8.5 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
        >
          {sm.backBtn}
        </button>
      </div>
    </div>
  )
}

export function UnitSmartMatchModal({
  unit,
  buyers,
  offers = [],
  onClose,
  onNotice,
}: {
  unit: MatchableUnit | null
  buyers: MatchableBuyer[]
  offers?: any[]
  onClose: () => void
  onNotice?: (msg: { text: string; isError?: boolean }) => void
}) {
  const router = useRouter()
  const { t: dict, locale, dir, isRtl } = useTranslation()
  const sm = (dict.admin as Record<string, any>)?.smartMatch || {}
  const dealsDict = (dict.admin as Record<string, any>)?.dealsPage || {}
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>
  const matcherDict = (dict.smartMatcher as Record<string, any>) || {}
  const buyerDict = (dict.accountComponents as Record<string, any>)?.buyer || {}
  const leadsPrompts = dict.admin?.leads || {}
  const propTable = dict.admin?.propertiesAdmin?.table || {}
  const commaSep = isRtl ? "، " : ", "

  const [loadingKey, setLoadingKey] = useState<string | null>(null)
  const [doneKeys, setDoneKeys] = useState<Record<string, boolean>>({})
  const [createdOfferIds, setCreatedOfferIds] = useState<
    Record<string, string>
  >({})
  const [cancelledOfferIds, setCancelledOfferIds] = useState<
    Record<string, boolean>
  >({})
  const [draftOfferKey, setDraftOfferKey] = useState<string | null>(null)
  const [draftMode, setDraftMode] = useState<"full" | "custom">("full")
  const [draftDealMode, setDraftDealMode] = useState<
    "send_to_seller" | "direct_accept_deal"
  >("send_to_seller")
  const [draftPriceStr, setDraftPriceStr] = useState("")
  const [draftError, setDraftError] = useState<string | null>(null)
  const [confirmCancelKey, setConfirmCancelKey] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  if (!unit) return null

  const unitCur = getCurrencySymbol("GE", locale)
  const matchPrefix = sm.matchScorePrefix || buyerDict.matchScorePrefix || ""
  const localizedUnitArea = cleanAreaName(unit.area, locale)
  const unitPhoneDigits = String(unit.phone || "").replace(/\D/g, "")
  const uOfficialCode = deriveShortUnitCode(unit.id, unit.code)
  const unitGuardrails = getUnitPricingGuardrails(unit)
  const unitPublicLink =
    typeof window !== "undefined"
      ? `${window.location.origin}/opportunities/${unit.id}`
      : `${SITE_FALLBACK_ORIGIN}/opportunities/${unit.id}`

  const cleanUnitSt = String(unit.status || "active").trim().toLowerCase()
  const acceptedOfferOnThisUnit = offers.find(
    (o) =>
      String(o.property_id) === String(unit.id) &&
      !cancelledOfferIds[String(o.id)] &&
      resolveEffectiveOfferStatus(o) === "accepted"
  )
  const unitHasAcceptedOffer = Boolean(acceptedOfferOnThisUnit)
  const isUnitLockedForActions =
    !isUnitEligibleForSmartMatch(cleanUnitSt) || unitHasAcceptedOffer

  const activeNegotiationOffersOnUnit = offers.filter((o) => {
    if (String(o.property_id) !== String(unit.id)) return false
    if (cancelledOfferIds[String(o.id)]) return false
    return isNegotiatingStatus(resolveEffectiveOfferStatus(o))
  })
  const topActiveOfferCashOnUnit = activeNegotiationOffersOnUnit.reduce(
    (max, o) => Math.max(max, Number(o.offered_cash || 0)),
    0
  )

  const matchedList = (buyers || [])
    .filter((b: any) => {
      const bSt = String(b.status || "new").trim().toLowerCase()
      if (CLOSED_LEAD_STATUSES.has(bSt)) return false
      if (
        b.user_id &&
        unit.user_id &&
        String(b.user_id) === String(unit.user_id)
      )
        return false
      const bPhoneDigits = String(b.phone || "").replace(/\D/g, "")
      if (
        bPhoneDigits.length >= 8 &&
        unitPhoneDigits.length >= 8 &&
        bPhoneDigits.slice(-8) === unitPhoneDigits.slice(-8)
      ) {
        return false
      }
      return true
    })
    .map((buyer) => {
      const existingOffer = offers.find(
        (o) =>
          String(o.property_id) === String(unit.id) &&
          !cancelledOfferIds[String(o.id)] &&
          isSameBuyerOffer(o, buyer)
      )
      // فحص وجود صفقة جارية حالياً لهذا الطلب (lead_id المفتوح لا يحمل صفقات مباعة لأن البيع يغلق الطلب)
      const buyerActiveDealElsewhere = offers.find(
        (o) =>
          String(o.property_id) !== String(unit.id) &&
          !cancelledOfferIds[String(o.id)] &&
          resolveEffectiveOfferStatus(o) === "accepted" &&
          String(o.lead_id || "") === String(buyer.id)
      )
      return {
        buyer,
        match: calculateSmartMatch(unit, buyer, undefined, locale),
        existingOffer,
        effectiveStatus: resolveEffectiveOfferStatus(existingOffer),
        buyerActiveDealElsewhere,
      }
    })
    .filter((item) => item.match.score >= 60)
    .sort((a, b) => {
      if (b.match.score !== a.match.score) return b.match.score - a.match.score
      if (a.match.differences.length !== b.match.differences.length) {
        return a.match.differences.length - b.match.differences.length
      }
      return b.match.matches.length - a.match.matches.length
    })

  // مطابقة مرشحي "ترشيح للكل" مع منطق السيرفر (أقل من عتبة النشر التلقائي 80% وغير داخل صفقة أخرى)
  const manualCandidates = isUnitLockedForActions
    ? []
    : matchedList.filter(
        (item) =>
          !item.existingOffer &&
          !item.buyerActiveDealElsewhere &&
          item.match.score < AUTO_PUBLISH_THRESHOLD &&
          !doneKeys[`rec_${unit.id}_${item.buyer.id}`]
      )

  const bulkKey = `bulk_${unit.id}`
  const isBulkDone = Boolean(doneKeys[bulkKey])

  function handleSendSingle(leadId: string) {
    if (!unit || isUnitLockedForActions) return
    const k = `rec_${unit.id}_${leadId}`
    setLoadingKey(k)
    startTransition(async () => {
      try {
        const res = await adminSendRecommendationAction({
          propertyId: unit.id,
          leadId,
        })
        if (res.success) {
          setDoneKeys((prev) => ({ ...prev, [k]: true }))
          onNotice?.({ text: sm.recSentSuccess })
          router.refresh()
        } else if (res.error) {
          onNotice?.({ text: res.error, isError: true })
        }
      } finally {
        setLoadingKey(null)
      }
    })
  }

  function handleSendBulk() {
    if (!unit || isUnitLockedForActions) return
    setLoadingKey(bulkKey)
    startTransition(async () => {
      try {
        const res = await adminSendBulkRecommendationsAction({
          propertyId: unit.id,
          minScore: 60,
        })
        if (res.success) {
          setDoneKeys((prev) => ({ ...prev, [bulkKey]: true }))
          onNotice?.({ text: `${sm.bulkRecsSentSuccess} (${res.sentCount})` })
          router.refresh()
        } else if (res.error) {
          onNotice?.({ text: res.error, isError: true })
        }
      } finally {
        setLoadingKey(null)
      }
    })
  }

  function openOfferComposer(buyer: MatchableBuyer) {
    if (!unit || isUnitLockedForActions) return
    const k = `off_${unit.id}_${buyer.id}`
    const buyerCash = Number(buyer.available_cash || buyer.budget || 0)
    const suggestedCustom =
      buyerCash > 0 && buyerCash < unitGuardrails.requiredCash
        ? Math.max(buyerCash, unitGuardrails.minAllowedOfferCash)
        : unitGuardrails.minAllowedOfferCash

    setDraftOfferKey(k)
    setDraftMode("full")
    setDraftDealMode("send_to_seller")
    setDraftPriceStr(suggestedCustom.toLocaleString("en-US"))
    setDraftError(null)
    setConfirmCancelKey(null)
  }

  function handleSubmitOfferOnBehalf(buyer: MatchableBuyer) {
    if (!unit || isUnitLockedForActions) return
    const k = `off_${unit.id}_${buyer.id}`
    let offeredCash = unitGuardrails.requiredCash

    if (unitGuardrails.allowNegotiation && draftMode === "custom") {
      const parsedVal = Number(toAsciiDigits(draftPriceStr).replace(/,/g, ""))
      if (
        !Number.isFinite(parsedVal) ||
        parsedVal <= 0 ||
        parsedVal > unitGuardrails.requiredCash
      ) {
        setDraftError(sm.invalidCustomPriceErr)
        return
      }
      offeredCash = parsedVal
    }

    setDraftError(null)
    setLoadingKey(k)
    startTransition(async () => {
      try {
        const res = await adminCreateOfficialOfferAction({
          propertyId: unit.id,
          leadId: buyer.id,
          offeredCash,
          paymentReadiness: "1_week",
          mode: draftDealMode,
        })
        if (res.success) {
          setDoneKeys((prev) => ({ ...prev, [k]: true }))
          if (res.offerId) {
            setCreatedOfferIds((prev) => ({
              ...prev,
              [k]: String(res.offerId),
            }))
          }
          setDraftOfferKey(null)
          onNotice?.({
            text: res.isDirectDeal
              ? sm.directDealCreatedSuccess
              : sm.officialOfferSentSuccess,
          })
          router.refresh()
        } else if (res.error) {
          setDraftError(res.error)
          onNotice?.({ text: res.error, isError: true })
        }
      } finally {
        setLoadingKey(null)
      }
    })
  }

  function handleCancelSentOffer(offKey: string, offerId: string) {
    setLoadingKey(`cancel_${offKey}`)
    startTransition(async () => {
      try {
        const res = await adminWithdrawPendingOfferAction(offerId)
        if (res.success) {
          setCancelledOfferIds((prev) => ({ ...prev, [offerId]: true }))
          setDoneKeys((prev) => {
            const next = { ...prev }
            delete next[offKey]
            return next
          })
          setCreatedOfferIds((prev) => {
            const next = { ...prev }
            delete next[offKey]
            return next
          })
          setConfirmCancelKey(null)
          onNotice?.({ text: sm.offerCancelledSuccess })
          router.refresh()
        } else if (res.error) {
          onNotice?.({ text: res.error, isError: true })
        }
      } finally {
        setLoadingKey(null)
      }
    })
  }

  return (
    <Dialog open={Boolean(unit)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        dir={dir}
        className="max-h-[88vh] w-[95vw] overflow-x-hidden overflow-y-auto rounded-2xl p-4 text-start sm:max-w-[640px] sm:p-5"
      >
        <DialogHeader className="border-b border-slate-100 pb-3 pr-9 text-start">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="text-sm leading-relaxed font-black text-[#0f1d40] sm:text-base">
              🎯 {sm.unitMatchedBuyersTitle}:{" "}
              <span className="text-[#007a5a]">
                {unit.project_name || propTable.unspecifiedProject}
              </span>
            </DialogTitle>

            {!isUnitLockedForActions && manualCandidates.length > 0 && (
              <button
                type="button"
                disabled={isPending || isBulkDone}
                onClick={handleSendBulk}
                className={`inline-flex h-8 w-fit items-center gap-1.5 rounded-lg px-3 text-[11px] font-bold text-white transition ${
                  isBulkDone
                    ? "bg-emerald-600"
                    : "bg-[#007a5a] hover:bg-[#006248]"
                }`}
              >
                {loadingKey === bulkKey ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>{sm.sendingNow}</span>
                  </>
                ) : (
                  <>
                    <Send className="size-3.5" />
                    <span>
                      {sm.sendAllRecsBtn} ({manualCandidates.length})
                    </span>
                  </>
                )}
              </button>
            )}
          </div>
          <DialogDescription className="mt-1 flex flex-wrap items-center gap-2 text-start text-xs leading-relaxed text-slate-500">
            <span>
              {propTable.colCash}:{" "}
              <strong dir="ltr" className="inline-block text-[#007a5a]">
                {unitCur}
                {Number(unit.paid_amount || 0).toLocaleString("en-US")}
              </strong>{" "}
              · {localizedUnitArea} ·{" "}
              <span className="font-mono font-bold text-[#0f1d40]">
                {uOfficialCode}
              </span>
            </span>
          </DialogDescription>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <UnitNegotiabilityBadge unit={unit} cur={unitCur} sm={sm} />
            {!isUnitLockedForActions &&
              activeNegotiationOffersOnUnit.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md border border-purple-200 bg-purple-50 px-2 py-0.5 text-[10.5px] font-extrabold text-purple-900">
                  <Flame className="size-3 shrink-0 text-purple-600" />
                  <span>
                    {getNegotiationBadgeText(
                      locale,
                      activeNegotiationOffersOnUnit.length,
                      topActiveOfferCashOnUnit,
                      unitCur
                    )}
                  </span>
                </span>
              )}
          </div>
        </DialogHeader>

        {isUnitLockedForActions ? (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-extrabold text-amber-950">
            <div className="flex items-start gap-2">
              <Lock className="mt-0.5 size-4 shrink-0 text-amber-700" />
              <span>{oDict.errUnitAlreadyLocked}</span>
            </div>
            {acceptedOfferOnThisUnit?.id && (
              <Link
                href={`/admin/deals?offerId=${acceptedOfferOnThisUnit.id}`}
                onClick={onClose}
                className="inline-flex h-7.5 items-center gap-1 rounded-lg bg-[#007a5a] px-3 text-[11px] font-extrabold text-white hover:bg-[#006248]"
              >
                <Handshake className="size-3.5" />
                <span>{sm.openAcceptedDealBtn || sm.openInDealsBtn}</span>
              </Link>
            )}
          </div>
        ) : (
          <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-blue-100 bg-blue-50/70 px-3 py-2.5 text-[11.5px] font-semibold leading-relaxed text-blue-950">
            <Info className="mt-0.5 size-4 shrink-0 text-[#2563eb]" />
            <span>{sm.unitModalHelperBanner}</span>
          </div>
        )}

        <div className="mt-3 space-y-3">
          {matchedList.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">
              {sm.noMatchesFound}
            </p>
          ) : (
            matchedList.map(
              ({
                buyer,
                match,
                existingOffer,
                effectiveStatus,
                buyerActiveDealElsewhere,
              }) => {
                const bCash = Number(
                  buyer.available_cash || buyer.budget || 0
                ).toLocaleString("en-US")
                const bWa = `${leadsPrompts.waUnitLeadPrefix} ${buyer.name || ""}${commaSep}${leadsPrompts.waUnitLeadMiddle} (${unit.project_name || ""} - ${localizedUnitArea} - ${uOfficialCode}) — ${matchPrefix} ${match.score}%\n${unitPublicLink}`

                const recKey = `rec_${unit.id}_${buyer.id}`
                const offKey = `off_${unit.id}_${buyer.id}`
                const isBuyerBusyInOtherDeal = Boolean(buyerActiveDealElsewhere)
                const isManuallyRecommended =
                  Boolean(doneKeys[recKey]) ||
                  (isBulkDone && match.score < AUTO_PUBLISH_THRESHOLD) ||
                  (Boolean(existingOffer) && effectiveStatus === "recommended")
                const hasRealOffer =
                  Boolean(existingOffer) &&
                  effectiveStatus !== "recommended" &&
                  effectiveStatus !== "rejected"
                const isPriorityReturned =
                  Array.isArray(existingOffer?.diff_reasons) &&
                  existingOffer.diff_reasons.includes(PRIORITY_RETURNED_TAG)
                const resolvedOfferId =
                  (hasRealOffer ? String(existingOffer.id) : null) ||
                  createdOfferIds[offKey] ||
                  null
                const isOfferSentNow = Boolean(doneKeys[offKey]) || hasRealOffer
                const canCancelOffer =
                  Boolean(resolvedOfferId) &&
                  isOfferSentNow &&
                  (effectiveStatus === "pending_admin" ||
                    effectiveStatus === "pending_seller" ||
                    (!existingOffer && Boolean(createdOfferIds[offKey])))

                return (
                  <div
                    key={buyer.id}
                    className="rounded-xl border border-slate-200/90 bg-white p-3.5 text-xs shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-black text-[#0f1d40]">
                        {buyer.name}
                      </p>
                      <span
                        dir="ltr"
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700"
                      >
                        <Phone className="size-3 text-[#007a5a]" />
                        <span>{buyer.phone}</span>
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-md px-2.5 py-0.5 text-[11px] font-black ${
                          match.score >= AUTO_PUBLISH_THRESHOLD
                            ? "bg-[#007a5a] text-white"
                            : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        🎯 {matchPrefix} {match.score}%
                      </span>

                      {isBuyerBusyInOtherDeal ? (
                        <Link
                          href={`/admin/deals?offerId=${buyerActiveDealElsewhere.id}`}
                          onClick={onClose}
                          className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2.5 py-0.5 text-[10.5px] font-extrabold text-amber-950"
                        >
                          <Lock className="size-3" />
                          <span>{sm.offerAcceptedTag}</span>
                        </Link>
                      ) : hasRealOffer ? (
                        <Link
                          href={resolveOfferRoute(
                            effectiveStatus,
                            String(existingOffer.id)
                          )}
                          onClick={onClose}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[10.5px] font-extrabold ${
                            effectiveStatus === "accepted"
                              ? "bg-emerald-600 text-white"
                              : effectiveStatus === "pending_admin" &&
                                  isPriorityReturned
                                ? "bg-amber-400 text-[#0f1d40]"
                                : effectiveStatus === "pending_admin"
                                  ? "bg-amber-500 text-white"
                                  : effectiveStatus === "unit_locked"
                                    ? "border border-slate-300 bg-slate-100 text-slate-700"
                                    : "bg-purple-100 text-purple-800"
                          }`}
                        >
                          {effectiveStatus === "pending_admin" &&
                            isPriorityReturned && (
                              <Sparkles className="size-3" />
                            )}
                          {effectiveStatus === "pending_admin" &&
                            !isPriorityReturned && <Clock className="size-3" />}
                          {effectiveStatus === "unit_locked" && (
                            <Lock className="size-3" />
                          )}
                          <span>
                            {effectiveStatus === "accepted"
                              ? sm.offerAcceptedTag
                              : effectiveStatus === "pending_admin" &&
                                  isPriorityReturned
                                ? `⭐ ${dealsDict.badgePriorityReturned || sm.offerPendingAdminTag}`
                                : effectiveStatus === "pending_admin"
                                  ? sm.offerPendingAdminTag
                                  : effectiveStatus === "unit_locked"
                                    ? `⏳ ${sm.offerBackupTag}`
                                    : sm.sentOfferDoneBtn}
                          </span>
                        </Link>
                      ) : isManuallyRecommended ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2.5 py-0.5 text-[10.5px] font-extrabold text-blue-800">
                          <Check className="size-3" />
                          <span>{sm.recSentTag}</span>
                        </span>
                      ) : match.score >= AUTO_PUBLISH_THRESHOLD ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#007a5a]">
                          <CheckCircle2 className="size-3" />
                          <span>{sm.autoPublishedTag}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-bold text-amber-800">
                          <span>{sm.notAutoPublishedTag}</span>
                        </span>
                      )}
                    </div>

                    <p className="mt-2.5 text-xs font-extrabold text-[#007a5a]">
                      {leadsPrompts.cashShort}{" "}
                      <span dir="ltr" className="inline-block">
                        {unitCur}
                        {bCash}
                      </span>
                    </p>

                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {match.matches.map((mStr) => (
                        <span
                          key={mStr}
                          className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-[#007a5a]"
                        >
                          ✓{" "}
                          {formatReasonForAdmin(mStr, locale, matcherDict, sm)}
                        </span>
                      ))}
                      {match.differences.map((dStr) => (
                        <span
                          key={dStr}
                          className="rounded-md bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800"
                        >
                          ⚠️{" "}
                          {formatReasonForAdmin(dStr, locale, matcherDict, sm)}
                        </span>
                      ))}
                    </div>

                    {draftOfferKey === offKey ? (
                      <InlineOfferComposer
                        unit={unit}
                        buyerName={buyer.name || ""}
                        cur={unitCur}
                        sm={sm}
                        mode={draftMode}
                        setMode={setDraftMode}
                        dealMode={draftDealMode}
                        setDealMode={setDraftDealMode}
                        customPriceStr={draftPriceStr}
                        setCustomPriceStr={setDraftPriceStr}
                        errorText={draftError}
                        isBusy={loadingKey === offKey}
                        onConfirm={() => handleSubmitOfferOnBehalf(buyer)}
                        onCancel={() => {
                          setDraftOfferKey(null)
                          setDraftError(null)
                        }}
                      />
                    ) : confirmCancelKey === offKey && resolvedOfferId ? (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px]">
                        <span className="font-extrabold text-red-800">
                          {sm.confirmCancelOfferPrompt}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={loadingKey === `cancel_${offKey}`}
                            onClick={() =>
                              handleCancelSentOffer(offKey, resolvedOfferId)
                            }
                            className="inline-flex h-7 items-center gap-1 rounded-lg bg-red-600 px-2.5 text-[11px] font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            {loadingKey === `cancel_${offKey}` && (
                              <Loader2 className="size-3 animate-spin" />
                            )}
                            <span>{sm.confirmYesCancelBtn}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCancelKey(null)}
                            className="h-7 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700"
                          >
                            {sm.backBtn}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
                        <a
                          data-admin-client-wa="true"
                          href={`https://wa.me/${String(buyer.phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(bWa)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#25D366] px-3 text-[11px] font-extrabold whitespace-nowrap text-white hover:bg-[#1ebe5d]"
                        >
                          <MessageCircle className="size-3.5 shrink-0" />
                          <span>{leadsPrompts.whatsappBtn}</span>
                        </a>

                        {!isOfferSentNow &&
                          !isUnitLockedForActions &&
                          !isBuyerBusyInOtherDeal && (
                            <button
                              type="button"
                              disabled={isPending || isManuallyRecommended}
                              onClick={() => handleSendSingle(buyer.id)}
                              className={`inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[11px] font-extrabold whitespace-nowrap text-white transition ${
                                isManuallyRecommended
                                  ? "bg-emerald-600"
                                  : "bg-[#0f1d40] hover:bg-[#1e293b]"
                              }`}
                            >
                              {loadingKey === recKey ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : isManuallyRecommended ? (
                                <>
                                  <Check className="size-3.5 shrink-0" />
                                  <span>{sm.sentRecDoneBtn}</span>
                                </>
                              ) : (
                                <>
                                  <Star className="size-3.5 shrink-0 text-amber-300" />
                                  <span>
                                    {sm.recommendToBuyerStarBtn ||
                                      sm.sendRecToBuyerBtn}
                                  </span>
                                </>
                              )}
                            </button>
                          )}

                        {isOfferSentNow ? (
                          <>
                            {resolvedOfferId && (
                              <Link
                                href={resolveOfferRoute(
                                  effectiveStatus,
                                  resolvedOfferId
                                )}
                                onClick={onClose}
                                className={`inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[11px] font-extrabold whitespace-nowrap text-white transition ${
                                  effectiveStatus === "accepted"
                                    ? "bg-[#007a5a] hover:bg-[#006248]"
                                    : "bg-purple-700 hover:bg-purple-800"
                                }`}
                              >
                                <Handshake className="size-3.5 shrink-0" />
                                <span>
                                  {effectiveStatus === "accepted"
                                    ? sm.openAcceptedDealBtn ||
                                      sm.openInDealsBtn
                                    : sm.openInDealsBtn}
                                </span>
                              </Link>
                            )}
                            {canCancelOffer && (
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => setConfirmCancelKey(offKey)}
                                className="inline-flex h-8.5 items-center justify-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 text-[11px] font-extrabold whitespace-nowrap text-red-700 transition hover:bg-red-100"
                              >
                                <XCircle className="size-3.5 shrink-0" />
                                <span>{sm.cancelOfferBtn}</span>
                              </button>
                            )}
                          </>
                        ) : !isUnitLockedForActions &&
                          !isBuyerBusyInOtherDeal ? (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => openOfferComposer(buyer)}
                            className="inline-flex h-8.5 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[11px] font-bold whitespace-nowrap text-[#0f1d40] transition hover:border-[#007a5a] hover:bg-[#eaf8f2] hover:text-[#007a5a]"
                          >
                            <Wallet className="size-3.5 shrink-0 text-[#007a5a]" />
                            <span>
                              {sm.recordOfferAfterCallBtn ||
                                sm.createOfficialOfferBtn}
                            </span>
                          </button>
                        ) : null}
                      </div>
                    )}
                  </div>
                )
              }
            )
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function BuyerSmartMatchModal({
  lead,
  units,
  offers = [],
  onClose,
  onNotice,
}: {
  lead: MatchableBuyer | null
  units: MatchableUnit[]
  offers?: any[]
  onClose: () => void
  onNotice?: (msg: { text: string; isError?: boolean }) => void
}) {
  const router = useRouter()
  const { t: dict, locale, dir, isRtl } = useTranslation()
  const sm = (dict.admin as Record<string, any>)?.smartMatch || {}
  const dealsDict = (dict.admin as Record<string, any>)?.dealsPage || {}
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>
  const matcherDict = (dict.smartMatcher as Record<string, any>) || {}
  const buyerDict = (dict.accountComponents as Record<string, any>)?.buyer || {}
  const leadsPrompts = dict.admin?.leads || {}
  const tLeads = dict.admin?.leadsAdmin || {}
  const commaSep = isRtl ? "، " : ", "

  const [modalTab, setModalTab] = useState<"matched" | "all_phone">("matched")
  const [unitSearch, setUnitSearch] = useState("")
  const [loadingKey, setLoadingKey] = useState<string | null>(null)
  const [doneKeys, setDoneKeys] = useState<Record<string, boolean>>({})
  const [createdOfferIds, setCreatedOfferIds] = useState<
    Record<string, string>
  >({})
  const [cancelledOfferIds, setCancelledOfferIds] = useState<
    Record<string, boolean>
  >({})
  const [draftOfferKey, setDraftOfferKey] = useState<string | null>(null)
  const [draftMode, setDraftMode] = useState<"full" | "custom">("full")
  const [draftDealMode, setDraftDealMode] = useState<
    "send_to_seller" | "direct_accept_deal"
  >("send_to_seller")
  const [draftPriceStr, setDraftPriceStr] = useState("")
  const [draftError, setDraftError] = useState<string | null>(null)
  const [confirmCancelKey, setConfirmCancelKey] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const leadCur = getCurrencySymbol("GE", locale)
  const matchPrefix = sm.matchScorePrefix || buyerDict.matchScorePrefix || ""
  const leadPhoneDigits = String(lead?.phone || "").replace(/\D/g, "")

  const unitStatusMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const u of units || []) {
      map.set(String(u.id), String(u.status || "active").trim().toLowerCase())
    }
    return map
  }, [units])

  const leadActiveClosingDeal = useMemo(() => {
    if (!lead) return null
    return (
      (offers || []).find((o) => {
        if (cancelledOfferIds[String(o.id)]) return false
        if (resolveEffectiveOfferStatus(o) !== "accepted") return false
        if (!isSameBuyerOffer(o, lead)) return false
        const uSt = unitStatusMap.get(String(o.property_id))
        return uSt !== "sold" && uSt !== "deleted_by_seller"
      }) || null
    )
  }, [lead, offers, cancelledOfferIds, unitStatusMap])

  const isLeadClosedOrLocked = useMemo(() => {
    if (!lead) return false
    const st = String(lead.status || "new").trim().toLowerCase()
    return CLOSED_LEAD_STATUSES.has(st) || Boolean(leadActiveClosingDeal)
  }, [lead, leadActiveClosingDeal])

  const allScoredUnits = useMemo(() => {
    if (!lead) return []
    return (units || [])
      .filter((u) => {
        if (!isUnitEligibleForSmartMatch(u.status)) return false
        if (
          lead.user_id &&
          u.user_id &&
          String(u.user_id) === String(lead.user_id)
        )
          return false
        const uPhoneDigits = String(u.phone || "").replace(/\D/g, "")
        if (
          leadPhoneDigits.length >= 8 &&
          uPhoneDigits.length >= 8 &&
          leadPhoneDigits.slice(-8) === uPhoneDigits.slice(-8)
        ) {
          return false
        }
        return true
      })
      .map((unit) => {
        const unitOffers = (offers || []).filter(
          (o) =>
            String(o.property_id) === String(unit.id) &&
            !cancelledOfferIds[String(o.id)]
        )
        const existingOffer = unitOffers.find((o) => isSameBuyerOffer(o, lead))
        const unitLockedBySomeone = unitOffers.some(
          (o) => resolveEffectiveOfferStatus(o) === "accepted"
        )
        const activeNegotiations = unitOffers.filter((o) =>
          isNegotiatingStatus(resolveEffectiveOfferStatus(o))
        )
        const highestNegotiationCash = activeNegotiations.reduce(
          (max, o) => Math.max(max, Number(o.offered_cash || 0)),
          0
        )
        return {
          unit,
          match: calculateSmartMatch(unit, lead, undefined, locale),
          existingOffer,
          effectiveStatus: resolveEffectiveOfferStatus(existingOffer),
          unitLockedBySomeone,
          activeNegotiationsCount: activeNegotiations.length,
          highestNegotiationCash,
        }
      })
      .filter((item) => {
        if (item.unitLockedBySomeone) return false
        const offKey = `off_${item.unit.id}_${lead.id}`
        const hasPreExistingRealOffer =
          Boolean(item.existingOffer) &&
          item.effectiveStatus !== "recommended" &&
          item.effectiveStatus !== "rejected" &&
          !doneKeys[offKey]
        return !hasPreExistingRealOffer
      })
      .sort((a, b) => {
        if (b.match.score !== a.match.score) return b.match.score - a.match.score
        return a.match.differences.length - b.match.differences.length
      })
  }, [lead, units, offers, cancelledOfferIds, doneKeys, leadPhoneDigits, locale])

  const matchedUnitsList = useMemo(
    () => allScoredUnits.filter((item) => item.match.score >= 60),
    [allScoredUnits]
  )

  const displayedList = useMemo(() => {
    if (modalTab === "matched") return matchedUnitsList
    const q = unitSearch.trim().toLowerCase()
    if (!q) return allScoredUnits
    return allScoredUnits.filter(({ unit }) => {
      const uCode = deriveShortUnitCode(unit.id, unit.code).toLowerCase()
      const localizedArea = cleanAreaName(unit.area, locale).toLowerCase()
      return `${uCode} ${unit.project_name || ""} ${unit.area || ""} ${localizedArea} ${unit.name || ""}`
        .toLowerCase()
        .includes(q)
    })
  }, [modalTab, matchedUnitsList, allScoredUnits, unitSearch, locale])

  if (!lead) return null

  const manualUnits = isLeadClosedOrLocked
    ? []
    : matchedUnitsList.filter(
        (item) =>
          !item.existingOffer &&
          item.match.score < AUTO_PUBLISH_THRESHOLD &&
          !doneKeys[`rec_${item.unit.id}_${lead.id}`]
      )

  const bulkKey = `bulk_lead_${lead.id}`
  const isBulkDone = Boolean(doneKeys[bulkKey])

  function handleSendSingle(propertyId: string) {
    if (!lead || isLeadClosedOrLocked) return
    const k = `rec_${propertyId}_${lead.id}`
    setLoadingKey(k)
    startTransition(async () => {
      try {
        const res = await adminSendRecommendationAction({
          propertyId,
          leadId: lead.id,
        })
        if (res.success) {
          setDoneKeys((prev) => ({ ...prev, [k]: true }))
          onNotice?.({ text: sm.recSentSuccess })
          router.refresh()
        } else if (res.error) {
          onNotice?.({ text: res.error, isError: true })
        }
      } finally {
        setLoadingKey(null)
      }
    })
  }

  function handleSendAllManual() {
    if (!lead || isLeadClosedOrLocked) return
    setLoadingKey(bulkKey)
    startTransition(async () => {
      try {
        let sentCount = 0
        for (const item of manualUnits) {
          const res = await adminSendRecommendationAction({
            propertyId: item.unit.id,
            leadId: lead.id,
          })
          if (res.success && !res.alreadyExists) {
            sentCount++
          }
        }
        setDoneKeys((prev) => ({ ...prev, [bulkKey]: true }))
        onNotice?.({ text: `${sm.recSentSuccess} (${sentCount})` })
        router.refresh()
      } finally {
        setLoadingKey(null)
      }
    })
  }

  function openOfferComposer(unit: MatchableUnit) {
    if (!lead || isLeadClosedOrLocked) return
    const k = `off_${unit.id}_${lead.id}`
    const guardrails = getUnitPricingGuardrails(unit)
    const buyerCash = Number(lead.available_cash || lead.budget || 0)
    const suggestedCustom =
      buyerCash > 0 && buyerCash < guardrails.requiredCash
        ? Math.max(buyerCash, guardrails.minAllowedOfferCash)
        : guardrails.minAllowedOfferCash

    setDraftOfferKey(k)
    setDraftMode("full")
    setDraftDealMode("send_to_seller")
    setDraftPriceStr(suggestedCustom.toLocaleString("en-US"))
    setDraftError(null)
    setConfirmCancelKey(null)
  }

  function handleSubmitOfferOnBehalf(unit: MatchableUnit) {
    if (!lead || isLeadClosedOrLocked) return
    const k = `off_${unit.id}_${lead.id}`
    const guardrails = getUnitPricingGuardrails(unit)
    let offeredCash = guardrails.requiredCash

    if (guardrails.allowNegotiation && draftMode === "custom") {
      const parsedVal = Number(toAsciiDigits(draftPriceStr).replace(/,/g, ""))
      if (
        !Number.isFinite(parsedVal) ||
        parsedVal <= 0 ||
        parsedVal > guardrails.requiredCash
      ) {
        setDraftError(sm.invalidCustomPriceErr)
        return
      }
      offeredCash = parsedVal
    }

    setDraftError(null)
    setLoadingKey(k)
    startTransition(async () => {
      try {
        const res = await adminCreateOfficialOfferAction({
          propertyId: unit.id,
          leadId: lead.id,
          offeredCash,
          paymentReadiness: "1_week",
          mode: draftDealMode,
        })
        if (res.success) {
          setDoneKeys((prev) => ({ ...prev, [k]: true }))
          if (res.offerId) {
            setCreatedOfferIds((prev) => ({
              ...prev,
              [k]: String(res.offerId),
            }))
          }
          setDraftOfferKey(null)
          onNotice?.({
            text: res.isDirectDeal
              ? sm.directDealCreatedSuccess
              : sm.officialOfferSentSuccess,
          })
          router.refresh()
        } else if (res.error) {
          setDraftError(res.error)
          onNotice?.({ text: res.error, isError: true })
        }
      } finally {
        setLoadingKey(null)
      }
    })
  }

  function handleCancelSentOffer(offKey: string, offerId: string) {
    setLoadingKey(`cancel_${offKey}`)
    startTransition(async () => {
      try {
        const res = await adminWithdrawPendingOfferAction(offerId)
        if (res.success) {
          setCancelledOfferIds((prev) => ({ ...prev, [offerId]: true }))
          setDoneKeys((prev) => {
            const next = { ...prev }
            delete next[offKey]
            return next
          })
          setCreatedOfferIds((prev) => {
            const next = { ...prev }
            delete next[offKey]
            return next
          })
          setConfirmCancelKey(null)
          onNotice?.({ text: sm.offerCancelledSuccess })
          router.refresh()
        } else if (res.error) {
          onNotice?.({ text: res.error, isError: true })
        }
      } finally {
        setLoadingKey(null)
      }
    })
  }

  return (
    <Dialog open={Boolean(lead)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        dir={dir}
        className="max-h-[88vh] w-[95vw] overflow-x-hidden overflow-y-auto rounded-2xl p-4 text-start sm:max-w-[650px] sm:p-5"
      >
        <DialogHeader className="border-b border-slate-100 pb-3 pr-9 text-start">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="text-sm leading-relaxed font-black text-[#0f1d40] sm:text-base">
              🎯 {sm.buyerMatchedUnitsTitle}:{" "}
              <span className="text-[#007a5a]">{lead.name}</span>
            </DialogTitle>

            {modalTab === "matched" &&
              !isLeadClosedOrLocked &&
              manualUnits.length > 0 && (
                <button
                  type="button"
                  disabled={isPending || isBulkDone}
                  onClick={handleSendAllManual}
                  className={`inline-flex h-8 w-fit items-center gap-1.5 rounded-lg px-3 text-[11px] font-bold text-white transition ${
                    isBulkDone
                      ? "bg-emerald-600"
                      : "bg-[#007a5a] hover:bg-[#006248]"
                  }`}
                >
                  {loadingKey === bulkKey ? (
                    <>
                      <Loader2 className="size-3.5 animate-spin" />
                      <span>{sm.sendingNow}</span>
                    </>
                  ) : (
                    <>
                      <Send className="size-3.5" />
                      <span>
                        {sm.sendAllRecsBtn} ({manualUnits.length})
                      </span>
                    </>
                  )}
                </button>
              )}
          </div>
          <DialogDescription className="mt-1 text-start text-xs text-slate-500">
            {tLeads.cashLabel}{" "}
            <strong dir="ltr" className="inline-block text-[#007a5a]">
              {leadCur}
              {Number(lead.available_cash || lead.budget || 0).toLocaleString(
                "en-US"
              )}
            </strong>
          </DialogDescription>
        </DialogHeader>

        {isLeadClosedOrLocked && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-extrabold text-amber-950">
            <div className="flex items-start gap-2">
              <Lock className="mt-0.5 size-4 shrink-0 text-amber-700" />
              <span>
                {leadActiveClosingDeal
                  ? oDict.errBuyerDoubleAcceptance
                  : oDict.errClosedLeadAction || oDict.errUnitAlreadyLocked}
              </span>
            </div>
            {leadActiveClosingDeal?.id && (
              <Link
                href={`/admin/deals?offerId=${leadActiveClosingDeal.id}`}
                onClick={onClose}
                className="inline-flex h-7.5 items-center gap-1 rounded-lg bg-[#007a5a] px-3 text-[11px] font-extrabold text-white hover:bg-[#006248]"
              >
                <Handshake className="size-3.5" />
                <span>{sm.openAcceptedDealBtn || sm.openInDealsBtn}</span>
              </Link>
            )}
          </div>
        )}

        <div className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setModalTab("matched")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-extrabold transition ${
              modalTab === "matched"
                ? "bg-white text-[#007a5a] shadow-2xs"
                : "text-slate-600 hover:text-[#0f1d40]"
            }`}
          >
            <span>🎯 {sm.tabMatchedUnits}</span>
            <span>({matchedUnitsList.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setModalTab("all_phone")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-extrabold transition ${
              modalTab === "all_phone"
                ? "bg-white text-[#0f1d40] shadow-2xs"
                : "text-slate-600 hover:text-[#0f1d40]"
            }`}
          >
            <Building2 className="size-3.5 text-[#007a5a]" />
            <span>
              {sm.tabAllUnitsPhone} ({allScoredUnits.length})
            </span>
          </button>
        </div>

        {modalTab === "all_phone" && (
          <div className="relative mt-2.5">
            <Search className="pointer-events-none absolute top-1/2 end-3 size-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={unitSearch}
              onChange={(e) => setUnitSearch(e.target.value)}
              placeholder={sm.searchAllUnitsPlaceholder}
              className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/70 ps-3 pe-9 text-xs font-semibold focus:border-[#007a5a] focus:bg-white focus:outline-none"
            />
          </div>
        )}

        {!isLeadClosedOrLocked && (
          <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-blue-100 bg-blue-50/70 px-3 py-2.5 text-[11.5px] font-semibold leading-relaxed text-blue-950">
            <Info className="mt-0.5 size-4 shrink-0 text-[#2563eb]" />
            <span>{sm.buyerModalHelperBanner}</span>
          </div>
        )}

        <div className="mt-3 space-y-3">
          {displayedList.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">
              {sm.noMatchesFound}
            </p>
          ) : (
            displayedList.map(
              ({
                unit,
                match,
                existingOffer,
                effectiveStatus,
                activeNegotiationsCount,
                highestNegotiationCash,
              }) => {
                const uCash = Number(unit.paid_amount || 0).toLocaleString(
                  "en-US"
                )
                const localizedArea = cleanAreaName(unit.area, locale)
                const uOfficialCode = deriveShortUnitCode(unit.id, unit.code)
                const recKey = `rec_${unit.id}_${lead.id}`
                const offKey = `off_${unit.id}_${lead.id}`
                const isManuallyRecommended =
                  Boolean(doneKeys[recKey]) ||
                  (isBulkDone && match.score < AUTO_PUBLISH_THRESHOLD) ||
                  (Boolean(existingOffer) && effectiveStatus === "recommended")
                const hasRealOffer =
                  Boolean(existingOffer) &&
                  effectiveStatus !== "recommended" &&
                  effectiveStatus !== "rejected"
                const isPriorityReturned =
                  Array.isArray(existingOffer?.diff_reasons) &&
                  existingOffer.diff_reasons.includes(PRIORITY_RETURNED_TAG)
                const resolvedOfferId =
                  (hasRealOffer ? String(existingOffer.id) : null) ||
                  createdOfferIds[offKey] ||
                  null
                const isOfferSentNow = Boolean(doneKeys[offKey]) || hasRealOffer
                const canCancelOffer =
                  Boolean(resolvedOfferId) &&
                  isOfferSentNow &&
                  (effectiveStatus === "pending_admin" ||
                    effectiveStatus === "pending_seller" ||
                    (!existingOffer && Boolean(createdOfferIds[offKey])))

                const unitPublicUrl =
                  typeof window !== "undefined"
                    ? `${window.location.origin}/opportunities/${unit.id}`
                    : `${SITE_FALLBACK_ORIGIN}/opportunities/${unit.id}`
                const buyerUnitWaMsg = `${leadsPrompts.waUnitLeadPrefix} ${lead.name || ""}${commaSep}${leadsPrompts.waUnitLeadMiddle} (${unit.project_name || ""} - ${localizedArea} - ${uOfficialCode}) — ${tLeads.cashLabel} ${leadCur}${uCash}\n${unitPublicUrl}`

                return (
                  <div
                    key={unit.id}
                    className="rounded-xl border border-slate-200/90 bg-white p-3.5 text-xs shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-black text-[#0f1d40]">
                          {unit.project_name || "—"}
                        </p>
                        <p className="mt-0.5 text-[11.5px] font-semibold text-slate-500">
                          {localizedArea}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-md bg-[#0f1d40] px-2.5 py-0.5 font-mono text-[10.5px] font-bold text-white">
                        {uOfficialCode}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-md px-2.5 py-0.5 text-[11px] font-black ${
                          match.score >= AUTO_PUBLISH_THRESHOLD
                            ? "bg-[#007a5a] text-white"
                            : match.score >= 60
                              ? "bg-amber-100 text-amber-900"
                              : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        🎯 {matchPrefix} {match.score}%
                      </span>

                      {activeNegotiationsCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-purple-200 bg-purple-50 px-2 py-0.5 text-[10.5px] font-extrabold text-purple-900">
                          <Flame className="size-3 shrink-0 text-purple-600" />
                          <span>
                            {getNegotiationBadgeText(
                              locale,
                              activeNegotiationsCount,
                              highestNegotiationCash,
                              leadCur
                            )}
                          </span>
                        </span>
                      )}

                      {isOfferSentNow ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-purple-100 px-2.5 py-0.5 text-[10.5px] font-extrabold text-purple-800">
                          {effectiveStatus === "pending_admin" &&
                            isPriorityReturned && (
                              <Sparkles className="size-3" />
                            )}
                          {effectiveStatus === "pending_admin" &&
                            !isPriorityReturned && <Clock className="size-3" />}
                          {effectiveStatus === "unit_locked" && (
                            <Lock className="size-3" />
                          )}
                          <span>
                            {effectiveStatus === "accepted"
                              ? sm.offerAcceptedTag
                              : effectiveStatus === "pending_admin" &&
                                  isPriorityReturned
                                ? `⭐ ${dealsDict.badgePriorityReturned || sm.offerPendingAdminTag}`
                                : effectiveStatus === "pending_admin"
                                  ? sm.offerPendingAdminTag
                                  : effectiveStatus === "unit_locked"
                                    ? `⏳ ${sm.offerBackupTag}`
                                    : sm.sentOfferDoneBtn}
                          </span>
                        </span>
                      ) : isManuallyRecommended ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2.5 py-0.5 text-[10.5px] font-extrabold text-blue-800">
                          <Check className="size-3" />
                          <span>{sm.recSentTag}</span>
                        </span>
                      ) : match.score >= AUTO_PUBLISH_THRESHOLD ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#007a5a]">
                          <CheckCircle2 className="size-3" />
                          <span>{sm.autoPublishedTag}</span>
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <p className="text-xs font-extrabold text-[#007a5a]">
                        {tLeads.cashLabel}{" "}
                        <span dir="ltr" className="inline-block">
                          {leadCur}
                          {uCash}
                        </span>
                      </p>
                      <UnitNegotiabilityBadge
                        unit={unit}
                        cur={leadCur}
                        sm={sm}
                      />
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {match.matches.map((mStr) => (
                        <span
                          key={mStr}
                          className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-[#007a5a]"
                        >
                          ✓{" "}
                          {formatReasonForAdmin(mStr, locale, matcherDict, sm)}
                        </span>
                      ))}
                      {match.differences.map((dStr) => (
                        <span
                          key={dStr}
                          className="rounded-md bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800"
                        >
                          ⚠️{" "}
                          {formatReasonForAdmin(dStr, locale, matcherDict, sm)}
                        </span>
                      ))}
                    </div>

                    {draftOfferKey === offKey ? (
                      <InlineOfferComposer
                        unit={unit}
                        buyerName={lead.name || ""}
                        cur={leadCur}
                        sm={sm}
                        mode={draftMode}
                        setMode={setDraftMode}
                        dealMode={draftDealMode}
                        setDealMode={setDraftDealMode}
                        customPriceStr={draftPriceStr}
                        setCustomPriceStr={setDraftPriceStr}
                        errorText={draftError}
                        isBusy={loadingKey === offKey}
                        onConfirm={() => handleSubmitOfferOnBehalf(unit)}
                        onCancel={() => {
                          setDraftOfferKey(null)
                          setDraftError(null)
                        }}
                      />
                    ) : confirmCancelKey === offKey && resolvedOfferId ? (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px]">
                        <span className="font-extrabold text-red-800">
                          {sm.confirmCancelOfferPrompt}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={loadingKey === `cancel_${offKey}`}
                            onClick={() =>
                              handleCancelSentOffer(offKey, resolvedOfferId)
                            }
                            className="inline-flex h-7 items-center gap-1 rounded-lg bg-red-600 px-2.5 text-[11px] font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            {loadingKey === `cancel_${offKey}` && (
                              <Loader2 className="size-3 animate-spin" />
                            )}
                            <span>{sm.confirmYesCancelBtn}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCancelKey(null)}
                            className="h-7 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700"
                          >
                            {sm.backBtn}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
                        {!isOfferSentNow && !isLeadClosedOrLocked && (
                          <button
                            type="button"
                            disabled={isPending || isManuallyRecommended}
                            onClick={() => handleSendSingle(unit.id)}
                            className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-xl px-3 text-[11px] font-extrabold whitespace-nowrap text-white transition ${
                              isManuallyRecommended
                                ? "bg-emerald-600"
                                : "bg-[#0f1d40] hover:bg-[#1e293b]"
                            }`}
                          >
                            {loadingKey === recKey ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : isManuallyRecommended ? (
                              <>
                                <Check className="size-3.5 shrink-0" />
                                <span>{sm.sentRecDoneBtn}</span>
                              </>
                            ) : (
                              <>
                                <Star className="size-3.5 shrink-0 text-amber-300" />
                                <span>
                                  {sm.recommendToBuyerStarBtn ||
                                    sm.sendRecToBuyerBtn}
                                </span>
                              </>
                            )}
                          </button>
                        )}

                        {lead.phone && (
                          <a
                            data-admin-client-wa="true"
                            href={`https://wa.me/${String(lead.phone).replace(/\D/g, "")}?text=${encodeURIComponent(buyerUnitWaMsg)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8.5 items-center justify-center gap-1.5 rounded-xl bg-[#25D366] px-3 text-[11px] font-extrabold whitespace-nowrap text-white hover:bg-[#1ebe5d]"
                          >
                            <MessageCircle className="size-3.5 shrink-0" />
                            <span>
                              {sm.sendUnitWaBtn || leadsPrompts.whatsappBtn}
                            </span>
                          </a>
                        )}

                        {isOfferSentNow ? (
                          <>
                            {resolvedOfferId && (
                              <Link
                                href={resolveOfferRoute(
                                  effectiveStatus,
                                  resolvedOfferId
                                )}
                                onClick={onClose}
                                className={`inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[11px] font-extrabold whitespace-nowrap text-white transition ${
                                  effectiveStatus === "accepted"
                                    ? "bg-[#007a5a] hover:bg-[#006248]"
                                    : "bg-purple-700 hover:bg-purple-800"
                                }`}
                              >
                                <Handshake className="size-3.5 shrink-0" />
                                <span>
                                  {effectiveStatus === "accepted"
                                    ? sm.openAcceptedDealBtn ||
                                      sm.openInDealsBtn
                                    : sm.openInDealsBtn}
                                </span>
                              </Link>
                            )}
                            {canCancelOffer && (
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => setConfirmCancelKey(offKey)}
                                className="inline-flex h-8.5 items-center justify-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 text-[11px] font-extrabold whitespace-nowrap text-red-700 transition hover:bg-red-100"
                              >
                                <XCircle className="size-3.5 shrink-0" />
                                <span>{sm.cancelOfferBtn}</span>
                              </button>
                            )}
                          </>
                        ) : !isLeadClosedOrLocked ? (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => openOfferComposer(unit)}
                            className="inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#007a5a] px-3 text-[11px] font-extrabold whitespace-nowrap text-white transition hover:bg-[#006248]"
                          >
                            <Wallet className="size-3.5 shrink-0" />
                            <span>{sm.createOfficialOfferBtn}</span>
                          </button>
                        ) : null}

                        <Link
                          href={`/opportunities/${unit.id}`}
                          target="_blank"
                          className="inline-flex h-8.5 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[11px] font-bold whitespace-nowrap text-[#007a5a] hover:bg-slate-100"
                        >
                          <ExternalLink className="size-3.5 shrink-0" />
                          <span>{sm.viewUnitBtn}</span>
                        </Link>
                      </div>
                    )}
                  </div>
                )
              }
            )
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}