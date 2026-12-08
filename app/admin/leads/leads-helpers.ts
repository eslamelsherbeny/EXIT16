import { getLocalizedGeorgiaAreaName } from "@/components/shared/georgia-areas"
import type { LocaleCode } from "@/lib/i18n/provider"

export const ACTIVE_ADMIN_COUNTRY = "GE"
export const PENDING_ADMIN_TAG = "__PENDING_ADMIN_VERIFICATION__"
export const PRIORITY_RETURNED_TAG = "__PRIORITY_FROM_BACKUP__"
export const BUYER_PAUSED_FOR_DEAL_TAG = "__PAUSED_FOR_ACTIVE_DEAL__"

const CLOSED_LEAD_STATUSES = new Set([
  "closed",
  "archived",
  "completed",
  "sold",
  "purchased",
  "cancelled",
  "deleted",
])

const UNIT_TYPE_INDEX_ALIASES: Array<{ idx: number; keys: string[] }> = [
  { idx: 0, keys: ["apartment", "flat", "شقة", "квартира", "ბინა"] },
  { idx: 1, keys: ["duplex", "دوبلكس", "дуплекс", "დუპლექსი"] },
  { idx: 2, keys: ["penthouse", "بنتهاوس", "пентхаус", "პენტჰაუსი"] },
  { idx: 3, keys: ["townhouse", "تاون هاوس", "таунхаус", "თაუნჰაუსი"] },
  {
    idx: 4,
    keys: ["twin house", "twinhouse", "توين هاوس", "твинхаус", "ტვინჰაუსი"],
  },
  { idx: 5, keys: ["ivilla", "i-villa", "اي فيلا", "ай-вилла", "აი-ვილა"] },
  {
    idx: 6,
    keys: ["villa", "private house", "فيلا", "منزل", "вилла", "дом", "ვილა", "სახლი"],
  },
  {
    idx: 7,
    keys: ["chalet", "cottage", "شاليه", "كوخ", "шале", "коттедж", "შალე", "კოტეჯი"],
  },
  { idx: 8, keys: ["office", "workspace", "مكتب", "офис", "ოფისი"] },
  {
    idx: 9,
    keys: ["shop", "commercial", "retail", "محل", "تجاري", "магазин", "коммерц", "კომერციული"],
  },
  { idx: 10, keys: ["clinic", "عيادة", "клиника", "კლინიკა"] },
  { idx: 11, keys: ["land", "أرض", "ارض", "участок", "земельн", "მიწ"] },
]

export function localizeLeadUnitTypes(
  rawTypes: string[] | null | undefined,
  dict: Record<string, any>,
  sep: string
): string {
  if (!Array.isArray(rawTypes) || rawTypes.length === 0) return "—"
  const localizedList: string[] = Array.isArray(dict?.buyerFunnelPage?.unitTypes)
    ? dict.buyerFunnelPage.unitTypes
    : []
  const propertyKinds: Record<string, string> =
    dict?.sell?.optionsData?.propertyKinds || {}

  const mapped = rawTypes
    .map((raw) => {
      const clean = String(raw || "").trim()
      if (!clean) return ""
      if (propertyKinds[clean]) return propertyKinds[clean]
      const lower = clean.toLowerCase()
      const hit = UNIT_TYPE_INDEX_ALIASES.find((entry) =>
        entry.keys.some((k) => lower === k || lower.includes(k))
      )
      if (hit && localizedList[hit.idx]) return localizedList[hit.idx]
      return clean
    })
    .filter(Boolean)

  return mapped.length > 0 ? mapped.join(sep) : "—"
}

export function localizeLeadDeliveryStatus(
  rawStatus: string | null | undefined,
  dict: Record<string, any>
): string {
  const clean = String(rawStatus || "").trim()
  if (!clean) return ""
  const lower = clean.toLowerCase()
  const readyLabel = dict?.buyerFunnelPage?.readyToMove
  const underConstLabel = dict?.buyerFunnelPage?.underConstruction

  if (
    lower.includes("ready") ||
    lower.includes("جاهز") ||
    lower.includes("فوري") ||
    lower.includes("готов") ||
    lower.includes("დასრულებულ") ||
    lower.includes("მზადაა")
  ) {
    return readyLabel || clean
  }
  if (
    lower.includes("construction") ||
    lower.includes("إنشاء") ||
    lower.includes("انشاء") ||
    lower.includes("строит") ||
    lower.includes("მშენებარ")
  ) {
    return underConstLabel || clean
  }
  return clean
}

