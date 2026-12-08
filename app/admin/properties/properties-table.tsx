"use client"

import { useEffect, useMemo, useState, useTransition } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Search,
  Trash2,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  downloadExcelCsv,
  downloadOfficialPdfReport,
  EXPORT_LABELS,
} from "@/lib/utils/export-report"
import { useTranslation } from "@/lib/i18n/provider"
import {
  calculateSmartMatch,
  type MatchableBuyer,
} from "@/lib/properties/matcher"
import {
  AdminAreaFilter,
  matchesAdminAreaSelection,
} from "@/components/features/admin/admin-area-filter"
import { UnitSmartMatchModal } from "@/components/features/admin/smart-match-dialogs"
import {
  deletePropertyAction,
  managePropertyPromotionAction,
  purgeSellerDeletedPropertiesAction,
  updatePropertyStatusAction,
  verifyUserContactByAdminAction,
} from "../../../actions/admin-actions"
import {
  buildOwnerPerformanceReportWhatsAppMessage,
  buildSellerWhatsAppMessage,
  cleanPropertyAreaDisplay,
  deriveShortUnitCode,
  getPropertyHeadline,
  getUploadedDocsList,
  isSelfOfferOnProperty,
  isUnitCompleteForReview,
  normalizeOfferStatus,
  type ConfirmPropertyAction,
  type SellRequest,
  type UserVerificationBadgeInfo,
} from "./properties-helpers"
import {
  PropertyConfirmDialog,
  PropertyEditDataDialog,
} from "./properties-action-modals"
import {
  PropertyDealQuickSummaryDialog,
  PropertyDetailsDialog,
  PropertyOffersLogDialog,
} from "./properties-details-modals"
import {
  PropertyActivityBadges,
  PropertyDesktopRow,
  PropertyDocsQuickDialog,
  PropertyMobileCard,
  type StatusOptionItem,
} from "./properties-row-cards"

export type { SellRequest, UserVerificationBadgeInfo }

const CLOSED_BUY_STATUSES = new Set([
  "closed",
  "archived",
  "completed",
  "sold",
  "purchased",
  "cancelled",
  "deleted",
])

function normalizeRowStatus(rawStatus?: string | null): string {
  const clean = String(rawStatus || "pending").trim().toLowerCase()
  if (clean === "approved" || clean === "published") return "active"
  return clean
}

function isUnitEligibleForOffers(status: string): boolean {
  return (
    status === "active" ||
    status === "offer_received" ||
    status === "transferring" ||
    status === "sold"
  )
}

function isSellerEditedOrPaused(
  p: SellRequest,
  effectiveStage: string
): boolean {
  if (effectiveStage === "paused_by_seller") return true
  const rawSt = normalizeRowStatus(p.status)
  return (
    rawSt === "pending" &&
    (p.submission_type === "edited_by_seller" ||
      p.submission_type === "resumed_by_seller")
  )
}

