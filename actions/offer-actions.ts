'use server'

import { headers } from 'next/headers'
import { randomBytes } from 'node:crypto'
import {
  getI18nForLocale,
  getServerI18n,
} from '@/lib/i18n/server-dictionary'
import { verifyTurnstileOnServer } from '@/lib/auth/admin-auth'
import { validateInternationalE164Phone } from '@/lib/utils/phone-validation'
import { saveUserPreferredLocale } from '@/lib/i18n/user-locale'
import {
  calculateSmartMatch,
  getUnitPricingGuardrails,
  isNonGeorgianLegacyArea,
  type MatchableBuyer,
  type MatchableUnit,
} from '@/lib/properties/matcher'
import {
  getOfferSupabase,
  getVerifiedClientSession,
  hashOfferPassword,
  isSelfDealOffer,
  isUnitOwnedByUser,
  makeOfferRefCode,
  normalizeOfferRecord,
  PENDING_ADMIN_TAG,
  revalidateAllOfferPaths,
  sanitizeGeorgiaProjectTitle,
  sanitizeUnitForPublicOrBuyer,
  setBuyerSessionCookie,
  type OfferRecord,
  type OfferStatusType,
} from '@/lib/offers/helpers'
import {
  ADMIN_SYNCED_PRICE_TAG,
  AUTO_PUBLISH_MATCH_THRESHOLD,
  BUYER_HIDDEN_TAG,
  BUYER_PAUSED_FOR_DEAL_TAG,
  countBuyerRealActiveOffers,
  DEFAULT_SITE_URL,
  freezeBuyerOtherPendingOffers,
  getBuyerActiveClosingDeal,
  getUnitActiveClosingDeal,
  MAX_ACTIVE_BUYER_OFFERS,
  PRIORITY_RETURNED_TAG,
  REOPENED_PROMPT_TAG,
  resolveBuyerEmail,
  resolveSellerEmail,
  SELLER_DELAYED_UNAVAILABLE_TAG,
  sendOfferTransactionalEmail,
  syncUnitOfferStatusAfterOfferChange,
} from '@/lib/offers/lifecycle'
export type { OfferRecord, OfferStatusType }

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const SAFE_EMAIL_REGEX = /^[^\s@%*]+@[^\s@%*]+\.[^\s@%*]+$/
const ALLOWED_READINESS = new Set(['48h', '1_week', '2_weeks'])
const ALLOWED_PAYMENT_METHODS = new Set(['bank_check', 'bank_transfer'])
const CLOSED_BUY_STATUSES = new Set([
  'closed',
  'archived',
  'completed',
  'sold',
  'purchased',
  'cancelled',
  'deleted',
])
const UNAVAILABLE_UNIT_STATUSES = new Set([
  'sold',
  'deleted_by_seller',
  'paused_by_seller',
  'paused_by_admin',
  'paused_deletion',
  'pending',
  'under_review',
  'rejected',
  'draft_unverified',
])

const offerSubmitRateMap = new Map<string, { count: number; resetAt: number }>()

function checkOfferRateLimit(key: string, maxRequests = 12): boolean {
  const now = Date.now()
  const rec = offerSubmitRateMap.get(key)
  if (!rec || now > rec.resetAt) {
    offerSubmitRateMap.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 })
    return true
  }
  if (rec.count >= maxRequests) return false
  rec.count += 1
  return true
}

function escapeLikePattern(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

function cleanPlainInput(val: unknown, maxLen = 180): string {
  return String(val || '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen)
}

function isLegacyPureUnitInquiry(lead: any): boolean {
  const areasList = Array.isArray(lead?.preferred_areas)
    ? lead.preferred_areas.filter(Boolean)
    : lead?.preferred_areas
      ? [String(lead.preferred_areas)]
      : []
  const areasRaw = areasList.join(', ')
  const planRaw = String(lead?.payment_plan || '')
  return (
    areasRaw.includes('🎯') ||
    areasRaw.includes('U-') ||
    planRaw.includes('مهتم بوحدة')
  )
}

function formatTpl(
  template: string | undefined,
  vars: Record<string, string | number>
): string {
  let out = String(template || '')
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, String(v ?? ''))
  }
  return out
}

function getOffersI18nForLocale(targetLocale?: string | null) {
  const { dict, locale, dir } = getI18nForLocale(targetLocale)
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>
  const aDict = ((dict.serverActions as Record<string, any>)?.admin ||
    {}) as Record<string, string>
  return { oDict, aDict, dict, locale, dir }
}

async function lockOtherPendingOffersOnUnit(
  supabase: any,
  unitId: string,
  acceptedOfferId: string
) {
  const { data: candidates } = await supabase
    .from('property_offers')
    .select('id, status, initiated_by, diff_reasons')
    .eq('property_id', unitId)
    .neq('id', acceptedOfferId)
    .in('status', [
      'pending_admin',
      'pending_seller',
      'counter_offered',
      'recommended',
    ])

  const nowIso = new Date().toISOString()
  for (const row of candidates || []) {
    const diffs = Array.isArray(row.diff_reasons) ? row.diff_reasons : []
    const isCompatPendingAdmin =
      row.status === 'recommended' &&
      (row.initiated_by === 'buyer' || diffs.includes(PENDING_ADMIN_TAG))

    if (row.status === 'recommended' && !isCompatPendingAdmin) {
      continue
    }

    const cleanedDiffs = diffs.filter(
      (d: string) => d !== PENDING_ADMIN_TAG && d !== REOPENED_PROMPT_TAG
    )
    await supabase
      .from('property_offers')
      .update({
        status: 'unit_locked',
        diff_reasons: cleanedDiffs,
        updated_at: nowIso,
      })
      .eq('id', row.id)
  }
}