export type BuyerLead = {
  id: string
  user_id?: string | null
  name: string
  phone: string
  email?: string | null
  available_cash: number | null
  max_installment: number | null
  budget: number | null
  payment_plan?: string | null
  unit_types?: string[] | null
  min_rooms?: number | null
  delivery_status?: string | null
  preferred_areas: string[] | string | null
  contact_messengers?: string[] | null
  country_code?: string | null
  currency_code?: string | null
  status?: string | null
  created_at: string
  updated_at?: string | null
}

export type LinkedUnitSummary = {
  id: string
  code?: string | null
  user_id?: string | null
  project_name: string | null
  area: string | null
  unit_type: string | null
  rooms?: number | null
  bedrooms?: number | null
  delivery_status?: string | null
  paid_amount: number | null
  contract_price: number | null
  installment_amount: number | null
  installment_frequency?: string | null
  willing_to_discount?: boolean | null
  discount_amount?: number | null
  name: string
  phone: string
  status?: string | null
  country_code?: string | null
  country?: string | null
}

export type UserVerificationBadgeInfo = {
  emailVerified: boolean
  phoneVerified: boolean
}

export type ConfirmLeadAction =
  | {
      type: "status"
      lead: BuyerLead
      newStatus: string
    }
  | {
      type: "delete"
      lead: BuyerLead
    }

export type DirectUnitInquiryItem = {
  key: string
  lead: BuyerLead
  parsed: ReturnType<typeof parseLeadDetails>
  unit: LinkedUnitSummary | null
  unitCode: string | null
  offer: any | null
  hasGeneralSearchProfile: boolean
  createdAt: string
}

export function deriveShortUnitCode(id: string, dbCode?: string | null) {
  if (dbCode && String(dbCode).trim()) return String(dbCode).trim()
  const numericCode = String(id || "")
    .replace(/\D/g, "")
    .slice(0, 5)
  const fallbackCode = String(id || "")
    .slice(0, 5)
    .toUpperCase()
  return `U-${numericCode.length >= 4 ? numericCode : fallbackCode}`
}

export function cleanAreaLabel(
  rawArea: string | null | undefined,
  locale: LocaleCode
): string {
  const localized = getLocalizedGeorgiaAreaName(rawArea, locale)
  if (locale === "ar") {
    return localized.replace(/\s*\([A-Za-z0-9\s/-]+\)\s*$/g, "").trim()
  }
  return localized
}

export function normalizeOfferStatus(rawOffer: any): string {
  const rawDiffs = Array.isArray(rawOffer?.diff_reasons)
    ? rawOffer.diff_reasons
    : []
  const hasPendingAdminTag = rawDiffs.includes(PENDING_ADMIN_TAG)
  if (
    rawOffer?.status === "pending_admin" ||
    (rawOffer?.status === "recommended" &&
      (rawOffer?.initiated_by === "buyer" || hasPendingAdminTag))
  ) {
    return "pending_admin"
  }
  return rawOffer?.status || "pending_seller"
}

export function isLeadUpdated(
  lead: BuyerLead,
  leadUpdatedMap?: Record<string, string>
): { updated: boolean; updatedAt: string | null } {
  const mappedAt = leadUpdatedMap?.[lead.id] || null
  if (mappedAt) {
    return { updated: true, updatedAt: mappedAt }
  }
  return { updated: false, updatedAt: null }
}

export function isOfferOwnedByLead(offer: any, lead: BuyerLead): boolean {
  if (!offer || !lead) return false

  if (offer.lead_id) {
    return String(offer.lead_id) === String(lead.id)
  }

  const leadSt = String(lead.status || "new").trim().toLowerCase()
  if (CLOSED_LEAD_STATUSES.has(leadSt) && offer.status !== "accepted") {
    return false
  }

  const leadTs = new Date(lead.created_at || 0).getTime()
  const offerTs = new Date(offer.created_at || 0).getTime()
  if (
    Number.isFinite(leadTs) &&
    Number.isFinite(offerTs) &&
    offerTs < leadTs - 10 * 60 * 1000
  ) {
    return false
  }

  if (
    lead.user_id &&
    offer.buyer_user_id &&
    String(offer.buyer_user_id) === String(lead.user_id)
  ) {
    return true
  }
  const leadPhoneDigits = String(lead.phone || "").replace(/\D/g, "")
  const offerPhoneDigits = String(offer.buyer_phone || "").replace(/\D/g, "")
  if (
    leadPhoneDigits.length >= 8 &&
    offerPhoneDigits.length >= 8 &&
    leadPhoneDigits.slice(-8) === offerPhoneDigits.slice(-8)
  ) {
    return true
  }
  return false
}

