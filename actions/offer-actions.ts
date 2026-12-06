'use server'

import { headers } from 'next/headers'
import { randomBytes } from 'node:crypto'
import {
  getI18nForLocale,
  getServerI18n,
} from '@/lib/i18n/server-dictionary'
import { verifyTurnstileOnServer } from '@/lib/auth/admin-auth'
import { validateInternationalE164Phone } from '@/lib/utils/phone-validation'
import {
  DEFAULT_FALLBACK_LOCALE,
  resolveUserPreferredLocale,
  saveUserPreferredLocale,
} from '@/lib/i18n/user-locale'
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
  verifyStaffSession,
  type OfferRecord,
  type OfferStatusType,
} from '@/lib/offers/helpers'
import {
  ADMIN_SYNCED_PRICE_TAG,
  AUTO_PUBLISH_MATCH_THRESHOLD,
  BUYER_HIDDEN_TAG,
  BUYER_PAUSED_FOR_DEAL_TAG,
  DEFAULT_SITE_URL,
  freezeBuyerOtherPendingOffers,
  MAX_ACTIVE_BUYER_OFFERS,
  PRIORITY_RETURNED_TAG,
  purgeBuyerOtherOffersOnSale,
  REOPENED_PROMPT_TAG,
  resolveBuyerEmail,
  resolveSellerEmail,
  SELLER_DELAYED_UNAVAILABLE_TAG,
  sendOfferTransactionalEmail,
  unfreezeBuyerPausedOffers,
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

function isAdvanceableToMatched(status?: string | null): boolean {
  const st = String(status || '').trim().toLowerCase()
  return !st || st === 'new' || st === 'contacted'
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

  const lockedByAcceptedOfferUnitIds = new Set(
    allOffers
      .filter((o) => o.status === 'accepted')
      .map((o) => String(o.property_id))
  )

  const myUnitIds = new Set(mySells.map((u) => String(u.id)))
  const myLeadIds = new Set(myBuys.map((b) => String(b.id)))

  const allKnownUnitsMap = new Map<string, MatchableUnit>()
  mySells.forEach((u) => allKnownUnitsMap.set(String(u.id), u))
  ;(activeMarketData || []).forEach((u: any) => {
    const clean = sanitizeUnitForPublicOrBuyer(u)
    if (clean) allKnownUnitsMap.set(String(clean.id), clean)
  })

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
        if (
          uStatus === 'sold' ||
          uStatus === 'deleted_by_seller' ||
          uStatus === 'paused_by_seller'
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

  if (activeBuyerReq) {
    const alreadyOfferedUnitIds = new Set(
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
    const adminRecMap = new Map(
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

    if (
      (sessionId &&
        unit.user_id &&
        String(unit.user_id) === String(sessionId)) ||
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

    const { data: alreadyAcceptedDeal } = await supabase
      .from('property_offers')
      .select('id, buyer_user_id')
      .eq('property_id', unit.id)
      .eq('status', 'accepted')
      .limit(1)
      .maybeSingle()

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

    const isUnitCurrentlyInClosing =
      cleanUnitStatus === 'transferring' || Boolean(alreadyAcceptedDeal)

    let existingOfferRow: any = null
    if (sessionId) {
      const { data: existingOffer } = await supabase
        .from('property_offers')
        .select('id, status, diff_reasons')
        .eq('property_id', unit.id)
        .eq('buyer_user_id', sessionId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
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

    if (sessionId && !existingOfferRow && !isUnitCurrentlyInClosing) {
      const { data: myRawActiveOffers } = await supabase
        .from('property_offers')
        .select('id, status, initiated_by, diff_reasons')
        .eq('buyer_user_id', sessionId)
        .in('status', [
          'pending_admin',
          'pending_seller',
          'counter_offered',
          'recommended',
        ])

      const activeOfferCount = (myRawActiveOffers || [])
        .map(normalizeOfferRecord)
        .filter((o) =>
          ['pending_admin', 'pending_seller', 'counter_offered'].includes(
            o.status
          )
        ).length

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

      const autoPass =
        cleanGuestPassword.length >= 8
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

    let activeLead: any = null
    if (sessionId) {
      const { data: existingLeads } = await supabase
        .from('buy_requests')
        .select('*')
        .eq('user_id', sessionId)
        .order('created_at', { ascending: false })
        .limit(10)

      activeLead =
        (existingLeads || []).find((l: any) => {
          const st = String(l.status || 'new').trim().toLowerCase()
          return !CLOSED_BUY_STATUSES.has(st) && !isLegacyPureUnitInquiry(l)
        }) || null
    }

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

    const initialOfferStatus: OfferStatusType = isUnitCurrentlyInClosing
      ? 'unit_locked'
      : isStaffCaller
        ? 'pending_seller'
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
      status: isUnitCurrentlyInClosing
        ? 'unit_locked'
        : isStaffCaller
          ? 'pending_seller'
          : 'recommended',
      diff_reasons:
        isUnitCurrentlyInClosing || isStaffCaller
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
      const setPassUrl = `${DEFAULT_SITE_URL}/set-password?token_hash=${encodeURIComponent(setupPasswordToken)}&next=${encodeURIComponent('/account/offers?role=buyer')}`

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
        ctaText: oDict.guestOfferEmailCta,
        ctaUrl: setPassUrl,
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

    if (initialOfferStatus === 'pending_seller' && unit.user_id) {
      if (cleanUnitStatus === 'active') {
        await supabase
          .from('sell_requests')
          .update({ status: 'offer_received' })
          .eq('id', unit.id)
      }
      if (activeLead?.id && isAdvanceableToMatched(activeLead.status)) {
        await supabase
          .from('buy_requests')
          .update({ status: 'matched' })
          .eq('id', activeLead.id)
      }

      const sellerLocale = await resolveUserPreferredLocale(supabase, {
        userId: unit.user_id,
        email: unit.email,
        fallbackLocale: DEFAULT_FALLBACK_LOCALE,
      })
      const sellerI18n = getOffersI18nForLocale(sellerLocale)

      notifsToInsert.push({
        user_id: unit.user_id,
        role: 'client',
        title: `💰 ${sellerI18n.oDict.sellerNewOfferNotifTitle} (${projectTitle})`,
        message: amountFormatted,
        type: 'new_offer',
        link: `/account/offers?role=seller&unitId=${unit.id}&offerId=${savedOfferId}`,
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
      const nextDiffs = Array.from(new Set([...currentDiffs, BUYER_HIDDEN_TAG]))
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

      // إذا لم يصل العرض للمالك بعد (pending_admin / unit_locked)، نحذفه نظيفاً حتى لا يمنع المشتري من إعادة التقديم مستقبلاً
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
        new Set([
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

      if (offer.property_id) {
        const { data: remainingOffers } = await supabase
          .from('property_offers')
          .select('id, status')
          .eq('property_id', offer.property_id)
          .in('status', ['pending_seller', 'counter_offered', 'accepted'])

        if (!remainingOffers || remainingOffers.length === 0) {
          await supabase
            .from('sell_requests')
            .update({ status: 'active' })
            .eq('id', offer.property_id)
            .eq('status', 'offer_received')
        }
      }

      revalidateAllOfferPaths()
      return { success: true }
    }

    if (!unit) return { success: false, error: oDict.errUnitNotFound }

    const cleanUnitSt = String(unit.status || '').trim().toLowerCase()
    if (
      [
        'sold',
        'deleted_by_seller',
        'paused_by_seller',
        'paused_by_admin',
      ].includes(cleanUnitSt)
    ) {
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

      const { data: activeAccepted } = await supabase
        .from('property_offers')
        .select('id')
        .eq('property_id', unit.id)
        .eq('status', 'accepted')
        .limit(1)

      if (
        cleanUnitSt === 'transferring' ||
        cleanUnitSt === 'sold' ||
        (activeAccepted && activeAccepted.length > 0)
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
        new Set([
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
    if (UNAVAILABLE_UNIT_STATUSES.has(unitSt)) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    const projectTitle = sanitizeGeorgiaProjectTitle(unit.project_name)

    if (payload.decision === 'accept') {
      const { data: alreadyAccepted } = await supabase
        .from('property_offers')
        .select('id')
        .eq('property_id', unit.id)
        .eq('status', 'accepted')
        .neq('id', offer.id)
        .limit(1)

      if (alreadyAccepted && alreadyAccepted.length > 0) {
        return {
          success: false,
          error:
            oDict.errSellerAlreadyAcceptedAnother ||
            oDict.errUnitAlreadyLocked,
        }
      }

      if (offer.buyer_user_id) {
        const { data: buyerExistingDeal } = await supabase
          .from('property_offers')
          .select('id')
          .eq('buyer_user_id', offer.buyer_user_id)
          .eq('status', 'accepted')
          .neq('id', offer.id)
          .limit(1)

        if (buyerExistingDeal && buyerExistingDeal.length > 0) {
          return {
            success: false,
            error:
              oDict.errBuyerDoubleAcceptance || oDict.errUnitAlreadyLocked,
          }
        }
      }

      await supabase
        .from('property_offers')
        .update({ status: 'accepted', updated_at: new Date().toISOString() })
        .eq('id', offer.id)

      await supabase
        .from('property_offers')
        .update({ status: 'unit_locked' })
        .eq('property_id', unit.id)
        .neq('id', offer.id)
        .in('status', ['pending_admin', 'pending_seller', 'counter_offered'])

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

      if (offer.buyer_user_id) {
        try {
          await supabase.from('notifications').insert({
            user_id: offer.buyer_user_id,
            role: 'client',
            title: `🔄 ${buyerI18n.oDict.buyerCounterNotifTitle} (${projectTitle})`,
            message: `$${cleanCounter.toLocaleString('en-US')}`,
            type: 'new_offer',
            link: '/account/offers?role=buyer',
            is_read: false,
          })
        } catch {}
      }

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

      const { data: remainingOffers } = await supabase
        .from('property_offers')
        .select('id, status')
        .eq('property_id', unit.id)
        .in('status', ['pending_seller', 'counter_offered', 'accepted'])

      if (!remainingOffers || remainingOffers.length === 0) {
        if (unit.status === 'offer_received') {
          await supabase
            .from('sell_requests')
            .update({ status: 'active' })
            .eq('id', unit.id)
        }
      }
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
      if (!Number.isFinite(agreedAmount) || agreedAmount <= 0) {
        return {
          success: false,
          error: oDict.errInvalidCounterAmount || oDict.errSubmitFailed,
        }
      }

      if (!isStaff && offer.buyer_user_id) {
        const { data: buyerExistingAccepted } = await supabase
          .from('property_offers')
          .select('id')
          .eq('buyer_user_id', offer.buyer_user_id)
          .eq('status', 'accepted')
          .neq('id', offer.id)
          .limit(1)

        if (buyerExistingAccepted && buyerExistingAccepted.length > 0) {
          return {
            success: false,
            error: oDict.errBuyerDoubleAcceptance,
          }
        }
      }

      const { data: alreadyAccepted } = await supabase
        .from('property_offers')
        .select('id')
        .eq('property_id', unit.id)
        .eq('status', 'accepted')
        .neq('id', offer.id)
        .limit(1)

      if (alreadyAccepted && alreadyAccepted.length > 0) {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      await supabase
        .from('property_offers')
        .update({
          offered_cash: agreedAmount,
          status: 'accepted',
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      await supabase
        .from('property_offers')
        .update({ status: 'unit_locked' })
        .eq('property_id', unit.id)
        .neq('id', offer.id)
        .in('status', ['pending_admin', 'pending_seller', 'counter_offered'])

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

      const { data: remainingOffers } = await supabase
        .from('property_offers')
        .select('id, status')
        .eq('property_id', unit.id)
        .in('status', ['pending_seller', 'counter_offered', 'accepted'])

      if (!remainingOffers || remainingOffers.length === 0) {
        if (unit.status === 'offer_received') {
          await supabase
            .from('sell_requests')
            .update({ status: 'active' })
            .eq('id', unit.id)
        }
      }
    }

    revalidateAllOfferPaths()
    return { success: true }
  } catch {
    return { success: false, error: oDict.errSubmitFailed }
  }
}

export async function adminGetDealsRoomDataAction() {
  try {
    const auth = await verifyStaffSession()
    if (!auth) {
      return {
        authorized: false,
        offers: [] as any[],
        units: [] as any[],
        leads: [] as any[],
      }
    }
    const { supabase } = auth

    const [{ data: offersData }, { data: unitsData }, { data: leadsData }] =
      await Promise.all([
        supabase
          .from('property_offers')
          .select('*')
          .order('updated_at', { ascending: false }),
        supabase
          .from('sell_requests')
          .select('*')
          .neq('status', 'deleted_by_seller'),
        supabase
          .from('buy_requests')
          .select('*')
          .neq('status', 'closed')
          .neq('status', 'archived')
          .order('created_at', { ascending: false }),
      ])

    const cleanedUnits = ((unitsData || []) as any[]).map((u) => ({
      ...u,
      project_name: sanitizeGeorgiaProjectTitle(u.project_name),
    }))
    const uMap = new Map(cleanedUnits.map((u) => [String(u.id), u]))

    const selfOfferIdsToDelete: string[] = []
    const validNormalizedOffers = ((offersData || []) as any[])
      .map(normalizeOfferRecord)
      .filter((o) => {
        if (o.status === 'recommended') return false
        const unit = uMap.get(String(o.property_id))
        if (!unit) return false
        if (isSelfDealOffer(o, unit)) {
          selfOfferIdsToDelete.push(String(o.id))
          return false
        }
        return true
      })

    if (selfOfferIdsToDelete.length > 0) {
      try {
        await supabase
          .from('property_offers')
          .delete()
          .in('id', selfOfferIdsToDelete)
      } catch {}
    }

    return {
      authorized: true,
      offers: validNormalizedOffers,
      units: cleanedUnits,
      leads: (leadsData || []) as any[],
    }
  } catch (e) {
    console.error('adminGetDealsRoomDataAction error:', e)
    return {
      authorized: false,
      offers: [] as any[],
      units: [] as any[],
      leads: [] as any[],
    }
  }
}

export async function adminManageOfferLifecycleAction(payload: {
  offerId: string
  action:
    | 'approve_to_seller'
    | 'admin_accept_deal'
    | 'reopen_unit_offers'
    | 'mark_unit_sold'
    | 'reject_offer'
    | 'seller_unresponsive_cancel'
  negotiatedCash?: number
}) {
  const { dict } = await getServerI18n()
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>

  try {
    if (!UUID_REGEX.test(String(payload.offerId || '').trim())) {
      return { success: false, error: oDict.errUnitNotFound }
    }

    const auth = await verifyStaffSession()
    if (!auth) return { success: false, error: oDict.errLoginRequired }
    const { supabase } = auth

    const { data: offer } = await supabase
      .from('property_offers')
      .select('*')
      .eq('id', payload.offerId)
      .maybeSingle()

    if (!offer) return { success: false, error: oDict.errUnitNotFound }

    const { data: unit } = await supabase
      .from('sell_requests')
      .select('*')
      .eq('id', offer.property_id)
      .maybeSingle()

    if (!unit) return { success: false, error: oDict.errUnitNotFound }

    const unitSt = String(unit.status || '').trim().toLowerCase()
    const projectTitle = sanitizeGeorgiaProjectTitle(unit.project_name)

    const cleanDiffs = Array.isArray(offer.diff_reasons)
      ? offer.diff_reasons.filter(
          (d: string) =>
            d !== PENDING_ADMIN_TAG &&
            d !== REOPENED_PROMPT_TAG &&
            d !== BUYER_HIDDEN_TAG &&
            d !== SELLER_DELAYED_UNAVAILABLE_TAG &&
            d !== BUYER_PAUSED_FOR_DEAL_TAG
        )
      : []

    if (payload.action === 'approve_to_seller') {
      if (UNAVAILABLE_UNIT_STATUSES.has(unitSt) || unitSt === 'transferring') {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      const nextCash =
        payload.negotiatedCash &&
        Number.isFinite(Number(payload.negotiatedCash)) &&
        Number(payload.negotiatedCash) > 0
          ? Math.round(Number(payload.negotiatedCash))
          : Number(offer.offered_cash)

      const wasPriceAdjustedByAdmin = nextCash !== Number(offer.offered_cash)
      const diffsWithSyncTag = wasPriceAdjustedByAdmin
        ? Array.from(new Set([...cleanDiffs, ADMIN_SYNCED_PRICE_TAG]))
        : cleanDiffs

      await supabase
        .from('property_offers')
        .update({
          offered_cash: nextCash,
          counter_cash: null,
          status: 'pending_seller',
          diff_reasons: diffsWithSyncTag,
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      if (unit.status === 'active') {
        await supabase
          .from('sell_requests')
          .update({ status: 'offer_received' })
          .eq('id', unit.id)
      }

      if (offer.lead_id) {
        await supabase
          .from('buy_requests')
          .update({ status: 'matched' })
          .eq('id', offer.lead_id)
          .in('status', ['new', 'contacted'])
      }

      const [sellerContact, buyerContact] = await Promise.all([
        resolveSellerEmail(supabase, unit),
        resolveBuyerEmail(supabase, offer),
      ])
      const sellerI18n = getOffersI18nForLocale(sellerContact.locale)
      const buyerI18n = getOffersI18nForLocale(buyerContact.locale)

      if (unit.user_id) {
        try {
          await supabase.from('notifications').insert({
            user_id: unit.user_id,
            role: 'client',
            title: `💰 ${sellerI18n.oDict.sellerNewOfferNotifTitle} (${projectTitle})`,
            message: `$${nextCash.toLocaleString('en-US')}`,
            type: 'new_offer',
            link: `/account/offers?role=seller&unitId=${unit.id}&offerId=${offer.id}`,
            is_read: false,
          })
        } catch {}
      }

      if (sellerContact.email) {
        sendOfferTransactionalEmail({
          to: sellerContact.email,
          dir: sellerI18n.dir,
          subject: `💰 ${sellerI18n.oDict.sellerNewOfferNotifTitle} (${projectTitle})`,
          heading: sellerI18n.oDict.sellerNewOfferNotifTitle,
          bodyLines: [
            `${projectTitle} — $${nextCash.toLocaleString('en-US')}.`,
            sellerI18n.oDict.sellerSubtitle || '',
          ],
          ctaText: sellerI18n.oDict.sellerTitle,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=seller&unitId=${unit.id}`,
        }).catch(() => {})
      }

      if (offer.buyer_user_id) {
        try {
          await supabase.from('notifications').insert({
            user_id: offer.buyer_user_id,
            role: 'client',
            title: `⏳ ${buyerI18n.oDict.statusWaitingSellerBadge} (${projectTitle})`,
            message: `$${nextCash.toLocaleString('en-US')}`,
            type: 'status_update',
            link: `/account/offers?role=buyer&offerId=${offer.id}`,
            is_read: false,
          })
        } catch {}
      }
    } else if (payload.action === 'admin_accept_deal') {
      if (UNAVAILABLE_UNIT_STATUSES.has(unitSt)) {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      const { data: otherAccepted } = await supabase
        .from('property_offers')
        .select('id')
        .eq('property_id', unit.id)
        .eq('status', 'accepted')
        .neq('id', offer.id)
        .limit(1)

      if (otherAccepted && otherAccepted.length > 0) {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      const agreedCash =
        payload.negotiatedCash &&
        Number.isFinite(Number(payload.negotiatedCash)) &&
        Number(payload.negotiatedCash) > 0
          ? Math.round(Number(payload.negotiatedCash))
          : Number(offer.counter_cash || offer.offered_cash)

      await supabase
        .from('property_offers')
        .update({
          offered_cash: agreedCash,
          status: 'accepted',
          diff_reasons: cleanDiffs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      await supabase
        .from('property_offers')
        .update({ status: 'unit_locked' })
        .eq('property_id', unit.id)
        .neq('id', offer.id)
        .in('status', ['pending_admin', 'pending_seller', 'counter_offered'])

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

      const [buyerContact, sellerContact] = await Promise.all([
        resolveBuyerEmail(supabase, offer),
        resolveSellerEmail(supabase, unit),
      ])
      const buyerI18n = getOffersI18nForLocale(buyerContact.locale)
      const sellerI18n = getOffersI18nForLocale(sellerContact.locale)

      const notifs: any[] = []
      if (offer.buyer_user_id) {
        notifs.push({
          user_id: offer.buyer_user_id,
          role: 'client',
          title: `🎉 ${buyerI18n.oDict.buyerOfferAcceptedNotifTitle} (${projectTitle})`,
          message: `$${agreedCash.toLocaleString('en-US')} — ${buyerI18n.oDict.buyerOfferAcceptedNotifMsg}`,
          type: 'status_update',
          link: '/account/offers?role=buyer',
          is_read: false,
        })
      }
      if (unit.user_id) {
        notifs.push({
          user_id: unit.user_id,
          role: 'client',
          title: `🎉 ${sellerI18n.oDict.sellerCounterAcceptedNotifTitle} (${projectTitle})`,
          message: `$${agreedCash.toLocaleString('en-US')}`,
          type: 'status_update',
          link: `/account/offers?role=seller&unitId=${unit.id}`,
          is_read: false,
        })
      }
      if (notifs.length > 0) {
        try {
          await supabase.from('notifications').insert(notifs)
        } catch {}
      }

      if (buyerContact.email) {
        sendOfferTransactionalEmail({
          to: buyerContact.email,
          dir: buyerI18n.dir,
          subject: `🎉 ${buyerI18n.oDict.buyerOfferAcceptedNotifTitle} (${projectTitle})`,
          heading: buyerI18n.oDict.buyerOfferAcceptedNotifTitle,
          bodyLines: [
            `${buyerI18n.oDict.buyerOfferAcceptedNotifMsg} (${projectTitle}) — $${agreedCash.toLocaleString('en-US')}.`,
          ],
          ctaText: buyerI18n.oDict.buyerTitle,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=buyer`,
        }).catch(() => {})
      }

      if (sellerContact.email) {
        sendOfferTransactionalEmail({
          to: sellerContact.email,
          dir: sellerI18n.dir,
          subject: `🎉 ${sellerI18n.oDict.sellerCounterAcceptedNotifTitle} (${projectTitle})`,
          heading: sellerI18n.oDict.sellerCounterAcceptedNotifTitle,
          bodyLines: [
            `${projectTitle} — $${agreedAmountText(agreedCash)}.`,
            sellerI18n.oDict.dealLockedBannerForSeller || '',
          ],
          ctaText: sellerI18n.oDict.sellerTitle,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=seller&unitId=${unit.id}`,
        }).catch(() => {})
      }
    } else if (payload.action === 'reopen_unit_offers') {
      if (unitSt === 'sold' || unitSt === 'deleted_by_seller') {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      await supabase
        .from('property_offers')
        .update({ status: 'rejected', updated_at: new Date().toISOString() })
        .eq('id', offer.id)

      await supabase
        .from('sell_requests')
        .update({ status: 'active' })
        .eq('id', unit.id)

      await unfreezeBuyerPausedOffers(supabase, offer)

      const { data: backupOffers } = await supabase
        .from('property_offers')
        .select('*')
        .eq('property_id', unit.id)
        .eq('status', 'unit_locked')

      if (backupOffers && backupOffers.length > 0) {
        for (const bOffer of backupOffers) {
          const bDiffs = Array.isArray(bOffer.diff_reasons)
            ? bOffer.diff_reasons.filter((d: string) => d !== BUYER_HIDDEN_TAG)
            : []
          const nextDiffs = Array.from(
            new Set([...bDiffs, REOPENED_PROMPT_TAG])
          )

          await supabase
            .from('property_offers')
            .update({
              diff_reasons: nextDiffs,
              updated_at: new Date().toISOString(),
            })
            .eq('id', bOffer.id)

          const bContact = await resolveBuyerEmail(supabase, bOffer)
          const bI18n = getOffersI18nForLocale(bContact.locale)

          if (bOffer.buyer_user_id) {
            try {
              await supabase.from('notifications').insert({
                user_id: bOffer.buyer_user_id,
                role: 'client',
                title: `🔥 ${bI18n.oDict.reopenedUnitBuyerNotifTitle} (${projectTitle})`,
                message: bI18n.oDict.reopenedUnitBuyerNotifMsg,
                type: 'status_update',
                link: '/account/offers?role=buyer',
                is_read: false,
              })
            } catch {}
          }

          if (bContact.email) {
            sendOfferTransactionalEmail({
              to: bContact.email,
              dir: bI18n.dir,
              subject: `🔥 ${bI18n.oDict.reopenedUnitBuyerNotifTitle} (${projectTitle})`,
              heading: projectTitle,
              bodyLines: [bI18n.oDict.reopenedUnitBuyerNotifMsg],
              ctaText: bI18n.oDict.confirmReopenedBtn,
              ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=buyer`,
            }).catch(() => {})
          }
        }
      }
    } else if (payload.action === 'mark_unit_sold') {
      if (unitSt === 'sold' || unitSt === 'deleted_by_seller') {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      await supabase
        .from('property_offers')
        .update({ status: 'accepted', updated_at: new Date().toISOString() })
        .eq('id', offer.id)

      await supabase
        .from('sell_requests')
        .update({ status: 'sold' })
        .eq('id', unit.id)

      if (offer.lead_id) {
        await supabase
          .from('buy_requests')
          .update({ status: 'closed' })
          .eq('id', offer.lead_id)
      }

      if (offer.buyer_user_id) {
        await supabase
          .from('buy_requests')
          .update({ status: 'closed' })
          .eq('user_id', offer.buyer_user_id)
          .neq('status', 'closed')
          .neq('status', 'archived')
      }

      await purgeBuyerOtherOffersOnSale(supabase, offer)

      // إشعار وإيميل تهنئة للبائع والمشتري الفائز بإتمام البيع ونقل التعاقد
      const [sellerContact, winningBuyerContact] = await Promise.all([
        resolveSellerEmail(supabase, unit),
        resolveBuyerEmail(supabase, offer),
      ])
      const sellerI18n = getOffersI18nForLocale(sellerContact.locale)
      const winnerI18n = getOffersI18nForLocale(winningBuyerContact.locale)
      const soldAmountText = `$${agreedAmountText(Number(offer.offered_cash || unit.paid_amount || 0))}`

      const soldPartiesNotifs: any[] = []
      if (unit.user_id) {
        soldPartiesNotifs.push({
          user_id: unit.user_id,
          role: 'client',
          title: sellerI18n.aDict.notifSoldTitle,
          message: `${sellerI18n.aDict.notifSoldMsg} (${projectTitle})`,
          type: 'status_update',
          link: `/account?view=seller&unitId=${unit.id}`,
          is_read: false,
        })
      }
      if (offer.buyer_user_id) {
        soldPartiesNotifs.push({
          user_id: offer.buyer_user_id,
          role: 'client',
          title: winnerI18n.aDict.leadUpdateNotifTitle,
          message: `${winnerI18n.aDict.leadClosedNotifMsg} (${projectTitle})`,
          type: 'status_update',
          link: '/account?view=buyer',
          is_read: false,
        })
      }
      if (soldPartiesNotifs.length > 0) {
        try {
          await supabase.from('notifications').insert(soldPartiesNotifs)
        } catch {}
      }

      if (sellerContact.email) {
        sendOfferTransactionalEmail({
          to: sellerContact.email,
          dir: sellerI18n.dir,
          subject: sellerI18n.aDict.emailSoldSubject,
          heading: sellerI18n.aDict.notifSoldTitle,
          bodyLines: [
            `${sellerI18n.aDict.emailSoldBody} <strong>${projectTitle}</strong> (${soldAmountText}).`,
          ],
          ctaText: sellerI18n.aDict.emailTrackUnitBtn,
          ctaUrl: `${DEFAULT_SITE_URL}/account?view=seller&unitId=${unit.id}`,
        }).catch(() => {})
      }

      if (winningBuyerContact.email) {
        sendOfferTransactionalEmail({
          to: winningBuyerContact.email,
          dir: winnerI18n.dir,
          subject: `${winnerI18n.aDict.leadUpdateNotifTitle} — ${projectTitle}`,
          heading: winnerI18n.aDict.leadUpdateNotifTitle,
          bodyLines: [
            `${winnerI18n.aDict.leadClosedNotifMsg} <strong>${projectTitle}</strong> (${soldAmountText}).`,
          ],
          ctaText: winnerI18n.oDict.buyerTitle,
          ctaUrl: `${DEFAULT_SITE_URL}/account?view=buyer`,
        }).catch(() => {})
      }

      const { data: otherOffers } = await supabase
        .from('property_offers')
        .select('id, buyer_user_id')
        .eq('property_id', unit.id)
        .neq('id', offer.id)

      if (otherOffers && otherOffers.length > 0) {
        const buyerIds = Array.from(
          new Set(otherOffers.map((o: any) => o.buyer_user_id).filter(Boolean))
        ) as string[]
        if (buyerIds.length > 0) {
          try {
            const notifsPayload = await Promise.all(
              buyerIds.map(async (bId) => {
                const bLocale = await resolveUserPreferredLocale(supabase, {
                  userId: bId,
                  fallbackLocale: DEFAULT_FALLBACK_LOCALE,
                })
                const bI18n = getOffersI18nForLocale(bLocale)
                return {
                  user_id: bId,
                  role: 'client',
                  title: `ℹ️ ${bI18n.oDict.unitSoldToOtherNotifTitle} (${projectTitle})`,
                  message: bI18n.oDict.unitSoldToOtherNotifMsg,
                  type: 'status_update',
                  link: '/account/offers?role=buyer',
                  is_read: false,
                }
              })
            )
            await supabase.from('notifications').insert(notifsPayload)
          } catch {}
        }
      }
    } else if (payload.action === 'seller_unresponsive_cancel') {
      const { data: pendingUnitOffers } = await supabase
        .from('property_offers')
        .select('id, buyer_user_id, diff_reasons')
        .eq('property_id', unit.id)
        .in('status', ['pending_admin', 'pending_seller', 'counter_offered'])

      const targets =
        pendingUnitOffers && pendingUnitOffers.length > 0
          ? pendingUnitOffers
          : [offer]

      for (const tOffer of targets) {
        const tDiffs = Array.isArray(tOffer.diff_reasons)
          ? tOffer.diff_reasons.filter((d: string) => d !== PENDING_ADMIN_TAG)
          : []
        const updatedDiffs = Array.from(
          new Set([...tDiffs, SELLER_DELAYED_UNAVAILABLE_TAG])
        )

        await supabase
          .from('property_offers')
          .update({
            status: 'rejected',
            diff_reasons: updatedDiffs,
            updated_at: new Date().toISOString(),
          })
          .eq('id', tOffer.id)

        if (tOffer.buyer_user_id) {
          try {
            const bLocale = await resolveUserPreferredLocale(supabase, {
              userId: tOffer.buyer_user_id,
              fallbackLocale: DEFAULT_FALLBACK_LOCALE,
            })
            const bI18n = getOffersI18nForLocale(bLocale)
            await supabase.from('notifications').insert({
              user_id: tOffer.buyer_user_id,
              role: 'client',
              title: `ℹ️ ${bI18n.oDict.sellerDelayedNotifTitle} (${projectTitle})`,
              message: bI18n.oDict.sellerDelayedNotifMsg,
              type: 'status_update',
              link: '/account/offers?role=buyer',
              is_read: false,
            })
          } catch {}
        }
      }

      if (unit.status === 'offer_received') {
        await supabase
          .from('sell_requests')
          .update({ status: 'active' })
          .eq('id', unit.id)
      }
    } else if (payload.action === 'reject_offer') {
      const wasAccepted = offer.status === 'accepted'

      await supabase
        .from('property_offers')
        .update({
          status: 'rejected',
          diff_reasons: cleanDiffs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      if (wasAccepted) {
        await unfreezeBuyerPausedOffers(supabase, offer)
      }

      const { data: remainingOffers } = await supabase
        .from('property_offers')
        .select('id, status')
        .eq('property_id', unit.id)
        .in('status', ['pending_seller', 'counter_offered', 'accepted'])

      if (!remainingOffers || remainingOffers.length === 0) {
        if (
          unit.status === 'offer_received' ||
          (wasAccepted && unit.status === 'transferring')
        ) {
          await supabase
            .from('sell_requests')
            .update({ status: 'active' })
            .eq('id', unit.id)
        }
      }
    }

    revalidateAllOfferPaths()
    return { success: true }
  } catch {
    return { success: false, error: oDict.errSubmitFailed }
  }
}

function agreedAmountText(amount: number): string {
  return Number(amount || 0).toLocaleString('en-US')
}

export async function adminSendRecommendationAction(payload: {
  propertyId: string
  leadId: string
}) {
  const { dict, locale } = await getServerI18n()
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>

  try {
    if (
      !UUID_REGEX.test(String(payload.propertyId || '').trim()) ||
      !UUID_REGEX.test(String(payload.leadId || '').trim())
    ) {
      return { success: false, error: oDict.errUnitNotFound }
    }

    const auth = await verifyStaffSession()
    if (!auth) return { success: false, error: oDict.errLoginRequired }
    const { supabase } = auth

    const [{ data: unit }, { data: lead }] = await Promise.all([
      supabase
        .from('sell_requests')
        .select('*')
        .eq('id', payload.propertyId)
        .maybeSingle(),
      supabase
        .from('buy_requests')
        .select('*')
        .eq('id', payload.leadId)
        .maybeSingle(),
    ])

    if (!unit || !lead) return { success: false, error: oDict.errUnitNotFound }

    const leadSt = String(lead.status || '').trim().toLowerCase()
    if (CLOSED_BUY_STATUSES.has(leadSt)) {
      return {
        success: false,
        error: oDict.errClosedLeadAction || oDict.errSubmitFailed,
      }
    }

    const unitSt = String(unit.status || '').trim().toLowerCase()
    if (unitSt === 'transferring' || UNAVAILABLE_UNIT_STATUSES.has(unitSt)) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    if (
      isSelfDealOffer(
        { buyer_user_id: lead.user_id, buyer_phone: lead.phone },
        unit
      )
    ) {
      return {
        success: false,
        error: oDict.errCannotOfferOwnUnit || oDict.errSubmitFailed,
      }
    }

    const match = calculateSmartMatch(unit, lead, undefined, locale)
    let buyerUserId = lead.user_id || null
    if (!buyerUserId && lead.phone) {
      const { data: matchedUser } = await supabase
        .from('users')
        .select('id')
        .eq('phone', String(lead.phone).trim())
        .limit(1)
        .maybeSingle()
      if (matchedUser?.id) buyerUserId = String(matchedUser.id)
    }

    const { data: existing } = await supabase
      .from('property_offers')
      .select('id')
      .eq('property_id', unit.id)
      .eq('lead_id', lead.id)
      .maybeSingle()

    if (!existing) {
      await supabase.from('property_offers').insert({
        property_id: unit.id,
        lead_id: lead.id,
        buyer_user_id: buyerUserId,
        seller_user_id: unit.user_id || null,
        buyer_name: lead.name || '',
        buyer_phone: lead.phone || '',
        offered_cash: Number(unit.paid_amount) || 0,
        required_cash: Number(unit.paid_amount) || 0,
        payment_readiness: '1_week',
        payment_method: 'bank_check',
        match_score: match.score,
        match_reasons: match.matches,
        diff_reasons: match.differences,
        status: 'recommended',
        initiated_by: 'admin',
      })
    }

    if (isAdvanceableToMatched(lead.status)) {
      await supabase
        .from('buy_requests')
        .update({ status: 'matched' })
        .eq('id', lead.id)
    }

    const projectTitle = sanitizeGeorgiaProjectTitle(unit.project_name)
    const buyerEmail = lead.email ? String(lead.email).trim() : null
    const buyerLocale = await resolveUserPreferredLocale(supabase, {
      userId: buyerUserId,
      email: buyerEmail,
      fallbackLocale: DEFAULT_FALLBACK_LOCALE,
    })
    const buyerI18n = getOffersI18nForLocale(buyerLocale)

    if (buyerUserId) {
      try {
        await supabase.from('notifications').insert({
          user_id: buyerUserId,
          role: 'client',
          title: `⭐ ${buyerI18n.oDict.buyerAdminRecNotifTitle} (${match.score}%)`,
          message: `${projectTitle} — ${unit.area || ''}`,
          type: 'property_match',
          link: `/opportunities/${unit.id}`,
          is_read: false,
        })
      } catch {}
    }

    if (buyerEmail) {
      sendOfferTransactionalEmail({
        to: buyerEmail,
        dir: buyerI18n.dir,
        subject: `⭐ ${buyerI18n.oDict.buyerAdminRecNotifTitle} — ${projectTitle}`,
        heading:
          buyerI18n.oDict.adminRecommendedBadge ||
          buyerI18n.oDict.buyerAdminRecNotifTitle,
        bodyLines: [
          `${projectTitle} — ${unit.area || ''} ($${Number(unit.paid_amount || 0).toLocaleString('en-US')}).`,
        ],
        ctaText: buyerI18n.oDict.viewUnitPageBtn,
        ctaUrl: `${DEFAULT_SITE_URL}/opportunities/${unit.id}`,
      }).catch(() => {})
    }

    revalidateAllOfferPaths()
    return { success: true, matchScore: match.score }
  } catch {
    return { success: false, error: oDict.errSubmitFailed }
  }
}

export async function adminSendBulkRecommendationsAction(payload: {
  propertyId: string
  minScore?: number
}) {
  const { dict, locale } = await getServerI18n()
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>

  try {
    if (!UUID_REGEX.test(String(payload.propertyId || '').trim())) {
      return { success: false, error: oDict.errUnitNotFound, sentCount: 0 }
    }

    const auth = await verifyStaffSession()
    if (!auth) return { success: false, error: oDict.errLoginRequired }
    const { supabase } = auth

    const threshold = payload.minScore || 60

    const [{ data: unit }, { data: allLeads }] = await Promise.all([
      supabase
        .from('sell_requests')
        .select('*')
        .eq('id', payload.propertyId)
        .maybeSingle(),
      supabase
        .from('buy_requests')
        .select('*')
        .neq('status', 'closed')
        .neq('status', 'archived'),
    ])

    if (!unit || !allLeads) {
      return { success: false, error: oDict.errUnitNotFound, sentCount: 0 }
    }

    const unitSt = String(unit.status || '').trim().toLowerCase()
    if (unitSt === 'transferring' || UNAVAILABLE_UNIT_STATUSES.has(unitSt)) {
      return { success: false, error: oDict.errUnitAlreadyLocked, sentCount: 0 }
    }

    let sentCount = 0
    for (const lead of allLeads) {
      if (
        isSelfDealOffer(
          { buyer_user_id: lead.user_id, buyer_phone: lead.phone },
          unit
        )
      ) {
        continue
      }
      const m = calculateSmartMatch(unit, lead, undefined, locale)
      if (m.score >= threshold && m.score < AUTO_PUBLISH_MATCH_THRESHOLD) {
        await adminSendRecommendationAction({
          propertyId: unit.id,
          leadId: lead.id,
        })
        sentCount++
      }
    }

    revalidateAllOfferPaths()
    return { success: true, sentCount }
  } catch {
    return { success: false, error: oDict.errSubmitFailed, sentCount: 0 }
  }
}

export async function adminCreateOfficialOfferAction(payload: {
  propertyId: string
  leadId: string
  offeredCash: number
  paymentReadiness: '48h' | '1_week' | '2_weeks'
  mode?: 'send_to_seller' | 'direct_accept_deal'
}): Promise<{
  success: boolean
  error?: string
  offerId?: string
  isDirectDeal?: boolean
}> {
  const { dict, locale } = await getServerI18n()
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>

  try {
    if (
      !UUID_REGEX.test(String(payload.propertyId || '').trim()) ||
      !UUID_REGEX.test(String(payload.leadId || '').trim())
    ) {
      return { success: false, error: oDict.errUnitNotFound }
    }

    const auth = await verifyStaffSession()
    if (!auth) return { success: false, error: oDict.errLoginRequired }
    const { supabase } = auth

    const isDirectDeal = payload.mode === 'direct_accept_deal'
    const safeReadiness: '48h' | '1_week' | '2_weeks' = ALLOWED_READINESS.has(
      payload.paymentReadiness
    )
      ? payload.paymentReadiness
      : '48h'

    const [{ data: unit }, { data: lead }] = await Promise.all([
      supabase
        .from('sell_requests')
        .select('*')
        .eq('id', payload.propertyId)
        .maybeSingle(),
      supabase
        .from('buy_requests')
        .select('*')
        .eq('id', payload.leadId)
        .maybeSingle(),
    ])

    if (!unit || !lead) return { success: false, error: oDict.errUnitNotFound }

    const leadSt = String(lead.status || '').trim().toLowerCase()
    if (CLOSED_BUY_STATUSES.has(leadSt)) {
      return {
        success: false,
        error: oDict.errClosedLeadAction || oDict.errSubmitFailed,
      }
    }

    const unitSt = String(unit.status || '').trim().toLowerCase()
    if (unitSt === 'transferring' || UNAVAILABLE_UNIT_STATUSES.has(unitSt)) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    if (
      isSelfDealOffer(
        { buyer_user_id: lead.user_id, buyer_phone: lead.phone },
        unit
      )
    ) {
      return {
        success: false,
        error: oDict.errCannotOfferOwnUnit || oDict.errSubmitFailed,
      }
    }

    const { data: lockedCheck } = await supabase
      .from('property_offers')
      .select('id')
      .eq('property_id', unit.id)
      .eq('status', 'accepted')
      .limit(1)

    if (lockedCheck && lockedCheck.length > 0) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    let buyerUserId = lead.user_id || null
    if (!buyerUserId && lead.phone) {
      const { data: matchedUser } = await supabase
        .from('users')
        .select('id')
        .eq('phone', String(lead.phone).trim())
        .limit(1)
        .maybeSingle()
      if (matchedUser?.id) buyerUserId = String(matchedUser.id)
    }

    if (isDirectDeal && (buyerUserId || lead.id)) {
      let activeDealQuery = supabase
        .from('property_offers')
        .select('id')
        .eq('status', 'accepted')
        .neq('property_id', unit.id)
        .limit(1)
      if (buyerUserId) {
        activeDealQuery = activeDealQuery.eq('buyer_user_id', buyerUserId)
      } else {
        activeDealQuery = activeDealQuery.eq('lead_id', lead.id)
      }
      const { data: buyerAlreadyInDeal } = await activeDealQuery
      if (buyerAlreadyInDeal && buyerAlreadyInDeal.length > 0) {
        return {
          success: false,
          error: oDict.errBuyerDoubleAcceptance,
        }
      }
    }

    const match = calculateSmartMatch(unit, lead, undefined, locale)
    const cleanCash =
      Math.round(Number(payload.offeredCash)) || Number(unit.paid_amount) || 0

    const { data: existingOffer } = await supabase
      .from('property_offers')
      .select('id')
      .eq('property_id', unit.id)
      .eq('lead_id', lead.id)
      .limit(1)
      .maybeSingle()

    const targetOfferStatus: OfferStatusType = isDirectDeal
      ? 'accepted'
      : 'pending_seller'

    let savedOfferId = ''

    if (existingOffer?.id) {
      savedOfferId = String(existingOffer.id)
      await supabase
        .from('property_offers')
        .update({
          buyer_user_id: buyerUserId,
          seller_user_id: unit.user_id || null,
          offered_cash: cleanCash,
          counter_cash: null,
          status: targetOfferStatus,
          diff_reasons: match.differences,
          initiated_by: 'admin',
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingOffer.id)
    } else {
      const { data: inserted } = await supabase
        .from('property_offers')
        .insert({
          property_id: unit.id,
          lead_id: lead.id,
          buyer_user_id: buyerUserId,
          seller_user_id: unit.user_id || null,
          buyer_name: lead.name || '',
          buyer_phone: lead.phone || '',
          offered_cash: cleanCash,
          required_cash: Number(unit.paid_amount) || 0,
          payment_readiness: safeReadiness,
          payment_method: 'bank_check',
          match_score: match.score,
          match_reasons: match.matches,
          diff_reasons: match.differences,
          status: targetOfferStatus,
          initiated_by: 'admin',
        })
        .select('id')
        .maybeSingle()

      if (inserted?.id) savedOfferId = String(inserted.id)
    }

    const projectTitle = sanitizeGeorgiaProjectTitle(unit.project_name)
    const [sellerContact, buyerContact] = await Promise.all([
      resolveSellerEmail(supabase, unit),
      resolveBuyerEmail(supabase, {
        buyer_user_id: buyerUserId,
        lead_id: lead.id,
        buyer_name: lead.name,
      }),
    ])
    const sellerI18n = getOffersI18nForLocale(sellerContact.locale)
    const buyerI18n = getOffersI18nForLocale(buyerContact.locale)

    if (isDirectDeal) {
      await supabase
        .from('property_offers')
        .update({ status: 'unit_locked' })
        .eq('property_id', unit.id)
        .neq('id', savedOfferId)
        .in('status', ['pending_admin', 'pending_seller', 'counter_offered'])

      await supabase
        .from('sell_requests')
        .update({ status: 'transferring' })
        .eq('id', unit.id)

      await freezeBuyerOtherPendingOffers(supabase, {
        id: savedOfferId,
        buyer_user_id: buyerUserId,
        lead_id: lead.id,
      })

      if (isAdvanceableToMatched(lead.status)) {
        await supabase
          .from('buy_requests')
          .update({ status: 'matched' })
          .eq('id', lead.id)
      }

      const notifs: any[] = []
      if (unit.user_id) {
        notifs.push({
          user_id: unit.user_id,
          role: 'client',
          title: `🎉 ${sellerI18n.oDict.sellerCounterAcceptedNotifTitle} (${projectTitle})`,
          message: `$${cleanCash.toLocaleString('en-US')}`,
          type: 'status_update',
          link: `/account/offers?role=seller&unitId=${unit.id}`,
          is_read: false,
        })
      }
      if (buyerUserId) {
        notifs.push({
          user_id: buyerUserId,
          role: 'client',
          title: `🎉 ${buyerI18n.oDict.buyerOfferAcceptedNotifTitle} (${projectTitle})`,
          message: `$${cleanCash.toLocaleString('en-US')} — ${buyerI18n.oDict.buyerOfferAcceptedNotifMsg}`,
          type: 'status_update',
          link: `/account/offers?role=buyer`,
          is_read: false,
        })
      }
      if (notifs.length > 0) {
        try {
          await supabase.from('notifications').insert(notifs)
        } catch {}
      }

      if (sellerContact.email) {
        sendOfferTransactionalEmail({
          to: sellerContact.email,
          dir: sellerI18n.dir,
          subject: `🎉 ${sellerI18n.oDict.sellerCounterAcceptedNotifTitle} (${projectTitle})`,
          heading: sellerI18n.oDict.sellerCounterAcceptedNotifTitle,
          bodyLines: [
            `${projectTitle} — $${cleanCash.toLocaleString('en-US')}.`,
            sellerI18n.oDict.dealLockedBannerForSeller || '',
          ],
          ctaText: sellerI18n.oDict.sellerTitle,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=seller&unitId=${unit.id}`,
        }).catch(() => {})
      }
      if (buyerContact.email) {
        sendOfferTransactionalEmail({
          to: buyerContact.email,
          dir: buyerI18n.dir,
          subject: `🎉 ${buyerI18n.oDict.buyerOfferAcceptedNotifTitle} (${projectTitle})`,
          heading: buyerI18n.oDict.buyerOfferAcceptedNotifTitle,
          bodyLines: [
            `${buyerI18n.oDict.buyerOfferAcceptedNotifMsg} (${projectTitle}) — $${cleanCash.toLocaleString('en-US')}.`,
          ],
          ctaText: buyerI18n.oDict.buyerTitle,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=buyer`,
        }).catch(() => {})
      }
    } else {
      if (unit.status === 'active') {
        await supabase
          .from('sell_requests')
          .update({ status: 'offer_received' })
          .eq('id', unit.id)
      }

      if (isAdvanceableToMatched(lead.status)) {
        await supabase
          .from('buy_requests')
          .update({ status: 'matched' })
          .eq('id', lead.id)
      }

      const offerIdQuery = savedOfferId ? `&offerId=${savedOfferId}` : ''
      const notifs: any[] = []
      if (unit.user_id) {
        notifs.push({
          user_id: unit.user_id,
          role: 'client',
          title: `💰 ${sellerI18n.oDict.sellerNewOfferNotifTitle} (${projectTitle})`,
          message: `$${cleanCash.toLocaleString('en-US')}`,
          type: 'new_offer',
          link: `/account/offers?role=seller&unitId=${unit.id}${offerIdQuery}`,
          is_read: false,
        })
      }
      if (buyerUserId) {
        notifs.push({
          user_id: buyerUserId,
          role: 'client',
          title: `✅ ${buyerI18n.oDict.offerSubmittedSuccess}`,
          message: `${projectTitle} — $${cleanCash.toLocaleString('en-US')}`,
          type: 'new_offer',
          link: `/account/offers?role=buyer${offerIdQuery}`,
          is_read: false,
        })
      }

      if (notifs.length > 0) {
        try {
          await supabase.from('notifications').insert(notifs)
        } catch {}
      }

      if (sellerContact.email) {
        sendOfferTransactionalEmail({
          to: sellerContact.email,
          dir: sellerI18n.dir,
          subject: `💰 ${sellerI18n.oDict.sellerNewOfferNotifTitle} (${projectTitle})`,
          heading: sellerI18n.oDict.sellerNewOfferNotifTitle,
          bodyLines: [
            `${projectTitle} — $${cleanCash.toLocaleString('en-US')}.`,
            sellerI18n.oDict.sellerSubtitle || '',
          ],
          ctaText: sellerI18n.oDict.sellerTitle,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=seller&unitId=${unit.id}`,
        }).catch(() => {})
      }
    }

    revalidateAllOfferPaths()
    return {
      success: true,
      offerId: savedOfferId || undefined,
      isDirectDeal,
    }
  } catch {
    return { success: false, error: oDict.errSubmitFailed }
  }
}

export async function adminWithdrawPendingOfferAction(offerId: string) {
  const { dict } = await getServerI18n()
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>

  try {
    if (!UUID_REGEX.test(String(offerId || '').trim())) {
      return { success: true }
    }

    const auth = await verifyStaffSession()
    if (!auth) {
      return { success: false, error: oDict.errLoginRequired }
    }
    const { supabase } = auth

    const { data: rawOffer } = await supabase
      .from('property_offers')
      .select('id, property_id, status, diff_reasons')
      .eq('id', offerId)
      .maybeSingle()

    if (!rawOffer) return { success: true }

    const offer = normalizeOfferRecord(rawOffer)

    if (offer.status === 'accepted' || offer.status === 'counter_offered') {
      return {
        success: false,
        error: oDict.errCannotWithdrawRepliedOffer || oDict.errSubmitFailed,
      }
    }

    const { error: delErr } = await supabase
      .from('property_offers')
      .delete()
      .eq('id', offerId)

    if (delErr) {
      console.error('adminWithdrawPendingOfferAction delete error:', delErr)
      return { success: false, error: oDict.errSubmitFailed }
    }

    try {
      await supabase
        .from('notifications')
        .delete()
        .ilike('link', `%offerId=${offerId}%`)
    } catch {}

    if (offer.property_id) {
      const { data: remainingOffers } = await supabase
        .from('property_offers')
        .select('id, status')
        .eq('property_id', offer.property_id)
        .in('status', ['pending_seller', 'counter_offered', 'accepted'])

      if (!remainingOffers || remainingOffers.length === 0) {
        await supabase
          .from('sell_requests')
          .update({ status: 'active' })
          .eq('id', offer.property_id)
          .eq('status', 'offer_received')
      }
    }

    revalidateAllOfferPaths()
    return { success: true }
  } catch (err) {
    console.error('adminWithdrawPendingOfferAction error:', err)
    return {
      success: false,
      error: oDict.errSubmitFailed,
    }
  }
}