export default function PropertiesTable({
  properties,
  buyers = [],
  offers = [],
  verificationMap = {},
  mode = "properties",
}: {
  properties: SellRequest[]
  buyers?: MatchableBuyer[]
  offers?: any[]
  verificationMap?: Record<string, UserVerificationBadgeInfo>
  mode?: "properties" | "promotions"
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const isPromotionsPage = mode === "promotions"

  const { t: dict, locale, dir, siteSettings } = useTranslation()
  const t = dict.admin.propertiesAdmin as Record<string, any>
  const propBadges = (t.badges as Record<string, string>) || {}
  const propNotices = (t.notices as Record<string, string>) || {}
  const leadsPrompts = dict.admin.leads
  const leadsAdminDict = (dict.admin as Record<string, any>).leadsAdmin || {}
  const sm = (dict.admin as Record<string, any>).smartMatch || {}
  const dealsDict = (dict.admin as Record<string, any>).dealsPage || {}
  const expL = EXPORT_LABELS[locale] || EXPORT_LABELS.ar
  const aL = (t.analytics as Record<string, string>) || {}

  const rawCommVal = siteSettings?.buyerCommission
  const parsedCommPct = Number(rawCommVal)
  const commPct =
    rawCommVal !== undefined &&
    rawCommVal !== null &&
    String(rawCommVal).trim() !== "" &&
    Number.isFinite(parsedCommPct) &&
    parsedCommPct >= 0
      ? parsedCommPct
      : 3

  // مجموعات المشترين الموجودين حالياً داخل صفقة قيد التنازل (غير مباعة) لاستبعادهم من عدّاد المطابقة
  const { activeDealBuyerUserIds, activeDealLeadIds } = useMemo(() => {
    const propStatusById = new Map<string, string>()
    for (const p of properties) {
      propStatusById.set(String(p.id), normalizeRowStatus(p.status))
    }
    const buyerUsers = new Set<string>()
    const leadIds = new Set<string>()
    for (const o of offers || []) {
      if (normalizeOfferStatus(o) !== "accepted") continue
      const pSt = propStatusById.get(String(o.property_id))
      if (!pSt || pSt === "sold" || pSt === "deleted_by_seller") continue
      if (o.buyer_user_id) buyerUsers.add(String(o.buyer_user_id))
      if (o.lead_id) leadIds.add(String(o.lead_id))
    }
    return { activeDealBuyerUserIds: buyerUsers, activeDealLeadIds: leadIds }
  }, [properties, offers])

  function getValidOffersForUnit(unit: SellRequest) {
    const st = normalizeRowStatus(unit.status)
    if (!isUnitEligibleForOffers(st)) return []
    return offers
      .filter(
        (o) =>
          String(o.property_id) === String(unit.id) &&
          !isSelfOfferOnProperty(o, unit)
      )
      .map((o) => ({ ...o, status: normalizeOfferStatus(o) }))
      .filter((o) => o.status !== "recommended" && o.status !== "rejected")
  }

  function getEffectiveUnitStage(property: SellRequest): string {
    const rawSt = normalizeRowStatus(property.status)
    if (rawSt === "pending" && !isUnitCompleteForReview(property)) {
      return "incomplete"
    }
    if (!isUnitEligibleForOffers(rawSt) || rawSt === "sold") return rawSt
    const validOffers = getValidOffersForUnit(property)
    if (validOffers.some((o) => o.status === "accepted")) return "in_deal"
    if (validOffers.some((o) => o.status === "counter_offered"))
      return "negotiating"
    if (
      validOffers.some(
        (o) => o.status === "pending_admin" || o.status === "pending_seller"
      )
    ) {
      return "has_offers"
    }
    if (rawSt === "transferring" || rawSt === "offer_received") return "active"
    return rawSt
  }

  function getMatchedBuyersForUnit(unit: SellRequest) {
    const stage = getEffectiveUnitStage(unit)
    if (
      stage !== "active" &&
      stage !== "has_offers" &&
      stage !== "negotiating"
    ) {
      return []
    }
    if (!buyers || buyers.length === 0) return []
    const unitPhoneDigits = String(unit.phone || "").replace(/\D/g, "")
    return buyers
      .filter((b: any) => {
        const bSt = String(b.status || "new").trim().toLowerCase()
        if (CLOSED_BUY_STATUSES.has(bSt)) return false
        if (
          activeDealLeadIds.has(String(b.id)) ||
          (b.user_id && activeDealBuyerUserIds.has(String(b.user_id)))
        ) {
          return false
        }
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
      .map((buyer) => ({
        buyer,
        match: calculateSmartMatch(unit, buyer, undefined, locale),
      }))
      .filter((item) => item.match.score >= 60)
      .sort((a, b) => b.match.score - a.match.score)
  }

  const allStatusBadges: Record<string, StatusOptionItem> = {
    incomplete: {
      value: "incomplete",
      label: t.statuses.incomplete,
      badge: "bg-amber-50 text-amber-950 border-amber-300",
    },
    pending: {
      value: "pending",
      label: t.statuses.pending,
      badge: "bg-amber-50 text-amber-900 border-amber-300",
    },
    under_review: {
      value: "under_review",
      label: t.statuses.under_review,
      badge: "bg-blue-50 text-blue-900 border-blue-300",
    },
    active: {
      value: "active",
      label: t.statuses.active,
      badge: "bg-[#eaf8f2] text-[#007a5a] border-emerald-300",
    },
    has_offers: {
      value: "has_offers",
      label: t.statuses.has_offers || t.statuses.offer_received,
      badge: "bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100",
    },
    negotiating: {
      value: "negotiating",
      label: t.statuses.negotiating || t.statuses.offer_received,
      badge: "bg-purple-700 text-white border-purple-700 hover:bg-purple-800",
    },
    in_deal: {
      value: "in_deal",
      label: t.statuses.in_deal || t.statuses.transferring,
      badge: "bg-[#007a5a] text-white border-[#007a5a] hover:bg-[#006248]",
    },
    sold: {
      value: "sold",
      label: t.statuses.sold,
      badge: "bg-[#007a5a] text-white border-[#007a5a]",
    },
    paused_by_admin: {
      value: "paused_by_admin",
      label: t.statuses.paused_by_admin,
      badge: "bg-rose-50 text-rose-900 border-rose-300",
    },
    paused_by_seller: {
      value: "paused_by_seller",
      label: t.statuses.paused_by_seller,
      badge: "bg-orange-50 text-orange-900 border-orange-300",
    },
    deleted_by_seller: {
      value: "deleted_by_seller",
      label: t.statuses.deleted_by_seller,
      badge: "bg-red-50 text-red-900 border-red-300",
    },
    rejected: {
      value: "rejected",
      label: t.statuses.rejected,
      badge: "bg-red-50 text-red-900 border-red-300",
    },
  }

  const manualStatusOptions: StatusOptionItem[] = [
    allStatusBadges.pending,
    allStatusBadges.under_review,
    allStatusBadges.active,
    {
      ...allStatusBadges.has_offers,
      label: t.statuses.offer_received,
      disabled: true,
    },
    {
      ...allStatusBadges.in_deal,
      label: t.statuses.transferring,
      disabled: true,
    },
    { ...allStatusBadges.sold, disabled: true },
    allStatusBadges.paused_by_admin,
    allStatusBadges.paused_by_seller,
    allStatusBadges.rejected,
  ]

  const docsDict = t.docs as Record<string, string>
  const docLabels: Record<string, string> = {
    contract: docsDict.contract,
    receipts: docsDict.receipts,
    statement: docsDict.statement,
    national_id: docsDict.passport || docsDict.national_id,
    passport: docsDict.passport || docsDict.national_id,
  }

  function getStatusLabel(status: string | null | undefined) {
    const st = normalizeRowStatus(status)
    return allStatusBadges[st]?.label || st
  }

  const unitCur = "$"

  const [search, setSearch] = useState("")
  const [areaFilter, setAreaFilter] = useState("ALL")
  // الفتح الذكي: على «بانتظار المراجعة» إذا كان بها طلبات، وإلا على «الكل» (النشط)
  const [statusFilter, setStatusFilter] = useState(() => {
    const hasPendingReview = properties.some((p) => {
      const rawSt = normalizeRowStatus(p.status)
      if (rawSt === "under_review") return true
      return rawSt === "pending" && isUnitCompleteForReview(p)
    })
    return hasPendingReview ? "pending" : "all"
  })
  const [promoTab, setPromoTab] = useState<
    "all_promo" | "pending_payment" | "active_featured" | "all_units"
  >("all_promo")

  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [openStatusMenuId, setOpenStatusMenuId] = useState<string | null>(null)
  const [highlightedUnitId, setHighlightedUnitId] = useState<string | null>(
    null
  )
  const [detailsProperty, setDetailsProperty] = useState<SellRequest | null>(
    null
  )
  const [editProperty, setEditProperty] = useState<SellRequest | null>(null)
  const [docsProperty, setDocsProperty] = useState<SellRequest | null>(null)
  const [smartMatchProperty, setSmartMatchProperty] =
    useState<SellRequest | null>(null)
  const [offersLogProperty, setOffersLogProperty] =
    useState<SellRequest | null>(null)
  const [dealSummaryData, setDealSummaryData] = useState<{
    property: SellRequest
    offer: any
    waitlistCount: number
  } | null>(null)
  const [confirmAction, setConfirmAction] =
    useState<ConfirmPropertyAction | null>(null)
  const [activePropertyId, setActivePropertyId] = useState<string | null>(null)
  const [reason, setReason] = useState("")
  const [notice, setNotice] = useState<{
    text: string
    isError?: boolean
  } | null>(null)
  const [pending, startTransition] = useTransition()

  const unitSerialMap = useMemo(() => {
    const nonDeleted = properties
      .filter((p) => normalizeRowStatus(p.status) !== "deleted_by_seller")
      .sort((a, b) => {
        const timeDiff =
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        if (timeDiff !== 0) return timeDiff
        return String(a.id).localeCompare(String(b.id))
      })
    const map = new Map<string, number>()
    nonDeleted.forEach((p, idx) => {
      map.set(p.id, idx + 1)
    })
    return map
  }, [properties])

  useEffect(() => {
    const closeAllMenus = () => {
      setOpenMenuId(null)
      setOpenStatusMenuId(null)
    }
    window.addEventListener("click", closeAllMenus)
    return () => window.removeEventListener("click", closeAllMenus)
  }, [])

  useEffect(() => {
    const tabParam = searchParams.get("tab")
    const unitIdParam = searchParams.get("unitId")
    const actionParam = searchParams.get("action")
    const qParam = searchParams.get("q")

    if (qParam) setSearch(qParam)
    if (!isPromotionsPage && tabParam && tabParam !== "featured") {
      setStatusFilter(tabParam)
    } else if (!isPromotionsPage && qParam && !unitIdParam) {
      setStatusFilter("all")
    }

    if (unitIdParam) {
      setHighlightedUnitId(unitIdParam)
      const targetProp = properties.find((p) => p.id === unitIdParam)
      if (targetProp) {
        if (!qParam) setSearch("")
        setAreaFilter("ALL")
        if (!isPromotionsPage && !tabParam) {
          const targetStage = getEffectiveUnitStage(targetProp)
          if (targetStage === "deleted_by_seller") {
            setStatusFilter("deleted")
          } else if (targetStage === "sold" || targetStage === "rejected") {
            setStatusFilter(targetStage)
          } else if (
            targetStage === "pending" ||
            targetStage === "under_review"
          ) {
            setStatusFilter("pending")
          } else if (targetStage === "active") {
            setStatusFilter("active")
          } else if (
            targetStage === "has_offers" ||
            targetStage === "negotiating"
          ) {
            setStatusFilter("offers_group")
          } else if (
            targetStage === "in_deal" ||
            targetStage === "incomplete" ||
            targetStage === "paused_by_admin"
          ) {
            setStatusFilter(targetStage)
          } else if (targetStage === "paused_by_seller") {
            setStatusFilter("seller_actions")
          } else {
            setStatusFilter("all")
          }
        }
        if (actionParam === "promote") {
          setConfirmAction({
            type: "promote",
            property: targetProp,
            promoAction: "activate",
            days: targetProp.featured_days || 14,
            tier:
              targetProp.boost_tier === "vip_plus" ? "vip_plus" : "super_vip",
          })
        } else if (actionParam === "details") {
          setDetailsProperty(targetProp)
        }

        const scrollToVisibleUnit = () => {
          const candidates = document.querySelectorAll<HTMLElement>(
            `[data-prop-row-id="${unitIdParam}"]`
          )
          const visibleTarget = Array.from(candidates).find(
            (el) => el.offsetParent !== null
          )
          ;(visibleTarget || candidates[0])?.scrollIntoView({
            behavior: "smooth",
            block: "center",
          })
        }

        const timer1 = setTimeout(scrollToVisibleUnit, 180)
        const timer2 = setTimeout(scrollToVisibleUnit, 550)
        return () => {
          clearTimeout(timer1)
          clearTimeout(timer2)
        }
      }
    }
  }, [searchParams, properties, isPromotionsPage])

  function closeConfirmModal() {
    if (pending) return
    setConfirmAction(null)
    setReason("")
  }

  function handleVerifySellerContact(userId: string) {
    setNotice(null)
    startTransition(async () => {
      const res = await verifyUserContactByAdminAction({
        userId,
        type: "phone",
      })
      if (res.success) {
        setNotice({ text: propNotices.sellerVerifiedSuccess })
        router.refresh()
      } else {
        setNotice({ text: res.error || t.loadError, isError: true })
      }
    })
  }

  function executeConfirmedAction() {
    if (!confirmAction) return
    setNotice(null)

    if (confirmAction.type === "purge_all_deleted") {
      startTransition(async () => {
        try {
          const res = await purgeSellerDeletedPropertiesAction()
          if (res.success) {
            setNotice({ text: propNotices.purgedSuccess })
            router.refresh()
          } else {
            setNotice({ text: res.error || t.loadError, isError: true })
          }
        } finally {
          setConfirmAction(null)
        }
      })
      return
    }

    const target = confirmAction.property
    setActivePropertyId(target.id)

    startTransition(async () => {
      try {
        if (confirmAction.type === "status") {
          const res = await updatePropertyStatusAction(
            target.id,
            confirmAction.newStatus,
            reason.trim() ? reason.trim() : undefined,
            {
              allowWhatsAppDocsVerify: Boolean(
                confirmAction.allowWhatsAppDocsVerify
              ),
            }
          )
          if (res.success) {
            setNotice({
              text: `${propNotices.statusUpdated} ("${getPropertyHeadline(target, target.name)}" → ${getStatusLabel(confirmAction.newStatus)})`,
            })
            router.refresh()
          } else {
            setNotice({ text: res.error || t.loadError, isError: true })
          }
        } else if (confirmAction.type === "delete") {
          const res = await deletePropertyAction(target.id)
          if (res.success) {
            const wasSoftDeleted = Boolean((res as any).softDeleted)
            setNotice({
              text: wasSoftDeleted
                ? `${propNotices.statusUpdated} ("${getPropertyHeadline(target, target.name)}" → ${t.filters.deletedTab})`
                : `${propNotices.deletedSuccess} ("${getPropertyHeadline(target, target.name)}")`,
            })
            router.refresh()
          } else {
            setNotice({ text: res.error || t.loadError, isError: true })
          }
        } else if (confirmAction.type === "promote") {
          const resolvedTier =
            confirmAction.tier ||
            (target.boost_tier === "vip_plus" ? "vip_plus" : "super_vip")
          const res = await managePropertyPromotionAction(
            target.id,
            confirmAction.promoAction,
            confirmAction.days,
            resolvedTier
          )
          if (res.success) {
            setNotice({
              text:
                confirmAction.promoAction === "activate"
                  ? `${propNotices.promoActivated} ("${getPropertyHeadline(target, target.name)}" - ${resolvedTier === "vip_plus" ? "VIP+" : "SUPER VIP"} · ${confirmAction.days} ${propBadges.dayWord})`
                  : `${propNotices.promoCancelled} ("${getPropertyHeadline(target, target.name)}")`,
            })
            router.refresh()
          } else {
            setNotice({ text: res.error || t.loadError, isError: true })
          }
        }
      } finally {
        setConfirmAction(null)
        setReason("")
        setActivePropertyId(null)
      }
    })
  }

  const deletedBySellerList = properties.filter(
    (p) => normalizeRowStatus(p.status) === "deleted_by_seller"
  )
  const pendingPromoList = properties.filter(
    (p) =>
      normalizeRowStatus(p.status) !== "deleted_by_seller" &&
      !p.is_featured &&
      p.featured_status === "pending_payment"
  )
  const activePromoList = properties.filter(
    (p) =>
      normalizeRowStatus(p.status) !== "deleted_by_seller" &&
      Boolean(p.is_featured)
  )
  const promoRequestsList = properties.filter(
    (p) =>
      normalizeRowStatus(p.status) !== "deleted_by_seller" &&
      (p.featured_status === "pending_payment" || p.is_featured)
  )

  const { tabCounts, activeAllCount, sellerActionsCount } = useMemo(() => {
    const counts = {
      incomplete: 0,
      pending: 0,
      active: 0,
      offers_group: 0,
      in_deal: 0,
      sold: 0,
      paused_by_admin: 0,
      rejected: 0,
    }
    let activeTotal = 0
    let sellerActionsTotal = 0

    for (const p of properties) {
      const st = getEffectiveUnitStage(p)
      if (st === "deleted_by_seller") continue
      if (st === "incomplete") counts.incomplete++
      else if (st === "pending" || st === "under_review") counts.pending++
      else if (st === "active") counts.active++
      else if (st === "has_offers" || st === "negotiating") {
        // المعروضة بالسوق تشمل كل وحدة مفتوحة للبيع واستقبال العروض (بما فيها اللي عليها عروض أو تفاوض)
        counts.active++
        counts.offers_group++
      } else if (st === "in_deal") counts.in_deal++
      else if (st === "sold") counts.sold++
      else if (st === "paused_by_admin") counts.paused_by_admin++
      else if (st === "rejected") counts.rejected++

      if (isSellerEditedOrPaused(p, st)) {
        sellerActionsTotal += 1
      }

      if (st !== "sold" && st !== "rejected") {
        activeTotal += 1
      }
    }

    return {
      tabCounts: counts,
      activeAllCount: activeTotal,
      sellerActionsCount: sellerActionsTotal,
    }
  }, [properties, offers])

  function matchesActiveTab(p: SellRequest): boolean {
    const currentStatus = getEffectiveUnitStage(p)

    if (isPromotionsPage) {
      if (currentStatus === "deleted_by_seller") return false
      if (promoTab === "pending_payment") {
        return !p.is_featured && p.featured_status === "pending_payment"
      }
      if (promoTab === "active_featured") return Boolean(p.is_featured)
      if (promoTab === "all_units") return true
      return Boolean(p.is_featured || p.featured_status === "pending_payment")
    }

    if (statusFilter === "deleted") return currentStatus === "deleted_by_seller"
    if (currentStatus === "deleted_by_seller") return false

    if (statusFilter === "all") {
      return currentStatus !== "sold" && currentStatus !== "rejected"
    }

    if (statusFilter === "incomplete") return currentStatus === "incomplete"
    if (statusFilter === "paused_by_admin")
      return currentStatus === "paused_by_admin"

    if (statusFilter === "seller_actions") {
      return isSellerEditedOrPaused(p, currentStatus)
    }
    if (statusFilter === "pending") {
      return currentStatus === "pending" || currentStatus === "under_review"
    }
    if (statusFilter === "active") {
      return (
        currentStatus === "active" ||
        currentStatus === "has_offers" ||
        currentStatus === "negotiating"
      )
    }
    if (statusFilter === "offers_group" || statusFilter === "offer_received") {
      return currentStatus === "has_offers" || currentStatus === "negotiating"
    }
    return currentStatus === statusFilter
  }

  // قائمة التاب الحالي قبل تطبيق فلتر المنطقة لضمان تطابق عدّاد "كل المدن والأحياء" مع التاب المفتوح
  const tabScopedProperties = properties.filter((p) => matchesActiveTab(p))

  const filtered = tabScopedProperties
    .filter((p) => {
      if (!matchesAdminAreaSelection([p.area], areaFilter)) return false

      const unitShortCode = p.id.slice(0, 8).toUpperCase()
      const uPublicCode = deriveShortUnitCode(p.id, p.code)
      const orderRefCode = `AE-${p.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase()}`
      const localizedArea = cleanPropertyAreaDisplay(p.area, locale)

      if (search.trim()) {
        const q = search.trim().toLowerCase()
        const qDigits = q.replace(/\D/g, "")
        const propPhoneDigits = String(p.phone || "").replace(/\D/g, "")
        const textMatch =
          `${p.id} ${unitShortCode} ${uPublicCode} ${orderRefCode} ${p.project_name || ""} ${p.area || ""} ${localizedArea} ${p.name || ""} ${p.phone || ""} ${p.email || ""} ${p.featured_fawry_code || ""}`
            .toLowerCase()
            .includes(q) ||
          (qDigits.length >= 5 && propPhoneDigits.includes(qDigits))

        if (!textMatch) return false
      }

      return true
    })
    .sort((a, b) => {
      const timeDiff =
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      if (timeDiff !== 0) return timeDiff
      return String(b.id).localeCompare(String(a.id))
    })

  const totalFilteredViews = filtered.reduce(
    (sum, p) => sum + Math.max(1, Number(p.views_count) || 1),
    0
  )

  function exportUnitsReport(
    rowsToExport: SellRequest[],
    format: "excel" | "pdf" = "excel",
    prefix = "DualDealz_Units",
    customTitle?: string
  ) {
    const c = expL.cols
    const resolvedTitle =
      customTitle ||
      (rowsToExport.length === 1
        ? `${expL.singlePropertyReportTitle} — ${getPropertyHeadline(rowsToExport[0], rowsToExport[0].name)} (${deriveShortUnitCode(rowsToExport[0].id, rowsToExport[0].code)})`
        : isPromotionsPage
          ? expL.promotionsReportTitle
          : expL.propertiesReportTitle)

    const columns = [
      {
        header: c.index,
        accessor: (p: SellRequest, idx: number) =>
          unitSerialMap.get(p.id) ?? rowsToExport.length - idx,
      },
      {
        header: c.unitCode,
        accessor: (p: SellRequest) => deriveShortUnitCode(p.id, p.code),
      },
      {
        header: c.projectName,
        accessor: (p: SellRequest) =>
          getPropertyHeadline(p, t.table.unspecifiedProject),
      },
      {
        header: c.developer,
        accessor: (p: SellRequest) => p.developer_name || "—",
      },
      {
        header: c.area,
        accessor: (p: SellRequest) => cleanPropertyAreaDisplay(p.area, locale),
      },
      {
        header: c.unitType,
        accessor: (p: SellRequest) => p.unit_type || t.table.defaultUnitType,
      },
      { header: c.sizeSqm, accessor: (p: SellRequest) => p.size || "—" },
      { header: c.rooms, accessor: (p: SellRequest) => p.rooms || "—" },
      {
        header: aL.viewsColumnHeader,
        accessor: (p: SellRequest) => Math.max(1, Number(p.views_count) || 1),
      },
      {
        header: c.requiredCash,
        accessor: (p: SellRequest) => Number(p.paid_amount || 0),
      },
      {
        header: c.contractPrice,
        accessor: (p: SellRequest) => Number(p.contract_price || 0),
      },
      {
        header: c.marketPrice,
        accessor: (p: SellRequest) => Number(p.market_price || 0),
      },
      {
        header: c.installment,
        accessor: (p: SellRequest) => Number(p.installment_amount || 0),
      },
      {
        header: c.frequency,
        accessor: (p: SellRequest) => p.installment_frequency || "—",
      },
      {
        header: c.negotiable,
        accessor: (p: SellRequest) =>
          p.willing_to_discount ? expL.yes : expL.no,
      },
      { header: c.sellerName, accessor: (p: SellRequest) => p.name },
      {
        header: c.sellerPhone,
        accessor: (p: SellRequest) => p.phone,
        isPhone: true,
      },
      { header: c.sellerEmail, accessor: (p: SellRequest) => p.email || "—" },
      {
        header: c.status,
        accessor: (p: SellRequest) => getStatusLabel(getEffectiveUnitStage(p)),
      },
      {
        header: c.promoTier,
        accessor: (p: SellRequest) =>
          p.is_featured
            ? `${p.boost_tier === "vip_plus" ? "+VIP" : "SUPER VIP"}${p.featured_days ? ` (${p.featured_days}d)` : ""}`
            : p.featured_status === "pending_payment"
              ? `${propBadges.promoReqPrefix} (${p.featured_fawry_code || "AD"})`
              : expL.normalTier,
      },
      {
        header: c.createdAt,
        accessor: (p: SellRequest) =>
          new Date(p.created_at).toLocaleDateString("en-GB"),
      },
    ]

    if (format === "pdf") {
      downloadOfficialPdfReport({
        filenamePrefix: `${prefix}_${locale.toUpperCase()}`,
        reportTitle: resolvedTitle,
        locale,
        columns,
        data: rowsToExport,
      })
    } else {
      downloadExcelCsv({
        filenamePrefix: `${prefix}_${locale.toUpperCase()}`,
        reportTitle: resolvedTitle,
        locale,
        columns,
        data: rowsToExport,
      })
    }
  }

  function handleExportSingle(property: SellRequest, format: "excel" | "pdf") {
    const uCode = deriveShortUnitCode(property.id, property.code)
    exportUnitsReport(
      [property],
      format,
      `DualDealz_Unit_${uCode}`,
      `${expL.singlePropertyReportTitle} (${uCode} — ${getPropertyHeadline(property, property.name)})`
    )
  }

  function buildCardProps(property: SellRequest, index?: number) {
    const rawStatus = normalizeRowStatus(property.status)
    const currentSt = getEffectiveUnitStage(property)
    const isAutoLockedStage =
      currentSt === "in_deal" ||
      currentSt === "negotiating" ||
      currentSt === "has_offers"
    const stObj = allStatusBadges[currentSt] || allStatusBadges.pending
    const isFeaturedActive =
      Boolean(property.is_featured) &&
      (!property.featured_until ||
        new Date(property.featured_until) > new Date())
    const docsCount = getUploadedDocsList(
      property.documents,
      docLabels,
      t.docs.fallbackName
    ).length
    const matchedBuyersCount = getMatchedBuyersForUnit(property).length
    const validOffers = getValidOffersForUnit(property)
    const serialNumber =
      unitSerialMap.get(property.id) ??
      Math.max(1, filtered.length - (index ?? 0))

    return {
      property,
      index,
      serialNumber,
      rawStatus,
      currentSt,
      isAutoLockedStage,
      isPromotionsPage,
      stObj,
      manualStatusOptions,
      isLoading: pending && activePropertyId === property.id,
      isHighlighted: highlightedUnitId === property.id,
      isFeaturedActive,
      unitCur,
      locale,
      t,
      propBadges,
      leadsPrompts,
      sm,
      dealsDict,
      aL,
      expL,
      pending,
      verificationMap,
      openMenuId,
      setOpenMenuId,
      openStatusMenuId,
      setOpenStatusMenuId,
      onConfirmAction: setConfirmAction,
      onOpenDetails: setDetailsProperty,
      onOpenEdit: setEditProperty,
      onOpenDocs: setDocsProperty,
      onOpenSmartMatch: setSmartMatchProperty,
      onOpenOffersLog: setOffersLogProperty,
      onOpenDealSummary: (
        prop: SellRequest,
        offer: any,
        waitlistCount: number
      ) => setDealSummaryData({ property: prop, offer, waitlistCount }),
      onExportSingle: handleExportSingle,
      matchedBuyersCount,
      validOffers,
      docsCount,
    }
  }

  const nonDeletedCount = properties.length - deletedBySellerList.length
  const georgiaLabel = t.countries?.GE || ""
  const modalDocsList = docsProperty
    ? getUploadedDocsList(
        docsProperty.documents,
        docLabels,
        t.docs.fallbackName
      )
    : []

  // الكل أولاً ← بانتظار المراجعة ثانياً ← باقي مراحل الوحدة ← المتوقفة والأرشيف
  const primaryLifecycleTabs = [
    {
      id: "all",
      label: `${t.filters.allTab} (${activeAllCount})`,
    },
    {
      id: "pending",
      label: `${t.filters.pendingReviewTab} (${tabCounts.pending})`,
      highlightAmber: tabCounts.pending > 0,
    },
    {
      id: "incomplete",
      label: `${t.filters.incompleteTab} (${tabCounts.incomplete})`,
    },
    {
      id: "active",
      label: `${t.filters.activeMarketTab} (${tabCounts.active})`,
    },
    {
      id: "offers_group",
      label: `${t.filters.offerReceivedTab} (${tabCounts.offers_group})`,
    },
    {
      id: "in_deal",
      label: `${t.filters.inDealTab} (${tabCounts.in_deal})`,
    },
    {
      id: "sold",
      label: `${t.filters.soldTab} (${tabCounts.sold})`,
    },
  ]

  const archiveAndExceptionTabs = [
    {
      id: "seller_actions",
      label: `${t.filters.editedPausedTab} (${sellerActionsCount})`,
    },
    {
      id: "paused_by_admin",
      label: `${t.filters.pausedByAdminTab} (${tabCounts.paused_by_admin})`,
    },
    {
      id: "rejected",
      label: `${t.filters.rejectedTab} (${tabCounts.rejected})`,
    },
    {
      id: "deleted",
      label: `${t.filters.deletedTab} (${deletedBySellerList.length})`,
    },
  ]

  return (
    <div dir={dir} className="text-start">
      {notice && (
        <div
          role="status"
          className={`mb-4 flex items-center justify-between gap-3 rounded-xl border p-3.5 text-xs font-bold shadow-xs sm:text-sm ${
            notice.isError
              ? "border-red-200 bg-red-50 text-red-700"
              : "border-emerald-200 bg-[#eaf8f2] text-[#007a5a]"
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.isError ? (
              <AlertTriangle className="size-4 shrink-0 text-red-600" />
            ) : (
              <CheckCircle2 className="size-4 shrink-0 text-[#007a5a]" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded-lg p-1 opacity-70 hover:bg-black/5 hover:opacity-100"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 end-3 size-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isPromotionsPage
                  ? t.filters.promoSearchPlaceholder
                  : t.filters.sellSearchPlaceholder
              }
              className="h-9.5 w-full rounded-xl border border-slate-200 bg-slate-50/50 ps-3 pe-9 text-xs font-semibold focus:border-[#007a5a] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="shrink-0">
            <AdminAreaFilter
              value={areaFilter}
              onChange={setAreaFilter}
              itemsAreas={tabScopedProperties.map((p) => [p.area])}
            />
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() =>
                exportUnitsReport(
                  filtered,
                  "excel",
                  isPromotionsPage
                    ? "DualDealz_Promotions"
                    : "DualDealz_Properties"
                )
              }
              className="inline-flex h-9.5 shrink-0 items-center gap-1.5 rounded-xl border border-emerald-200 bg-[#eaf8f2] px-3.5 text-xs font-extrabold text-[#007a5a] transition hover:bg-[#007a5a] hover:text-white disabled:opacity-40"
            >
              <Download className="size-3.5" />
              <span>{expL.exportAllBtn}</span>
            </button>

            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() =>
                exportUnitsReport(
                  filtered,
                  "pdf",
                  isPromotionsPage
                    ? "DualDealz_Promotions"
                    : "DualDealz_Properties"
                )
              }
              className="inline-flex h-9.5 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-800 px-3.5 text-xs font-extrabold text-white transition hover:bg-slate-900 disabled:opacity-40"
            >
              <FileText className="size-3.5 text-emerald-300" />
              <span>{expL.exportPdfBtn}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
          {isPromotionsPage ? (
            <>
              {[
                {
                  id: "all_promo" as const,
                  label: `${t.filters.allTab} (${promoRequestsList.length})`,
                },
                {
                  id: "pending_payment" as const,
                  label: `${t.filters.pendingActivationTab} (${pendingPromoList.length})`,
                },
                {
                  id: "active_featured" as const,
                  label: `${t.filters.activeFeaturedTab} (${activePromoList.length})`,
                },
                {
                  id: "all_units" as const,
                  label: `${t.filters.manualPromoteTab} (${nonDeletedCount})`,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPromoTab(tab.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    promoTab === tab.id
                      ? "bg-[#007a5a] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </>
          ) : (
            <>
              {primaryLifecycleTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    statusFilter === tab.id
                      ? "bg-[#007a5a] text-white shadow-2xs"
                      : tab.highlightAmber
                        ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {tab.label}
                </button>
              ))}

              <span
                aria-hidden="true"
                className="mx-1 hidden h-5 w-px bg-slate-200 sm:inline-block"
              />

              {archiveAndExceptionTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    statusFilter === tab.id
                      ? tab.id === "deleted"
                        ? "bg-red-600 text-white"
                        : tab.id === "paused_by_admin"
                          ? "bg-rose-600 text-white"
                          : "bg-[#007a5a] text-white"
                      : tab.id === "deleted" && deletedBySellerList.length > 0
                        ? "bg-red-50 text-red-700 hover:bg-red-100"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </>
          )}
        </div>
      </div>

      {!isPromotionsPage &&
        statusFilter === "deleted" &&
        deletedBySellerList.length > 0 && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/80 px-4 py-2.5 text-xs text-red-900">
            <span className="font-bold">
              {t.filters.deletedBannerTitle} ({deletedBySellerList.length})
            </span>
            <Button
              size="sm"
              disabled={pending}
              onClick={() =>
                setConfirmAction({
                  type: "purge_all_deleted",
                  count: deletedBySellerList.length,
                })
              }
              className="h-8 rounded-lg bg-red-600 px-3 text-xs font-bold text-white hover:bg-red-700"
            >
              <Trash2 className="me-1 size-3.5" />
              {t.filters.purgeAllBtn}
            </Button>
          </div>
        )}

      <div className="space-y-3.5 md:hidden">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
            {t.table.emptyText}
          </div>
        ) : (
          filtered.map((property, index) => (
            <PropertyMobileCard
              key={property.id}
              {...buildCardProps(property, index)}
            />
          ))
        )}
      </div>

      <div className="hidden md:block">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white px-5 py-3.5 shadow-2xs">
          <h2 className="text-sm font-black text-[#0f1d40] sm:text-base">
            {isPromotionsPage
              ? `${t.header.promoCountryTitle} ${georgiaLabel} (${filtered.length})`
              : `${t.header.sellCountryTitle} ${georgiaLabel} (${filtered.length})`}
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-500">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-2.5 py-1 text-[#2563eb]">
              <Eye className="size-3.5" />
              <span>
                {aL.totalViewsLabel}{" "}
                <strong className="tabular-nums">
                  {totalFilteredViews.toLocaleString("en-US")}
                </strong>
              </span>
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[#007a5a]" />
              <span>
                {tabCounts.active} {t.filters.activeMarketTab}
              </span>
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-amber-500" />
              <span>
                {tabCounts.pending} {t.filters.pendingReviewTab}
              </span>
            </span>
          </div>
        </div>

        <div className="mb-2.5 grid grid-cols-[minmax(0,3.5fr)_minmax(0,2.5fr)_minmax(0,3fr)_225px] items-center gap-4 rounded-xl border border-slate-200/90 bg-slate-100/80 px-5 py-2.5 text-[11px] font-extrabold text-slate-600">
          <div>{t.table.colProject}</div>
          <div>{t.table.colCash}</div>
          <div>{t.table.colClient}</div>
          <div className="text-center">{t.table.colStage}</div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-xs font-bold text-slate-400">
            {t.table.emptyText}
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((property, index) => (
              <PropertyDesktopRow
                key={property.id}
                {...buildCardProps(property, index)}
              />
            ))}
          </div>
        )}
      </div>

      <PropertyEditDataDialog
        dir={dir}
        t={t}
        property={editProperty}
        onClose={() => setEditProperty(null)}
        onNotice={(msg) => setNotice(msg)}
      />

      <PropertyOffersLogDialog
        dir={dir}
        t={t}
        sm={sm}
        dealsDict={dealsDict}
        property={offersLogProperty}
        offers={
          offersLogProperty ? getValidOffersForUnit(offersLogProperty) : []
        }
        unitCur={unitCur}
        onClose={() => setOffersLogProperty(null)}
        onNotice={(msg) => setNotice(msg)}
      />

      <PropertyDealQuickSummaryDialog
        dir={dir}
        locale={locale}
        t={t}
        sm={sm}
        leadsDict={leadsAdminDict}
        dealData={dealSummaryData}
        unitCur={unitCur}
        commPct={commPct}
        onClose={() => setDealSummaryData(null)}
      />

      <PropertyDocsQuickDialog
        dir={dir}
        t={t}
        propBadges={propBadges}
        docsProperty={docsProperty}
        docsList={modalDocsList}
        onClose={() => setDocsProperty(null)}
        onOpenFullDetails={(prop) => setDetailsProperty(prop)}
        onNotice={(msg) => setNotice(msg)}
      />

      <UnitSmartMatchModal
        unit={smartMatchProperty}
        buyers={buyers}
        offers={offers}
        onClose={() => setSmartMatchProperty(null)}
        onNotice={(msg) => setNotice(msg)}
      />

      <PropertyConfirmDialog
        dir={dir}
        t={t}
        confirmAction={confirmAction}
        setConfirmAction={setConfirmAction}
        reason={reason}
        setReason={setReason}
        pending={pending}
        getStatusLabel={getStatusLabel}
        onOpenDocs={(prop) => setDocsProperty(prop)}
        onClose={closeConfirmModal}
        onExecute={executeConfirmedAction}
      />

      <PropertyDetailsDialog
        dir={dir}
        locale={locale}
        t={t}
        publicSiteLabel={aL.viewUnitBtn}
        whatsappBtnLabel={dict.admin?.leads?.whatsappBtn || ""}
        detailsProperty={detailsProperty}
        onClose={() => setDetailsProperty(null)}
        onOpenEdit={(prop) => setEditProperty(prop)}
        onOpenDocs={(prop) => setDocsProperty(prop)}
        unitCur={unitCur}
        waMessage={
          detailsProperty
            ? buildSellerWhatsAppMessage({
                property: detailsProperty,
                unitCur,
                locale,
                t,
                leadsPrompts,
              })
            : ""
        }
        reportWaMessage={
          detailsProperty
            ? buildOwnerPerformanceReportWhatsAppMessage({
                property: detailsProperty,
                viewsCount: Math.max(
                  1,
                  Number(detailsProperty.views_count) || 1
                ),
                offersCount: getValidOffersForUnit(detailsProperty).length,
                matchedBuyersCount:
                  getMatchedBuyersForUnit(detailsProperty).length,
                locale,
                t,
              })
            : ""
        }
        uploadedDocs={
          detailsProperty
            ? getUploadedDocsList(
                detailsProperty.documents,
                docLabels,
                t.docs.fallbackName
              )
            : []
        }
        verificationMap={verificationMap}
        onVerifySellerContact={handleVerifySellerContact}
        pending={pending}
        renderBadges={(prop) => (
          <PropertyActivityBadges {...buildCardProps(prop)} />
        )}
      />
    </div>
  )
}