export function isSelfOfferForLead(
  offer: any,
  units: LinkedUnitSummary[]
): boolean {
  if (!offer) return false
  const unit = units.find((u) => String(u.id) === String(offer.property_id))
  if (!unit) return false
  if (
    offer.buyer_user_id &&
    unit.user_id &&
    String(offer.buyer_user_id) === String(unit.user_id)
  ) {
    return true
  }
  const bPhone = String(offer.buyer_phone || "").replace(/\D/g, "")
  const sPhone = String(unit.phone || "").replace(/\D/g, "")
  if (
    bPhone.length >= 8 &&
    sPhone.length >= 8 &&
    bPhone.slice(-8) === sPhone.slice(-8)
  ) {
    return true
  }
  return false
}

export function isBuyerPhoneVerified(
  lead: BuyerLead,
  verificationMap?: Record<string, UserVerificationBadgeInfo>
): boolean {
  if (lead.user_id && verificationMap?.[lead.user_id]?.phoneVerified) {
    return true
  }
  return false
}

export function isBuyerEmailVerified(
  lead: BuyerLead,
  verificationMap?: Record<string, UserVerificationBadgeInfo>
): boolean {
  if (lead.user_id && verificationMap?.[lead.user_id]?.emailVerified) {
    return true
  }
  return false
}

export function findMatchingUnitForLead(
  unitCode: string | null,
  cleanTargetUnit: string,
  units: LinkedUnitSummary[],
  directPropertyId?: string | null
): LinkedUnitSummary | null {
  if (!units || units.length === 0) return null

  if (directPropertyId) {
    const byDirectId = units.find(
      (u) => String(u.id) === String(directPropertyId)
    )
    if (byDirectId) return byDirectId
  }

  if (unitCode) {
    const cleanCode = unitCode.toUpperCase()
    const byCode = units.find(
      (u) =>
        (u.code && String(u.code).trim().toUpperCase() === cleanCode) ||
        deriveShortUnitCode(u.id, u.code).toUpperCase() === cleanCode ||
        `U-${u.id.slice(0, 5).toUpperCase()}` === cleanCode ||
        u.id.toUpperCase().startsWith(cleanCode.replace("U-", ""))
    )
    if (byCode) return byCode
  }

  const byProjectName = units.find(
    (u) =>
      u.project_name &&
      cleanTargetUnit.includes(u.project_name.trim()) &&
      (!u.area || cleanTargetUnit.includes(u.area.trim()))
  )
  if (byProjectName) return byProjectName

  return (
    units.find(
      (u) => u.project_name && cleanTargetUnit.includes(u.project_name.trim())
    ) || null
  )
}