export async function getAccountOffersDataAction() {
  const { dict, locale } = await getServerI18n()
  const oDict = (dict.accountPages as Record<string, any>)?.offers || {}

  const session = await getVerifiedClientSession()
  if (!session) {
    return {
      isLoggedIn: false,
      sells: [] as MatchableUnit[],
      buys: [] as MatchableBuyer[],
      sellerOffers: [] as Array<OfferRecord & { unit?: MatchableUnit }>,
      buyerOffers: [] as Array<OfferRecord & { unit?: MatchableUnit }>,
      smartRecommendations: [] as Array<{
        unit: MatchableUnit
        match: ReturnType<typeof calculateSmartMatch>
        recommendedByAdmin: boolean
        existingOfferId?: string
      }>,
    }
  }

  const { supabase, user: profile } = session

  const [
    { data: mySellsData },
    { data: myBuysData },
    { data: activeMarketData },
    { data: offersData },
  ] = await Promise.all([
    supabase
      .from('sell_requests')
      .select('*')
      .eq('user_id', profile.id)
      .neq('status', 'deleted_by_seller')
      .order('created_at', { ascending: false }),
    supabase
      .from('buy_requests')
      .select('*')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('sell_requests')
      .select('*')
      .in('status', [
        'active',
        'approved',
        'published',
        'offer_received',
        'transferring',
        'sold',
        'paused_by_seller',
        'paused_by_admin',
        'deleted_by_seller',
      ])
      .order('is_featured', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('property_offers')
      .select('*')
      .order('created_at', { ascending: false }),
  ])

  const mySells = ((mySellsData || []) as any[])
    .map((u) => sanitizeUnitForPublicOrBuyer(u)!)
    .filter(Boolean)
  const myBuys = (myBuysData || []) as MatchableBuyer[]
  const allOffers = ((offersData || []) as any[]).map(normalizeOfferRecord)

  const myUnitIds = new Set<string>(mySells.map((u) => String(u.id)))
  const myLeadIds = new Set<string>(myBuys.map((b) => String(b.id)))

  const allKnownUnitsMap = new Map<string, MatchableUnit>()
  mySells.forEach((u) => allKnownUnitsMap.set(String(u.id), u))
  ;(activeMarketData || []).forEach((u: any) => {
    const clean = sanitizeUnitForPublicOrBuyer(u)
    if (clean) allKnownUnitsMap.set(String(clean.id), clean)
  })

  const lockedByAcceptedOfferUnitIds = new Set<string>(
    allOffers
      .filter((o) => {
        if (o.status !== 'accepted') return false
        const u = allKnownUnitsMap.get(String(o.property_id))
        const st = String(u?.status || '').trim().toLowerCase()
        return Boolean(u) && st !== 'sold' && st !== 'deleted_by_seller'
      })
      .map((o) => String(o.property_id))
  )

  const sellerOffers = allOffers
    .filter((o) => {
      const unit = allKnownUnitsMap.get(String(o.property_id))
      if (isSelfDealOffer(o, unit)) return false
      const isMine =
        myUnitIds.has(String(o.property_id)) ||
        String(o.seller_user_id || '') === String(profile.id)
      if (!isMine) return false

      if (
        o.status === 'recommended' ||
        o.status === 'pending_admin' ||
        o.status === 'rejected' ||
        o.status === 'unit_locked'
      ) {
        return false
      }

      if (
        lockedByAcceptedOfferUnitIds.has(String(o.property_id)) &&
        o.status !== 'accepted'
      ) {
        return false
      }

      return true
    })
    .map((o) => ({
      ...o,
      buyer_name: null,
      buyer_phone: null,
      unit: allKnownUnitsMap.get(String(o.property_id)),
    }))
    .sort((a, b) => {
      if (a.status === 'accepted' && b.status !== 'accepted') return -1
      if (b.status === 'accepted' && a.status !== 'accepted') return 1
      return Number(b.offered_cash) - Number(a.offered_cash)
    })

  const buyerOffers = allOffers
    .filter((o) => {
      const unit = allKnownUnitsMap.get(String(o.property_id))
      if (isSelfDealOffer(o, unit)) return false
      if (myUnitIds.has(String(o.property_id))) return false
      const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
      if (diffs.includes(BUYER_HIDDEN_TAG)) return false

      return (
        (String(o.buyer_user_id || '') === String(profile.id) ||
          (o.lead_id && myLeadIds.has(String(o.lead_id)))) &&
        o.status !== 'recommended'
      )
    })
    .map((o) => ({
      ...o,
      unit: allKnownUnitsMap.get(String(o.property_id)),
    }))
    .sort((a, b) => {
      const getPriority = (item: OfferRecord & { unit?: MatchableUnit }) => {
        const uStatus = String(item.unit?.status || '').toLowerCase()
        if (uStatus === 'sold' && item.status === 'accepted') return 15
        if (
          uStatus === 'sold' ||
          uStatus === 'deleted_by_seller' ||
          uStatus === 'paused_by_seller' ||
          uStatus === 'paused_by_admin'
        ) {
          return 90
        }
        if (item.status === 'accepted') return 10
        if (item.status === 'counter_offered') return 20
        const diffs = Array.isArray(item.diff_reasons) ? item.diff_reasons : []
        if (item.status === 'unit_locked' && diffs.includes(REOPENED_PROMPT_TAG))
          return 25
        if (item.status === 'pending_seller' || item.status === 'pending_admin')
          return 30
        if (item.status === 'unit_locked') return 40
        return 80
      }
      return getPriority(a) - getPriority(b)
    })

  const buyerHasActiveClosingDeal = buyerOffers.some((bo) => {
    if (bo.status !== 'accepted') return false
    const uSt = String(bo.unit?.status || '').trim().toLowerCase()
    return Boolean(bo.unit) && uSt !== 'sold' && uSt !== 'deleted_by_seller'
  })

  const activeBuyerReq =
    myBuys.find((b) => {
      const st = String((b as any).status || '').trim().toLowerCase()
      if (CLOSED_BUY_STATUSES.has(st)) return false
      return !isLegacyPureUnitInquiry(b)
    }) || null

  const smartRecommendations: Array<{
    unit: MatchableUnit
    match: ReturnType<typeof calculateSmartMatch>
    recommendedByAdmin: boolean
    existingOfferId?: string
  }> = []

  const matchLabels = {
    cashExact: oDict.matchCashExact,
    cashNegotiableBridge: oDict.matchCashBridge,
    cashSlightlyHigher: oDict.diffCashHigher,
    instMatch: oDict.matchInst,
    instHigher: oDict.diffInstHigher,
    areaMatch: oDict.matchArea,
    areaDiff: oDict.diffArea,
    typeMatch: oDict.matchType,
    typeDiff: oDict.diffType,
    roomsMatch: oDict.matchRooms,
    roomsDiff: oDict.diffRooms,
    deliveryDiff: oDict.diffDelivery,
  }

  if (activeBuyerReq && !buyerHasActiveClosingDeal) {
    const alreadyOfferedUnitIds = new Set<string>(
      buyerOffers.map((bo) => String(bo.property_id))
    )

    const adminRecOffers = allOffers.filter(
      (o) =>
        o.status === 'recommended' &&
        !myUnitIds.has(String(o.property_id)) &&
        !lockedByAcceptedOfferUnitIds.has(String(o.property_id)) &&
        (String(o.lead_id || '') === String(activeBuyerReq.id) ||
          (!o.lead_id && String(o.buyer_user_id || '') === String(profile.id)))
    )
    const adminRecMap = new Map<string, string>(
      adminRecOffers.map((o) => [String(o.property_id), String(o.id)])
    )

    const candidateMarketUnits = ((activeMarketData || []) as any[])
      .map((u) => sanitizeUnitForPublicOrBuyer(u)!)
      .filter(
        (u) =>
          u &&
          (u.status === 'active' ||
            u.status === 'approved' ||
            u.status === 'published' ||
            u.status === 'offer_received') &&
          !lockedByAcceptedOfferUnitIds.has(String(u.id)) &&
          !isNonGeorgianLegacyArea(u.area) &&
          !myUnitIds.has(String(u.id)) &&
          !alreadyOfferedUnitIds.has(String(u.id))
      )

    candidateMarketUnits.forEach((unit) => {
      const m = calculateSmartMatch(unit, activeBuyerReq, matchLabels, locale)
      const isFromAdmin = adminRecMap.has(String(unit.id))

      if (isFromAdmin || m.score >= AUTO_PUBLISH_MATCH_THRESHOLD) {
        smartRecommendations.push({
          unit,
          match: m,
          recommendedByAdmin: isFromAdmin,
          existingOfferId: adminRecMap.get(String(unit.id)),
        })
      }
    })

    smartRecommendations.sort((a, b) => {
      if (a.recommendedByAdmin !== b.recommendedByAdmin) {
        return a.recommendedByAdmin ? -1 : 1
      }
      return b.match.score - a.match.score
    })
  }

  return {
    isLoggedIn: true,
    userId: profile.id,
    userName: profile.name,
    sells: mySells,
    buys: myBuys,
    sellerOffers,
    buyerOffers,
    smartRecommendations,
  }
}

export async function submitBuyerOfferAction(payload: {
  propertyId: string
  offeredCash: number
  paymentReadiness: '48h' | '1_week' | '2_weeks'
  paymentMethod: 'bank_check' | 'bank_transfer'
  guestName?: string
  guestPhone?: string
  guestEmail?: string
  guestPassword?: string
  buyerNotes?: string
  turnstileToken?: string
}): Promise<{
  success: boolean
  error?: string
  offerId?: string
  offerRef?: string
  isBackupWaitlist?: boolean
  accountCreated?: boolean
}> {
  const { dict, locale, dir } = await getServerI18n()
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>
  const accCommon = (dict.accountPages as Record<string, any>)?.common || {}
  const formsDict = (dict.serverActions as Record<string, any>)?.forms || {}
  const authDict = (dict.serverActions as Record<string, any>)?.auth || {}
  const phoneMessages = (dict.common as Record<string, any>)?.phoneValidation

  try {
    const cleanPropertyId = String(payload.propertyId || '').trim()
    if (!UUID_REGEX.test(cleanPropertyId)) {
      return { success: false, error: oDict.errUnitNotFound }
    }

    const safeReadiness: '48h' | '1_week' | '2_weeks' = ALLOWED_READINESS.has(
      payload.paymentReadiness
    )
      ? payload.paymentReadiness
      : '48h'
    const safePaymentMethod: 'bank_check' | 'bank_transfer' =
      ALLOWED_PAYMENT_METHODS.has(payload.paymentMethod)
        ? payload.paymentMethod
        : 'bank_check'

    const supabase = await getOfferSupabase()
    const session = await getVerifiedClientSession()
    const authenticatedUser = session?.user || null

    const isStaffCaller = Boolean(
      authenticatedUser &&
        ['owner', 'admin', 'moderator', 'sales'].includes(
          String(authenticatedUser.role || '').toLowerCase()
        )
    )

    if (!isStaffCaller) {
      const hdrs = await headers()
      const clientIp =
        hdrs.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        hdrs.get('x-real-ip')?.trim() ||
        'unknown'
      const rateKey = authenticatedUser
        ? `offer:user:${authenticatedUser.id}`
        : `offer:ip:${clientIp}`

      if (!checkOfferRateLimit(rateKey, authenticatedUser ? 15 : 8)) {
        return {
          success: false,
          error: authDict.turnstile || oDict.errSubmitFailed,
        }
      }

      if (!authenticatedUser || payload.turnstileToken !== undefined) {
        const isHuman = await verifyTurnstileOnServer(
          payload.turnstileToken || null
        )
        if (!isHuman) {
          return {
            success: false,
            error: authDict.turnstile || oDict.errSubmitFailed,
          }
        }
      }
    }

    let buyerUser = authenticatedUser
    let sessionId = authenticatedUser?.id || null
    let accountCreatedNow = false
    let setupPasswordToken = ''

    const cleanGuestName = cleanPlainInput(payload.guestName, 120)
    let cleanGuestPhone = String(payload.guestPhone || '')
      .trim()
      .replace(/\s+/g, '')
      .replace(/[^0-9+]/g, '')
      .slice(0, 25)
    const cleanGuestEmail = String(payload.guestEmail || '')
      .trim()
      .toLowerCase()
      .slice(0, 160)
    const cleanGuestPassword = String(payload.guestPassword || '')
      .trim()
      .slice(0, 128)
    const cleanBuyerNotes = cleanPlainInput(payload.buyerNotes, 240)

    if (!sessionId) {
      if (
        !cleanGuestName ||
        cleanGuestName.length < 2 ||
        !SAFE_EMAIL_REGEX.test(cleanGuestEmail)
      ) {
        return { success: false, error: oDict.errLoginRequired }
      }

      const phoneCheck = validateInternationalE164Phone(
        cleanGuestPhone,
        undefined,
        locale,
        phoneMessages
      )
      if (!phoneCheck.valid) {
        return {
          success: false,
          error: phoneCheck.error || oDict.errLoginRequired,
        }
      }
      cleanGuestPhone = phoneCheck.e164
    }

    // 1. فحص الوحدة والحالة والسعر أولاً قبل إنشاء أي حساب ضيف
    const { data: unit } = await supabase
      .from('sell_requests')
      .select('*')
      .eq('id', cleanPropertyId)
      .maybeSingle()

    if (!unit) return { success: false, error: oDict.errUnitNotFound }

    const buyerNameFinal =
      buyerUser?.name || cleanGuestName || formsDict.buyerFallback || ''
    const buyerPhoneFinal = buyerUser?.phone || cleanGuestPhone || ''
    const buyerEmailFinal = String(buyerUser?.email || cleanGuestEmail || '')
      .trim()
      .toLowerCase()
    const sellerEmailNorm = String(unit.email || '').trim().toLowerCase()

    if (
      (sessionId &&
        unit.user_id &&
        String(unit.user_id) === String(sessionId)) ||
      (buyerEmailFinal && sellerEmailNorm && buyerEmailFinal === sellerEmailNorm) ||
      isSelfDealOffer(
        { buyer_user_id: sessionId, buyer_phone: buyerPhoneFinal },
        unit
      )
    ) {
      return {
        success: false,
        error: oDict.errCannotOfferOwnUnit || oDict.errSubmitFailed,
      }
    }

    const cleanUnitStatus = String(unit.status || '').trim().toLowerCase()
    if (UNAVAILABLE_UNIT_STATUSES.has(cleanUnitStatus)) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    const alreadyAcceptedDeal = await getUnitActiveClosingDeal(
      supabase,
      String(unit.id)
    )

    if (
      alreadyAcceptedDeal &&
      sessionId &&
      String(alreadyAcceptedDeal.buyer_user_id || '') === String(sessionId)
    ) {
      return {
        success: true,
        offerId: String(alreadyAcceptedDeal.id),
        offerRef: makeOfferRefCode(String(alreadyAcceptedDeal.id)),
      }
    }

    // منع المشتري الذي لديه صفقة جارية حالياً على وحدة أخرى من تقديم عروض جديدة
    if (sessionId) {
      const buyerActiveDeal = await getBuyerActiveClosingDeal(supabase, {
        buyerUserId: sessionId,
        excludePropertyId: String(unit.id),
      })
      if (buyerActiveDeal) {
        return {
          success: false,
          error: oDict.errBuyerDoubleAcceptance,
        }
      }
    }

    const isUnitCurrentlyInClosing =
      cleanUnitStatus === 'transferring' || Boolean(alreadyAcceptedDeal)

    let activeLeadForLookup: any = null
    if (sessionId) {
      const { data: existingLeads } = await supabase
        .from('buy_requests')
        .select('*')
        .eq('user_id', sessionId)
        .order('created_at', { ascending: false })
        .limit(10)

      activeLeadForLookup =
        (existingLeads || []).find((l: any) => {
          const st = String(l.status || 'new').trim().toLowerCase()
          return !CLOSED_BUY_STATUSES.has(st) && !isLegacyPureUnitInquiry(l)
        }) || null
    }

    let existingOfferRow: any = null
    if (sessionId) {
      let existingQuery = supabase
        .from('property_offers')
        .select('id, status, diff_reasons, initiated_by')
        .eq('property_id', unit.id)
        .order('created_at', { ascending: false })
        .limit(1)

      if (activeLeadForLookup?.id) {
        existingQuery = existingQuery.or(
          `buyer_user_id.eq.${sessionId},lead_id.eq.${activeLeadForLookup.id}`
        )
      } else {
        existingQuery = existingQuery.eq('buyer_user_id', sessionId)
      }

      const { data: existingOffer } = await existingQuery.maybeSingle()
      existingOfferRow = existingOffer
        ? normalizeOfferRecord(existingOffer)
        : null
    }

    if (existingOfferRow?.status === 'rejected') {
      return {
        success: false,
        error: oDict.errOfferAlreadyClosedOnUnit,
      }
    }

    if (
      existingOfferRow &&
      ['pending_seller', 'counter_offered', 'accepted'].includes(
        existingOfferRow.status
      )
    ) {
      return {
        success: false,
        error: oDict.errCannotEditSentOffer,
      }
    }

    // الحفاظ على أولوية المشتري المسجّل مسبقاً في قائمة الانتظار دون تصفير توقيته أو تكرار الإشعار
    if (existingOfferRow?.status === 'unit_locked' && isUnitCurrentlyInClosing) {
      return {
        success: true,
        offerId: String(existingOfferRow.id),
        offerRef: makeOfferRefCode(String(existingOfferRow.id)),
        isBackupWaitlist: true,
      }
    }

    // فحص حد الـ 3 عروض النشطة حتى لو كان للوحدة صف ترشيح (recommended) أو قائمة انتظار سابقة
    const isExistingAlreadyCountedActive = Boolean(
      existingOfferRow &&
        ['pending_admin', 'pending_seller', 'counter_offered'].includes(
          existingOfferRow.status
        )
    )

    if (
      sessionId &&
      !isExistingAlreadyCountedActive &&
      !isUnitCurrentlyInClosing
    ) {
      const activeOfferCount = await countBuyerRealActiveOffers(supabase, {
        buyerUserId: sessionId,
        leadId: activeLeadForLookup?.id || null,
        excludePropertyId: String(unit.id),
      })

      if (activeOfferCount >= MAX_ACTIVE_BUYER_OFFERS) {
        return {
          success: false,
          error: oDict.errMaxActiveOffersReached,
        }
      }
    }

    const guardrails = getUnitPricingGuardrails(unit)
    const requiredPaidCash = Math.max(1, Number(guardrails.requiredCash) || 1)
    const cleanOfferedCash = Math.round(Number(payload.offeredCash) || 0)

    if (!Number.isFinite(cleanOfferedCash) || cleanOfferedCash <= 0) {
      return {
        success: false,
        error: oDict.errOfferSanityIncomplete || oDict.errSubmitFailed,
      }
    }

    if (!guardrails.allowNegotiation && cleanOfferedCash < requiredPaidCash) {
      return { success: false, error: oDict.errFixedPriceOnly }
    }

    if (guardrails.allowNegotiation) {
      if (cleanOfferedCash > requiredPaidCash) {
        return {
          success: false,
          error: `${oDict.errOfferExceedsPaid} ($${requiredPaidCash.toLocaleString('en-US')})`,
        }
      }
      const sanityFloor = Math.round(requiredPaidCash * 0.5)
      if (cleanOfferedCash < sanityFloor) {
        return {
          success: false,
          error: oDict.errOfferSanityIncomplete,
        }
      }
    }

    const finalOfferedCash = guardrails.allowNegotiation
      ? Math.min(requiredPaidCash, cleanOfferedCash)
      : requiredPaidCash

    // 2. إنشاء حساب الضيف فقط بعد التأكد من صحة كل شروط الوحدة والعرض
    const guestProvidedPassword = cleanGuestPassword.length >= 8

    if (!sessionId && cleanGuestPhone && cleanGuestEmail) {
      const phoneTail = cleanGuestPhone.replace(/\D/g, '').slice(-8)
      const [{ data: emailCandidates }, { data: phoneCandidates }] =
        await Promise.all([
          supabase
            .from('users')
            .select('id, email')
            .ilike('email', escapeLikePattern(cleanGuestEmail))
            .limit(5),
          phoneTail.length >= 8
            ? supabase
                .from('users')
                .select('id, phone')
                .ilike('phone', `%${phoneTail}`)
                .limit(5)
            : Promise.resolve({ data: [] }),
        ])

      const existingByEmail = (emailCandidates || []).find(
        (u: any) =>
          String(u.email || '').trim().toLowerCase() === cleanGuestEmail
      )
      const existingByPhone = (phoneCandidates || []).find((u: any) =>
        String(u.phone || '')
          .replace(/\D/g, '')
          .endsWith(phoneTail)
      )

      if (existingByEmail) {
        return {
          success: false,
          error: authDict.emailExists,
        }
      }
      if (existingByPhone) {
        return {
          success: false,
          error: authDict.phoneExists,
        }
      }

      const autoPass = guestProvidedPassword
        ? cleanGuestPassword
        : randomBytes(12).toString('hex')
      const passHash = hashOfferPassword(autoPass)
      setupPasswordToken = randomBytes(24).toString('hex')

      const { data: createdUser } = await supabase
        .from('users')
        .insert({
          name: cleanGuestName,
          phone: cleanGuestPhone,
          email: cleanGuestEmail,
          password_hash: passHash,
          country: 'GE',
          role: 'user',
          status: 'active',
          is_verified: false,
          otp_code: setupPasswordToken,
          otp_expiry: new Date(
            Date.now() + 7 * 24 * 60 * 60 * 1000
          ).toISOString(),
        })
        .select(
          'id, name, email, phone, role, status, is_verified, password_hash'
        )
        .maybeSingle()

      if (createdUser) {
        buyerUser = createdUser
        sessionId = String(createdUser.id)
        accountCreatedNow = true
        await setBuyerSessionCookie(sessionId, passHash)
        await saveUserPreferredLocale(supabase, sessionId, locale)
      }
    }

    let activeLead: any = activeLeadForLookup
    if (!activeLead && buyerPhoneFinal) {
      const rawCity = String(unit.area || 'Tbilisi')
        .split(/\s*[-–—]\s*/)[0]
        .trim()
      const targetCity = rawCity || 'Tbilisi'

      const { data: createdLead } = await supabase
        .from('buy_requests')
        .insert({
          user_id: sessionId,
          country: 'GE',
          country_code: 'GE',
          currency_code: 'USD',
          name: buyerNameFinal,
          phone: buyerPhoneFinal,
          email: buyerUser?.email || cleanGuestEmail || null,
          available_cash: finalOfferedCash,
          budget: Number(unit.contract_price) || finalOfferedCash,
          max_installment: Number(unit.installment_amount) || 0,
          payment_plan:
            unit.installment_frequency || formsDict.defaultMonthly || '',
          preferred_areas: [targetCity],
          unit_types: [unit.unit_type || accCommon.defaultUnitType || ''],
          min_rooms: Number(unit.rooms) || 1,
          delivery_status:
            unit.delivery_status || formsDict.defaultReady || '',
          status: 'new',
        })
        .select('*')
        .maybeSingle()
      activeLead = createdLead
    }

    const matchInfo = activeLead
      ? calculateSmartMatch(unit, activeLead, undefined, locale)
      : { score: 92, matches: [], differences: [] }

    const reasonsList = [...matchInfo.matches]
    if (cleanBuyerNotes) {
      reasonsList.push(`💬 ${cleanBuyerNotes.slice(0, 180)}`)
    }

    // إلزام مرور كل عرض شراء جديد على الإدارة/السيلز أولاً قبل وصوله للبائع (بدون أي استثناء)
    const initialOfferStatus: OfferStatusType = isUnitCurrentlyInClosing
      ? 'unit_locked'
      : 'pending_admin'

    const existingOfferId = existingOfferRow?.id
      ? String(existingOfferRow.id)
      : null

    const cleanDiffReasons = [...matchInfo.differences].filter(
      (d) =>
        d !== BUYER_HIDDEN_TAG &&
        d !== REOPENED_PROMPT_TAG &&
        d !== ADMIN_SYNCED_PRICE_TAG &&
        d !== SELLER_DELAYED_UNAVAILABLE_TAG &&
        d !== BUYER_PAUSED_FOR_DEAL_TAG
    )

    const offerRow = {
      property_id: unit.id,
      lead_id: activeLead?.id || null,
      buyer_user_id: sessionId,
      seller_user_id: unit.user_id || null,
      buyer_name: buyerNameFinal,
      buyer_phone: buyerPhoneFinal,
      offered_cash: finalOfferedCash,
      counter_cash: null,
      required_cash: requiredPaidCash,
      payment_readiness: safeReadiness,
      payment_method: safePaymentMethod,
      match_score: matchInfo.score,
      match_reasons: reasonsList,
      diff_reasons: cleanDiffReasons,
      status: initialOfferStatus,
      initiated_by: 'buyer',
      updated_at: new Date().toISOString(),
    }

    const fallbackCompatibleRow = {
      ...offerRow,
      status: isUnitCurrentlyInClosing ? 'unit_locked' : 'recommended',
      diff_reasons: isUnitCurrentlyInClosing
        ? cleanDiffReasons
        : [...cleanDiffReasons, PENDING_ADMIN_TAG],
    }

    let savedOfferId = existingOfferId || ''

    if (existingOfferId) {
      let { error } = await supabase
        .from('property_offers')
        .update(offerRow)
        .eq('id', existingOfferId)
      if (error) {
        const retry = await supabase
          .from('property_offers')
          .update(fallbackCompatibleRow)
          .eq('id', existingOfferId)
        error = retry.error
      }
      if (error) return { success: false, error: oDict.errSubmitFailed }
    } else {
      let { data: insertedOffer, error } = await supabase
        .from('property_offers')
        .insert(offerRow)
        .select('id')
        .single()
      if (error || !insertedOffer) {
        const retry = await supabase
          .from('property_offers')
          .insert(fallbackCompatibleRow)
          .select('id')
          .single()
        insertedOffer = retry.data
        error = retry.error
      }
      if (error || !insertedOffer) {
        return { success: false, error: oDict.errSubmitFailed }
      }
      savedOfferId = String(insertedOffer.id)
    }

    const offerRef = makeOfferRefCode(savedOfferId)
    const projectTitle = sanitizeGeorgiaProjectTitle(unit.project_name)
    const offerTypeLabel = isUnitCurrentlyInClosing
      ? oDict.guestOfferTypeWaitlist
      : oDict.guestOfferTypePurchase
    const amountFormatted = `$${finalOfferedCash.toLocaleString('en-US')}`
    const resolvedBuyerEmail = buyerUser?.email || cleanGuestEmail || ''

    if (accountCreatedNow && cleanGuestEmail && setupPasswordToken) {
      const actionUrl = guestProvidedPassword
        ? `${DEFAULT_SITE_URL}/login?verified=1&email=${encodeURIComponent(cleanGuestEmail)}&token=${encodeURIComponent(setupPasswordToken)}`
        : `${DEFAULT_SITE_URL}/set-password?token_hash=${encodeURIComponent(setupPasswordToken)}&next=${encodeURIComponent('/account/offers?role=buyer')}`

      sendOfferTransactionalEmail({
        to: cleanGuestEmail,
        dir,
        subject: formatTpl(oDict.guestOfferEmailSubject, {
          ref: offerRef,
          project: projectTitle,
        }),
        heading: formatTpl(oDict.guestOfferEmailHeading, {
          name: buyerNameFinal,
        }),
        bodyLines: [
          formatTpl(oDict.guestOfferEmailLine1, {
            offerType: offerTypeLabel,
            amount: amountFormatted,
            project: projectTitle,
            ref: offerRef,
          }),
          oDict.guestOfferEmailLine2,
          oDict.guestOfferEmailLine3,
        ],
        ctaText: guestProvidedPassword
          ? authDict.welcomeEmailBtn || oDict.guestOfferEmailCta
          : oDict.guestOfferEmailCta,
        ctaUrl: actionUrl,
      }).catch(() => {})
    } else if (resolvedBuyerEmail) {
      sendOfferTransactionalEmail({
        to: resolvedBuyerEmail,
        dir,
        subject: formatTpl(oDict.buyerOfferConfirmEmailSubject, {
          ref: offerRef,
          project: projectTitle,
        }),
        heading: formatTpl(oDict.buyerOfferConfirmEmailHeading, {
          name: buyerNameFinal,
        }),
        bodyLines: [
          formatTpl(oDict.buyerOfferConfirmEmailLine1, {
            offerType: offerTypeLabel,
            amount: amountFormatted,
            project: projectTitle,
            ref: offerRef,
          }),
          oDict.buyerOfferConfirmEmailLine2,
        ],
        ctaText: oDict.buyerOfferConfirmEmailCta,
        ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=buyer&offerId=${savedOfferId}`,
      }).catch(() => {})
    }

    const notifsToInsert: any[] = [
      {
        user_id: null,
        role: 'admin',
        title: isUnitCurrentlyInClosing
          ? `⏳ ${oDict.waitlistAdminNotifTitle} (${offerRef}): ${projectTitle}`
          : `🎯 ${oDict.adminNewOfferNotifTitle} (${offerRef}): ${projectTitle}`,
        message: `${buyerNameFinal} (${buyerPhoneFinal}) — ${amountFormatted}`,
        type: 'lead',
        link: isUnitCurrentlyInClosing
          ? `/admin/deals?offerId=${savedOfferId}`
          : `/admin/offers?offerId=${savedOfferId}`,
        is_read: false,
      },
    ]

    if (sessionId) {
      notifsToInsert.push({
        user_id: sessionId,
        role: 'client',
        title: isUnitCurrentlyInClosing
          ? `⏳ ${oDict.waitlistSubmittedSuccess}`
          : `✅ ${oDict.offerSubmittedSuccess}`,
        message: `${projectTitle} (${offerRef}) — ${amountFormatted}`,
        type: 'new_offer',
        link: `/account/offers?role=buyer&offerId=${savedOfferId}`,
        is_read: false,
      })
    }

    try {
      await supabase.from('notifications').insert(notifsToInsert)
    } catch {}

    revalidateAllOfferPaths()
    return {
      success: true,
      offerId: savedOfferId,
      offerRef,
      isBackupWaitlist: isUnitCurrentlyInClosing,
      accountCreated: accountCreatedNow,
    }
  } catch {
    return { success: false, error: oDict.errSubmitFailed }
  }
}

export async function manageBuyerOwnOfferAction(payload: {
  offerId: string
  action:
    | 'update_pending_price'
    | 'cancel_offer'
    | 'confirm_reopened_interest'
    | 'dismiss_from_list'
  newOfferedCash?: number
}) {
  const { dict } = await getServerI18n()
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>

  try {
    if (!UUID_REGEX.test(String(payload.offerId || '').trim())) {
      return { success: false, error: oDict.errUnitNotFound }
    }

    const session = await getVerifiedClientSession()
    if (!session) return { success: false, error: oDict.errLoginRequired }
    const { supabase, user } = session

    const { data: rawOffer } = await supabase
      .from('property_offers')
      .select('*')
      .eq('id', payload.offerId)
      .maybeSingle()

    if (!rawOffer) return { success: false, error: oDict.errUnitNotFound }
    const offer = normalizeOfferRecord(rawOffer)

    if (String(offer.buyer_user_id || '') !== String(user.id)) {
      return { success: false, error: oDict.errLoginRequired }
    }

    const { data: unit } = await supabase
      .from('sell_requests')
      .select('*')
      .eq('id', offer.property_id)
      .maybeSingle()

    const currentDiffs = Array.isArray(offer.diff_reasons)
      ? [...offer.diff_reasons]
      : []

    if (payload.action === 'dismiss_from_list') {
      const nextDiffs = Array.from(
        new Set<string>([...currentDiffs, BUYER_HIDDEN_TAG])
      )
      await supabase
        .from('property_offers')
        .update({
          diff_reasons: nextDiffs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      revalidateAllOfferPaths()
      return { success: true }
    }

    if (payload.action === 'cancel_offer') {
      if (offer.status === 'accepted') {
        return {
          success: false,
          error: oDict.errCannotCancelAcceptedDeal,
        }
      }

      if (offer.status === 'pending_admin' || offer.status === 'unit_locked') {
        await supabase.from('property_offers').delete().eq('id', offer.id)
        try {
          await supabase
            .from('notifications')
            .delete()
            .ilike('link', `%offerId=${offer.id}%`)
        } catch {}

        revalidateAllOfferPaths()
        return { success: true }
      }

      const nextDiffs = Array.from(
        new Set<string>([
          ...currentDiffs.filter(
            (d) =>
              d !== PENDING_ADMIN_TAG &&
              d !== REOPENED_PROMPT_TAG &&
              d !== BUYER_PAUSED_FOR_DEAL_TAG
          ),
          BUYER_HIDDEN_TAG,
        ])
      )
      await supabase
        .from('property_offers')
        .update({
          status: 'rejected',
          diff_reasons: nextDiffs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      await syncUnitOfferStatusAfterOfferChange(supabase, offer.property_id)

      revalidateAllOfferPaths()
      return { success: true }
    }

    if (!unit) return { success: false, error: oDict.errUnitNotFound }

    const cleanUnitSt = String(unit.status || '').trim().toLowerCase()
    if (UNAVAILABLE_UNIT_STATUSES.has(cleanUnitSt)) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    const guardrails = getUnitPricingGuardrails(unit)
    const requiredPaid = Math.max(
      1,
      Number(
        guardrails.requiredCash || unit.paid_amount || offer.required_cash
      ) || 1
    )

    if (payload.action === 'update_pending_price') {
      if (offer.status !== 'pending_admin' && offer.status !== 'unit_locked') {
        return {
          success: false,
          error: oDict.errCannotEditSentOffer,
        }
      }
      const cleanNewCash = Math.round(Number(payload.newOfferedCash) || 0)
      if (!Number.isFinite(cleanNewCash) || cleanNewCash <= 0) {
        return {
          success: false,
          error: oDict.errOfferSanityIncomplete || oDict.errSubmitFailed,
        }
      }
      if (!guardrails.allowNegotiation && cleanNewCash < requiredPaid) {
        return { success: false, error: oDict.errFixedPriceOnly }
      }
      if (
        cleanNewCash > requiredPaid ||
        cleanNewCash < Math.round(requiredPaid * 0.5)
      ) {
        return {
          success: false,
          error: oDict.errOfferExceedsPaid,
        }
      }

      const finalNewCash = guardrails.allowNegotiation
        ? cleanNewCash
        : requiredPaid

      await supabase
        .from('property_offers')
        .update({
          offered_cash: finalNewCash,
          required_cash: requiredPaid,
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      revalidateAllOfferPaths()
      return { success: true }
    }

    if (payload.action === 'confirm_reopened_interest') {
      if (offer.status !== 'unit_locked') {
        return {
          success: false,
          error: oDict.errStaleOfferState || oDict.errSubmitFailed,
        }
      }

      const buyerActiveDeal = await getBuyerActiveClosingDeal(supabase, {
        buyerUserId: user.id,
        leadId: offer.lead_id || null,
        excludeOfferId: offer.id,
      })
      if (buyerActiveDeal) {
        return {
          success: false,
          error: oDict.errBuyerDoubleAcceptance,
        }
      }

      const activeOfferCount = await countBuyerRealActiveOffers(supabase, {
        buyerUserId: user.id,
        leadId: offer.lead_id || null,
        excludePropertyId: String(unit.id),
      })
      if (activeOfferCount >= MAX_ACTIVE_BUYER_OFFERS) {
        return {
          success: false,
          error: oDict.errMaxActiveOffersReached,
        }
      }

      const activeDealOnUnit = await getUnitActiveClosingDeal(
        supabase,
        String(unit.id)
      )

      if (
        cleanUnitSt === 'transferring' ||
        cleanUnitSt === 'sold' ||
        Boolean(activeDealOnUnit)
      ) {
        const cleanedDiffs = currentDiffs.filter(
          (d) => d !== REOPENED_PROMPT_TAG && d !== BUYER_PAUSED_FOR_DEAL_TAG
        )
        await supabase
          .from('property_offers')
          .update({ status: 'unit_locked', diff_reasons: cleanedDiffs })
          .eq('id', offer.id)

        revalidateAllOfferPaths()
        return {
          success: false,
          error: oDict.errUnitLockedAgainKeepWaitlist,
        }
      }

      const nextCash = !guardrails.allowNegotiation
        ? requiredPaid
        : payload.newOfferedCash
          ? Math.min(
              requiredPaid,
              Math.max(
                Math.round(requiredPaid * 0.5),
                Math.round(Number(payload.newOfferedCash))
              )
            )
          : Math.min(
              requiredPaid,
              Math.max(
                Math.round(requiredPaid * 0.5),
                Number(offer.offered_cash)
              )
            )

      const updatedDiffs = Array.from(
        new Set<string>([
          ...currentDiffs.filter(
            (d) =>
              d !== REOPENED_PROMPT_TAG && d !== BUYER_PAUSED_FOR_DEAL_TAG
          ),
          PRIORITY_RETURNED_TAG,
        ])
      )

      const { error } = await supabase
        .from('property_offers')
        .update({
          offered_cash: nextCash,
          required_cash: requiredPaid,
          status: 'pending_admin',
          diff_reasons: updatedDiffs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      if (error) {
        await supabase
          .from('property_offers')
          .update({
            offered_cash: nextCash,
            required_cash: requiredPaid,
            status: 'recommended',
            diff_reasons: [...updatedDiffs, PENDING_ADMIN_TAG],
            updated_at: new Date().toISOString(),
          })
          .eq('id', offer.id)
      }

      const offerRef = makeOfferRefCode(offer.id)
      try {
        await supabase.from('notifications').insert({
          user_id: null,
          role: 'admin',
          title: `⭐ ${oDict.priorityBuyerReturnedAdminTitle} (${offerRef}): ${sanitizeGeorgiaProjectTitle(unit.project_name)}`,
          message: `${user.name || offer.buyer_name || ''} — $${nextCash.toLocaleString('en-US')}`,
          type: 'lead',
          link: `/admin/offers?offerId=${offer.id}`,
          is_read: false,
        })
      } catch {}

      revalidateAllOfferPaths()
      return { success: true }
    }

    return { success: false, error: oDict.errSubmitFailed }
  } catch {
    return { success: false, error: oDict.errSubmitFailed }
  }
}

export async function respondToOfferBySellerAction(payload: {
  offerId: string
  decision: 'accept' | 'counter' | 'reject'
  counterCash?: number
}) {
  const { dict } = await getServerI18n()
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>

  try {
    if (!UUID_REGEX.test(String(payload.offerId || '').trim())) {
      return { success: false, error: oDict.errUnitNotFound }
    }

    const session = await getVerifiedClientSession()
    if (!session) return { success: false, error: oDict.errLoginRequired }
    const { supabase, user } = session

    const { data: offer } = await supabase
      .from('property_offers')
      .select('*')
      .eq('id', payload.offerId)
      .maybeSingle()

    if (!offer) return { success: false, error: oDict.errUnitNotFound }

    const normalizedCurrent = normalizeOfferRecord(offer)

    if (normalizedCurrent.status === 'accepted') {
      return {
        success: false,
        error: oDict.errCannotCancelAcceptedDeal || oDict.errStaleOfferState,
      }
    }

    if (
      payload.decision === 'reject'
        ? !['pending_seller', 'counter_offered'].includes(
            normalizedCurrent.status
          )
        : normalizedCurrent.status !== 'pending_seller'
    ) {
      revalidateAllOfferPaths()
      return {
        success: false,
        error: oDict.errStaleOfferState,
      }
    }

    const { data: unit } = await supabase
      .from('sell_requests')
      .select('*')
      .eq('id', offer.property_id)
      .maybeSingle()

    if (!unit || !isUnitOwnedByUser(unit, user)) {
      return { success: false, error: oDict.errLoginRequired }
    }

    const unitSt = String(unit.status || '').trim().toLowerCase()
    if (unitSt === 'transferring' || UNAVAILABLE_UNIT_STATUSES.has(unitSt)) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    const projectTitle = sanitizeGeorgiaProjectTitle(unit.project_name)

    if (payload.decision === 'accept') {
      const alreadyAcceptedOnUnit = await getUnitActiveClosingDeal(
        supabase,
        String(unit.id),
        String(offer.id)
      )

      if (alreadyAcceptedOnUnit) {
        return {
          success: false,
          error:
            oDict.errSellerAlreadyAcceptedAnother ||
            oDict.errUnitAlreadyLocked,
        }
      }

      const buyerExistingDeal = await getBuyerActiveClosingDeal(supabase, {
        buyerUserId: offer.buyer_user_id || null,
        leadId: offer.lead_id || null,
        excludeOfferId: String(offer.id),
      })

      if (buyerExistingDeal) {
        return {
          success: false,
          error: oDict.errBuyerDoubleAcceptance || oDict.errUnitAlreadyLocked,
        }
      }

      const { error: acceptErr } = await supabase
        .from('property_offers')
        .update({ status: 'accepted', updated_at: new Date().toISOString() })
        .eq('id', offer.id)

      if (acceptErr) {
        return {
          success: false,
          error:
            oDict.errSellerAlreadyAcceptedAnother ||
            oDict.errUnitAlreadyLocked,
        }
      }

      await lockOtherPendingOffersOnUnit(
        supabase,
        String(unit.id),
        String(offer.id)
      )

      await supabase
        .from('sell_requests')
        .update({ status: 'transferring' })
        .eq('id', unit.id)

      await freezeBuyerOtherPendingOffers(supabase, offer)

      if (offer.lead_id) {
        await supabase
          .from('buy_requests')
          .update({ status: 'matched' })
          .eq('id', offer.lead_id)
          .neq('status', 'closed')
      }

      const buyerContact = await resolveBuyerEmail(supabase, offer)
      const buyerI18n = getOffersI18nForLocale(buyerContact.locale)

      const offerRef = makeOfferRefCode(offer.id)
      const notifs: any[] = [
        {
          user_id: null,
          role: 'admin',
          title: `🔥 ${oDict.adminDealAcceptedNotifTitle} (${offerRef}): ${projectTitle}`,
          message: `${unit.name} 🤝 ${offer.buyer_name || ''} ($${Number(offer.offered_cash).toLocaleString('en-US')})`,
          type: 'property',
          link: `/admin/deals?offerId=${offer.id}`,
          is_read: false,
        },
      ]

      if (offer.buyer_user_id) {
        notifs.push({
          user_id: offer.buyer_user_id,
          role: 'client',
          title: `🎉 ${buyerI18n.oDict.buyerOfferAcceptedNotifTitle} (${projectTitle})`,
          message: buyerI18n.oDict.buyerOfferAcceptedNotifMsg,
          type: 'status_update',
          link: '/account/offers?role=buyer',
          is_read: false,
        })
      }

      if (buyerContact.email) {
        sendOfferTransactionalEmail({
          to: buyerContact.email,
          dir: buyerI18n.dir,
          subject: `🎉 ${buyerI18n.oDict.buyerOfferAcceptedNotifTitle} (${projectTitle})`,
          heading: buyerI18n.oDict.buyerOfferAcceptedNotifTitle,
          bodyLines: [
            `${buyerI18n.oDict.buyerOfferAcceptedNotifMsg} (${projectTitle}) — $${Number(offer.offered_cash).toLocaleString('en-US')}.`,
          ],
          ctaText: buyerI18n.oDict.buyerTitle,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=buyer`,
        }).catch(() => {})
      }

      try {
        await supabase.from('notifications').insert(notifs)
      } catch {}
    } else if (payload.decision === 'counter') {
      const alreadyAcceptedOnUnit = await getUnitActiveClosingDeal(
        supabase,
        String(unit.id),
        String(offer.id)
      )
      if (alreadyAcceptedOnUnit) {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      const cleanCounter = Math.round(Number(payload.counterCash) || 0)
      const maxPrice = Number(unit.paid_amount) || offer.required_cash

      if (cleanCounter <= offer.offered_cash || cleanCounter > maxPrice) {
        return { success: false, error: oDict.errInvalidCounterAmount }
      }

      await supabase
        .from('property_offers')
        .update({
          status: 'counter_offered',
          counter_cash: cleanCounter,
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      const buyerContact = await resolveBuyerEmail(supabase, offer)
      const buyerI18n = getOffersI18nForLocale(buyerContact.locale)
      const offerRef = makeOfferRefCode(offer.id)

      const counterNotifs: any[] = [
        {
          user_id: null,
          role: 'admin',
          title: `🔄 ${oDict.statusCounterSentBadge || 'Counter Offer'} (${offerRef}): ${projectTitle}`,
          message: `${unit.name} → ${offer.buyer_name || ''} ($${cleanCounter.toLocaleString('en-US')})`,
          type: 'lead',
          link: `/admin/offers?offerId=${offer.id}`,
          is_read: false,
        },
      ]

      if (offer.buyer_user_id) {
        counterNotifs.push({
          user_id: offer.buyer_user_id,
          role: 'client',
          title: `🔄 ${buyerI18n.oDict.buyerCounterNotifTitle} (${projectTitle})`,
          message: `$${cleanCounter.toLocaleString('en-US')}`,
          type: 'new_offer',
          link: '/account/offers?role=buyer',
          is_read: false,
        })
      }

      try {
        await supabase.from('notifications').insert(counterNotifs)
      } catch {}

      if (buyerContact.email) {
        sendOfferTransactionalEmail({
          to: buyerContact.email,
          dir: buyerI18n.dir,
          subject: `🔄 ${buyerI18n.oDict.buyerCounterNotifTitle} (${projectTitle})`,
          heading: `${buyerI18n.oDict.buyerCounterNotifTitle} (${projectTitle})`,
          bodyLines: [
            `${buyerI18n.oDict.sellerCounterReceivedText}: $${cleanCounter.toLocaleString('en-US')}.`,
          ],
          ctaText: buyerI18n.oDict.acceptCounterBtn,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=buyer`,
        }).catch(() => {})
      }
    } else if (payload.decision === 'reject') {
      await supabase
        .from('property_offers')
        .update({ status: 'rejected', updated_at: new Date().toISOString() })
        .eq('id', offer.id)

      await syncUnitOfferStatusAfterOfferChange(supabase, unit.id)
    }

    revalidateAllOfferPaths()
    return { success: true }
  } catch {
    return { success: false, error: oDict.errSubmitFailed }
  }
}

export async function respondToCounterOfferByBuyerAction(payload: {
  offerId: string
  decision: 'accept' | 'reject'
}) {
  const { dict } = await getServerI18n()
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>

  try {
    if (!UUID_REGEX.test(String(payload.offerId || '').trim())) {
      return { success: false, error: oDict.errUnitNotFound }
    }

    const session = await getVerifiedClientSession()
    if (!session) return { success: false, error: oDict.errLoginRequired }
    const { supabase, user } = session

    const { data: offer } = await supabase
      .from('property_offers')
      .select('*')
      .eq('id', payload.offerId)
      .maybeSingle()

    if (!offer) return { success: false, error: oDict.errUnitNotFound }

    const normalizedOffer = normalizeOfferRecord(offer)

    if (normalizedOffer.status !== 'counter_offered') {
      revalidateAllOfferPaths()
      return {
        success: false,
        error: oDict.errStaleOfferState,
      }
    }

    const role = String(user.role || 'user').trim().toLowerCase()
    const isStaff = ['owner', 'admin', 'moderator', 'sales'].includes(role)
    if (!isStaff && String(offer.buyer_user_id) !== String(user.id)) {
      return { success: false, error: oDict.errLoginRequired }
    }

    const { data: unit } = await supabase
      .from('sell_requests')
      .select('*')
      .eq('id', offer.property_id)
      .maybeSingle()

    const unitSt = String(unit?.status || '').trim().toLowerCase()
    if (
      !unit ||
      unitSt === 'transferring' ||
      UNAVAILABLE_UNIT_STATUSES.has(unitSt)
    ) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    const projectTitle = sanitizeGeorgiaProjectTitle(unit.project_name)

    if (payload.decision === 'accept') {
      const agreedAmount = Math.round(Number(offer.counter_cash) || 0)
      const maxPaidAllowed = Math.max(
        1,
        Number(unit.paid_amount || offer.required_cash || agreedAmount)
      )
      if (
        !Number.isFinite(agreedAmount) ||
        agreedAmount <= 0 ||
        agreedAmount > maxPaidAllowed
      ) {
        return {
          success: false,
          error: oDict.errInvalidCounterAmount || oDict.errSubmitFailed,
        }
      }

      const buyerExistingDeal = await getBuyerActiveClosingDeal(supabase, {
        buyerUserId: offer.buyer_user_id || null,
        leadId: offer.lead_id || null,
        excludeOfferId: String(offer.id),
      })

      if (buyerExistingDeal) {
        return {
          success: false,
          error: oDict.errBuyerDoubleAcceptance,
        }
      }

      const alreadyAcceptedOnUnit = await getUnitActiveClosingDeal(
        supabase,
        String(unit.id),
        String(offer.id)
      )

      if (alreadyAcceptedOnUnit) {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      const { error: acceptErr } = await supabase
        .from('property_offers')
        .update({
          offered_cash: agreedAmount,
          status: 'accepted',
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      if (acceptErr) {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      await lockOtherPendingOffersOnUnit(
        supabase,
        String(unit.id),
        String(offer.id)
      )

      await supabase
        .from('sell_requests')
        .update({ status: 'transferring' })
        .eq('id', unit.id)

      await freezeBuyerOtherPendingOffers(supabase, offer)

      if (offer.lead_id) {
        await supabase
          .from('buy_requests')
          .update({ status: 'matched' })
          .eq('id', offer.lead_id)
          .neq('status', 'closed')
      }

      const sellerContact = await resolveSellerEmail(supabase, unit)
      const sellerI18n = getOffersI18nForLocale(sellerContact.locale)

      const offerRef = makeOfferRefCode(offer.id)
      const notifs: any[] = [
        {
          user_id: null,
          role: 'admin',
          title: `🔥 ${oDict.adminDealAcceptedNotifTitle} (${offerRef}): ${projectTitle}`,
          message: `${unit.name} 🤝 ${offer.buyer_name || ''} ($${agreedAmount.toLocaleString('en-US')})`,
          type: 'property',
          link: `/admin/deals?offerId=${offer.id}`,
          is_read: false,
        },
      ]

      if (unit.user_id) {
        notifs.push({
          user_id: unit.user_id,
          role: 'client',
          title: `🎉 ${sellerI18n.oDict.sellerCounterAcceptedNotifTitle} (${projectTitle})`,
          message: `$${agreedAmount.toLocaleString('en-US')}`,
          type: 'status_update',
          link: `/account/offers?role=seller&unitId=${unit.id}`,
          is_read: false,
        })
      }

      if (sellerContact.email) {
        sendOfferTransactionalEmail({
          to: sellerContact.email,
          dir: sellerI18n.dir,
          subject: `🎉 ${sellerI18n.oDict.sellerCounterAcceptedNotifTitle} (${projectTitle})`,
          heading: sellerI18n.oDict.sellerCounterAcceptedNotifTitle,
          bodyLines: [
            `${projectTitle} — $${agreedAmount.toLocaleString('en-US')}.`,
            sellerI18n.oDict.dealLockedBannerForSeller || '',
          ],
          ctaText: sellerI18n.oDict.sellerTitle,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=seller&unitId=${unit.id}`,
        }).catch(() => {})
      }

      try {
        await supabase.from('notifications').insert(notifs)
      } catch {}
    } else {
      await supabase
        .from('property_offers')
        .update({ status: 'rejected', updated_at: new Date().toISOString() })
        .eq('id', offer.id)

      await syncUnitOfferStatusAfterOfferChange(supabase, unit.id)
    }

    revalidateAllOfferPaths()
    return { success: true }
  } catch {
    return { success: false, error: oDict.errSubmitFailed }
  }
}