export function parseLeadDetails({
  lead,
  units,
  offers,
  locale,
  dir,
  leadsPrompts,
}: {
  lead: BuyerLead
  units: LinkedUnitSummary[]
  offers: any[]
  locale: LocaleCode
  dir: "rtl" | "ltr"
  leadsPrompts: Record<string, any>
}) {
  const sep = dir === "rtl" ? "، " : ", "
  const areasList = Array.isArray(lead.preferred_areas)
    ? lead.preferred_areas.filter(Boolean)
    : lead.preferred_areas
      ? [String(lead.preferred_areas)]
      : []

  const areasRaw = areasList
    .join(sep)
    .replace(/الرحاب/g, "King David Residences")
  const planRaw = lead.payment_plan || ""

  const directOffers = (offers || [])
    .map((o) => ({ ...o, status: normalizeOfferStatus(o) }))
    .filter((o) => {
      if (o.status === "recommended") return false
      if (isSelfOfferForLead(o, units)) return false
      return isOfferOwnedByLead(o, lead)
    })

  const offerLinkedByLeadId =
    directOffers.find((o) => String(o.lead_id || "") === String(lead.id)) ||
    null
  const latestActiveDirectOffer =
    directOffers.find((o) => o.status !== "rejected") || null
  const latestDirectOffer =
    latestActiveDirectOffer || offerLinkedByLeadId || directOffers[0] || null

  const isLegacyUnitLead =
    areasRaw.includes("🎯") ||
    areasRaw.includes("U-") ||
    planRaw.includes("مهتم بوحدة")

  const isDirectUnitSource = (() => {
    if (isLegacyUnitLead) return true
    if (!offerLinkedByLeadId || areasList.length > 1) return false
    const leadTime = new Date(lead.created_at).getTime()
    const offerTime = new Date(
      offerLinkedByLeadId.created_at || lead.created_at
    ).getTime()
    return (
      Number.isFinite(leadTime) &&
      Number.isFinite(offerTime) &&
      Math.abs(offerTime - leadTime) <= 120_000
    )
  })()

  const isPureUnitInquiry = isLegacyUnitLead
  const isUnitLead = isPureUnitInquiry

  const codeMatch = `${areasRaw} ${planRaw}`.match(/U-[A-Z0-9]+/i)
  let unitCode = codeMatch ? codeMatch[0].toUpperCase() : null

  const matchedUnit = isDirectUnitSource
    ? findMatchingUnitForLead(
        unitCode,
        areasRaw,
        units,
        latestDirectOffer?.property_id
      )
    : null

  if (!unitCode && matchedUnit) {
    unitCode = deriveShortUnitCode(matchedUnit.id, matchedUnit.code)
  }

  let readinessBadge: { text: string; className: string } | null = null
  if (
    latestDirectOffer?.payment_readiness === "48h" ||
    latestDirectOffer?.payment_readiness === "1_week" ||
    planRaw.includes("48") ||
    planRaw.includes("خلال أسبوع")
  ) {
    readinessBadge = {
      text: leadsPrompts.readiness?.week || "",
      className: "bg-red-50 text-red-700 border border-red-200",
    }
  } else if (
    latestDirectOffer?.payment_readiness === "2_weeks" ||
    planRaw.includes("شهر لـ 3 شهور") ||
    planRaw.includes("خلال شهر")
  ) {
    readinessBadge = {
      text: leadsPrompts.readiness?.month || "",
      className: "bg-amber-50 text-amber-800 border border-amber-200",
    }
  } else if (planRaw.includes("يجمع معلومات")) {
    readinessBadge = {
      text: leadsPrompts.readiness?.info || "",
      className: "bg-slate-100 text-slate-700 border border-slate-200",
    }
  }

  let customerNotes = ""
  if (planRaw.includes("أسئلة العميل:")) {
    customerNotes = planRaw.split("أسئلة العميل:")[1]?.trim() || ""
  } else if (planRaw.includes("ملاحظات:")) {
    customerNotes = planRaw.split("ملاحظات:")[1]?.trim() || ""
  }

  const preferredAreasList = isLegacyUnitLead
    ? []
    : areasList
        .map((a) =>
          cleanAreaLabel(a.replace(/الرحاب/g, "King David Residences"), locale)
        )
        .filter(Boolean)

  const localizedAreasStr = isLegacyUnitLead
    ? areasRaw
        .replace("🎯 مهتم بوحدة:", "")
        .replace(/\s*\([A-Za-z0-9\s/-]+\)\s*$/g, "")
        .trim()
    : preferredAreasList.join(sep)

  const cleanTargetUnit = localizedAreasStr || leadsPrompts.allAreas || ""

  return {
    isUnitLead,
    isPureUnitInquiry,
    isDirectUnitSource,
    unitCode,
    cleanTargetUnit,
    preferredAreasList,
    readinessBadge,
    customerNotes,
    matchedUnit,
    latestDirectOffer,
    directOffers,
  }
}

export function buildLeadWhatsAppMessage({
  lead,
  parsed,
  leadCur,
  locale,
  t,
  leadsPrompts,
  focusUnit,
}: {
  lead: BuyerLead
  parsed: ReturnType<typeof parseLeadDetails>
  leadCur: string
  locale: LocaleCode
  t: Record<string, any>
  leadsPrompts: Record<string, any>
  focusUnit?: LinkedUnitSummary | null
}) {
  const sep = locale === "ar" ? "، " : ", "
  const cashVal = Number(
    lead.available_cash || lead.budget || 0
  ).toLocaleString("en-US")
  const instVal = Number(lead.max_installment || 0).toLocaleString("en-US")
  const typesStr = Array.isArray(lead.unit_types)
    ? lead.unit_types.join(sep)
    : ""

  const targetUnit =
    focusUnit || (parsed.isPureUnitInquiry ? parsed.matchedUnit : null)

  if (targetUnit || parsed.isPureUnitInquiry) {
    const uCode = targetUnit
      ? deriveShortUnitCode(targetUnit.id, targetUnit.code)
      : parsed.unitCode || ""
    const unitTitle = targetUnit
      ? `${targetUnit.project_name || ""} - ${cleanAreaLabel(targetUnit.area, locale)} (${uCode})`
      : parsed.cleanTargetUnit
    return `${leadsPrompts.waUnitLeadPrefix} ${lead.name}${sep}${leadsPrompts.waUnitLeadMiddle} (${unitTitle}) — ${t.cashLabel} ${cashVal} ${leadCur} | ${t.installmentLabel} ${instVal} ${leadCur}.${parsed.customerNotes ? ` (${t.customerNotesLabel} ${parsed.customerNotes})` : ""} ${leadsPrompts.waUnitLeadSuffix}`
  }

  return `${leadsPrompts.waGeneralPrefix} ${lead.name}${sep}${leadsPrompts.waGeneralMiddle} (${parsed.cleanTargetUnit}) — ${t.cashLabel} ${cashVal} ${leadCur} | ${t.installmentLabel} ${instVal} ${leadCur}${typesStr ? ` | ${typesStr}` : ""}. ${leadsPrompts.waGeneralSuffix}`
}