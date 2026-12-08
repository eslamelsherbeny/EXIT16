'use server'

import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { sendEmail } from '@/lib/services/mail'
import {
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from '@/lib/auth/session'
import { getI18nForLocale, getServerI18n } from '@/lib/i18n/server-dictionary'
import { validateInternationalE164Phone } from '@/lib/utils/phone-validation'
import { getSecret, upsertUserVerificationMeta } from '@/lib/utils/form-helpers'
import {
  getUnifiedUnitCode,
  isUnitCompleteForReview,
} from '@/lib/properties/unit-display-helpers'
import { PENDING_ADMIN_TAG } from '@/lib/offers/helpers'
import {
  BUYER_HIDDEN_TAG,
  getBuyerActiveClosingDeal,
  getUnitActiveClosingDeal,
  syncUnitOfferStatusAfterOfferChange,
} from '@/lib/offers/lifecycle'
import {
  DEFAULT_FALLBACK_LOCALE,
  resolveUserPreferredLocale,
} from '@/lib/i18n/user-locale'

const DEFAULT_SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || 'https://dualdealz.com'

const ALLOWED_DOC_KEYS = new Set([
  'contract',
  'receipts',
  'statement',
  'passport',
  'national_id',
])

const CLOSED_BUY_STATUSES = new Set([
  'closed',
  'archived',
  'completed',
  'sold',
  'purchased',
  'cancelled',
  'deleted',
])

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

const SAFE_EMAIL_REGEX = /^[^\s@%*]+@[^\s@%*]+\.[^\s@%*]+$/

const SAFE_PRIVATE_DOC_PATH_REGEX =
  /^documents\/[a-zA-Z0-9_-]{4,64}\/[a-zA-Z0-9._-]{4,120}$/

const DRAFT_COOKIE_NAME = 'sell_draft_upload_id'

function escapeEmailHtml(val: unknown): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeLikePattern(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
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

function isUserPhoneVerified(user: {
  phone_verified?: boolean | null
  otp_code?: string | null
}): boolean {
  return (
    Boolean(user?.phone_verified) ||
    String(user?.otp_code || '').includes('PHONE_OK')
  )
}

function stripPhoneOkFlag(rawOtpCode?: string | null): string | null {
  const parts = String(rawOtpCode || '')
    .split('|')
    .map((p) => p.trim())
    .filter((p) => p && p !== 'PHONE_OK')
  return parts.length > 0 ? parts.join('|') : null
}

function parseSignedDraftFolderCookie(raw?: string): string | null {
  if (!raw || !raw.includes('.')) return null
  const [folderId, sig] = raw.split('.')
  if (!folderId || !folderId.startsWith('draft_') || !sig) return null
  const expected = createHmac('sha256', getSecret())
    .update(`draft_folder:${folderId}`)
    .digest('hex')
    .slice(0, 24)
  if (
    sig.length !== expected.length ||
    !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null
  }
  return folderId
}

async function getAccDict() {
  const { dict, locale, dir, siteSettings } = await getServerI18n()
  const t = (dict as Record<string, any>)?.serverActions?.account || {}
  const formsDict = (dict as Record<string, any>)?.serverActions?.forms || {}
  const oDict = (dict as Record<string, any>)?.accountPages?.offers || {}
  const phoneMessages = (dict as Record<string, any>)?.common?.phoneValidation
  return { t, formsDict, oDict, locale, phoneMessages, dir, siteSettings }
}

async function getSupabase() {
  const cookieStore = await cookies()
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
    }
  )
}

function normalizeDigits(str: string): string {
  return String(str || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
}

async function sanitizeAllowedDocumentUrl(
  rawUrl: string,
  ownership: {
    userId: string
    unitId: string
    isStaff: boolean
    prevUrl?: string
  }
): Promise<string | null> {
  const clean = String(rawUrl || '').trim()
  if (!clean || clean.length > 2000) return null

  if (clean.startsWith('/api/storage/document?')) {
    try {
      const parsed = new URL(clean, 'https://dualdealz.com')
      if (parsed.pathname !== '/api/storage/document') return null
      const docPath = String(parsed.searchParams.get('path') || '').trim()
      if (
        !docPath ||
        docPath.includes('..') ||
        docPath.includes('\\') ||
        !SAFE_PRIVATE_DOC_PATH_REGEX.test(docPath)
      ) {
        return null
      }

      const normalized = `/api/storage/document?path=${encodeURIComponent(docPath)}`

      if (!ownership.isStaff && normalized !== ownership.prevUrl) {
        const folderId = docPath.split('/')[1]
        const allowedUserFolder = `user_${String(ownership.userId).replace(/-/g, '').slice(0, 16)}`
        const cookieStore = await cookies()
        const draftFolder = parseSignedDraftFolderCookie(
          cookieStore.get(DRAFT_COOKIE_NAME)?.value
        )

        const isAllowedFolder =
          folderId === allowedUserFolder ||
          folderId === ownership.unitId ||
          (Boolean(draftFolder) && folderId === draftFolder)

        if (!isAllowedFolder) return null
      }

      return normalized
    } catch {
      return null
    }
  }

  try {
    const parsed = new URL(clean)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null
    }
    if (
      process.env.NODE_ENV === 'production' &&
      parsed.protocol !== 'https:'
    ) {
      return null
    }
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
    if (supabaseUrl) {
      const expectedOrigin = new URL(supabaseUrl).origin
      if (
        parsed.origin !== expectedOrigin ||
        !parsed.pathname.includes('/storage/v1/object/')
      ) {
        return null
      }
    }
    return parsed.toString()
  } catch {
    return null
  }
}

function resolveServerBoostPackage(
  rawAmountGel: number,
  vipPlusDaily: number,
  superVipDaily: number
): {
  amountGel: number
  dbTierCode: 'super_vip' | 'vip_plus'
  packageLabel: 'SUPER VIP' | 'VIP+'
  durationDays: number
} {
  const vipPlusRate = Math.max(1, Math.round(vipPlusDaily || 5))
  const superVipRate = Math.max(
    vipPlusRate + 1,
    Math.round(superVipDaily || 10)
  )

  const amountGel = Math.max(
    vipPlusRate,
    Math.min(10000, Math.round(rawAmountGel || 0))
  )

  const tier50 = superVipRate * 5
  const tier100 = superVipRate * 10
  const daysAt50 = Math.max(6, Math.round(tier50 / (superVipRate * 0.75)))
  const daysAt100 = Math.max(14, Math.round(tier100 / (superVipRate * 0.7)))

  if (amountGel < superVipRate) {
    return {
      amountGel,
      dbTierCode: 'vip_plus',
      packageLabel: 'VIP+',
      durationDays: Math.max(1, Math.floor(amountGel / vipPlusRate)),
    }
  }

  if (amountGel < tier50) {
    return {
      amountGel,
      dbTierCode: 'super_vip',
      packageLabel: 'SUPER VIP',
      durationDays: Math.max(1, Math.floor(amountGel / superVipRate)),
    }
  }

  if (amountGel < tier100) {
    return {
      amountGel,
      dbTierCode: 'super_vip',
      packageLabel: 'SUPER VIP',
      durationDays: Math.max(
        daysAt50,
        Math.round(amountGel / (superVipRate * 0.75))
      ),
    }
  }

  return {
    amountGel,
    dbTierCode: 'super_vip',
    packageLabel: 'SUPER VIP',
    durationDays: Math.max(
      daysAt100,
      Math.min(365, Math.round(amountGel / (superVipRate * 0.7)))
    ),
  }
}

function isUnitBoostEligible(unit: Record<string, any> | null): boolean {
  if (!unit) return false
  const st = String(unit.status || 'pending').trim().toLowerCase()
  if (
    st === 'active' ||
    st === 'approved' ||
    st === 'published' ||
    st === 'offer_received'
  ) {
    return true
  }
  if (st === 'pending' || st === 'under_review') {
    return isUnitCompleteForReview(unit)
  }
  return false
}

async function getVerifiedSessionUser() {
  const cookieStore = await cookies()
  const rawSession = cookieStore.get('user_session')?.value
  const candidateId = extractUserIdFromCookie(rawSession)

  if (!rawSession || !candidateId) return null

  const supabase = await getSupabase()
  const { data: user } = await supabase
    .from('users')
    .select(
      'id, name, email, phone, role, status, is_verified, phone_verified, otp_code, password_hash'
    )
    .eq('id', candidateId)
    .maybeSingle()

  if (!user) return null

  const check = parseAndVerifySessionCookie(rawSession, user.password_hash)
  const cleanStatus = String(user.status || 'active').trim().toLowerCase()

  if (!check.valid || cleanStatus === 'suspended') {
    return null
  }

  return { supabase, user }
}

async function verifyUnitOwnership(
  supabase: any,
  unitId: string,
  user: {
    id: string
    email?: string | null
    phone?: string | null
    role?: string | null
    is_verified?: boolean | null
    phone_verified?: boolean | null
    otp_code?: string | null
  }
) {
  if (!unitId || !UUID_REGEX.test(String(unitId).trim()) || !user?.id) {
    return null
  }

  const { data: unit } = await supabase
    .from('sell_requests')
    .select('*')
    .eq('id', unitId)
    .maybeSingle()

  if (!unit) return null

  const cleanRole = String(user.role || 'user').trim().toLowerCase()
  const isStaff =
    cleanRole === 'owner' ||
    cleanRole === 'admin' ||
    cleanRole === 'moderator' ||
    cleanRole === 'sales'

  if (unit.user_id) {
    return isStaff || unit.user_id === user.id ? unit : null
  }

  const isOwnerByEmail =
    Boolean(user.is_verified) &&
    user.email &&
    unit.email &&
    String(user.email).trim().toLowerCase() ===
      String(unit.email).trim().toLowerCase()

  const isOwnerByPhone =
    isUserPhoneVerified(user) &&
    user.phone &&
    unit.phone &&
    String(user.phone).trim() === String(unit.phone).trim()

  if (isStaff || isOwnerByEmail || isOwnerByPhone) {
    if (!unit.user_id && (isOwnerByEmail || isOwnerByPhone)) {
      await supabase
        .from('sell_requests')
        .update({ user_id: user.id })
        .eq('id', unit.id)
      unit.user_id = user.id
    }
    return unit
  }

  return null
}

async function sendAccountEmail({
  to,
  subject,
  html,
  senderName,
}: {
  to: string
  subject: string
  html: string
  senderName?: string
}) {
  return sendEmail({
    to,
    subject,
    html,
    senderName: senderName || 'DualDealz',
  })
}

function formatPrimaryPhone(rawPhone: string) {
  const digits = normalizeDigits(rawPhone || '')
    .replace(/\s+/g, '')
    .replace(/[^0-9+]/g, '')
  if (!digits) return ''
  if (digits.startsWith('+')) return `+${digits.slice(1).replace(/^0+/, '')}`
  const stripped = digits.replace(/^0+/, '')
  if (
    stripped.startsWith('995') ||
    stripped.startsWith('20') ||
    stripped.startsWith('966') ||
    stripped.startsWith('971')
  ) {
    return `+${stripped}`
  }
  return `+995${stripped}`
}

async function closeActiveOffersOnUnitWithdrawal(
  supabase: any,
  unitIds: string[],
  projectNameFallback?: string,
  oDictFallback?: Record<string, any>
) {
  if (!unitIds || unitIds.length === 0) return

  try {
    const queryStatuses = [
      'pending_admin',
      'pending_seller',
      'counter_offered',
      'unit_locked',
      'recommended',
    ]

    const { data: rawOffers } = await supabase
      .from('property_offers')
      .select(
        'id, buyer_user_id, property_id, status, initiated_by, diff_reasons'
      )
      .in('property_id', unitIds)
      .in('status', queryStatuses)

    const pureRecIds: string[] = []
    const affectedOffers: any[] = []

    for (const o of rawOffers || []) {
      const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
      const isCompatPendingAdmin =
        o.status === 'recommended' &&
        (o.initiated_by === 'buyer' || diffs.includes(PENDING_ADMIN_TAG))

      if (o.status === 'recommended' && !isCompatPendingAdmin) {
        pureRecIds.push(String(o.id))
      } else {
        affectedOffers.push(o)
      }
    }

    if (pureRecIds.length > 0) {
      await supabase.from('property_offers').delete().in('id', pureRecIds)
    }

    if (affectedOffers.length === 0) return

    const nowIso = new Date().toISOString()

    await Promise.all(
      affectedOffers.map((o: any) => {
        const cleanedDiffs = Array.isArray(o.diff_reasons)
          ? o.diff_reasons.filter((d: string) => d !== PENDING_ADMIN_TAG)
          : []
        return supabase
          .from('property_offers')
          .update({
            status: 'rejected',
            diff_reasons: cleanedDiffs,
            updated_at: nowIso,
          })
          .eq('id', o.id)
      })
    )

    const uniqueBuyerIds = Array.from(
      new Set(
        affectedOffers
          .map((o: any) => o.buyer_user_id)
          .filter((id: any) => Boolean(id))
      )
    ) as string[]

    if (uniqueBuyerIds.length > 0) {
      const notificationsPayload = await Promise.all(
        uniqueBuyerIds.map(async (buyerId) => {
          const bLocale = await resolveUserPreferredLocale(supabase, {
            userId: buyerId,
            fallbackLocale: DEFAULT_FALLBACK_LOCALE,
          })
          const { dict } = getI18nForLocale(bLocale)
          const bOffersDict =
            ((dict.accountPages as Record<string, any>)?.offers as Record<
              string,
              string
            >) ||
            oDictFallback ||
            {}

          return {
            user_id: buyerId,
            role: 'client',
            type: 'status_update',
            title: `ℹ️ ${bOffersDict.unitWithdrawnBuyerNotifTitle || ''} (${projectNameFallback || ''})`,
            message: bOffersDict.unitWithdrawnBuyerNotifMsg || '',
            link: '/account/offers?role=buyer',
            is_read: false,
          }
        })
      )

      await supabase.from('notifications').insert(notificationsPayload)
    }
  } catch (e) {
    console.error('closeActiveOffersOnUnitWithdrawal error:', e)
  }
}

async function closeOpenBuyerOffersForUser(
  supabase: any,
  userId: string,
  leadIds: string[] = []
) {
  const orParts = [`buyer_user_id.eq.${userId}`]
  leadIds.forEach((lid) => {
    if (lid) orParts.push(`lead_id.eq.${lid}`)
  })

  const { data: openBuyerOffers } = await supabase
    .from('property_offers')
    .select('id, property_id, status, initiated_by, diff_reasons')
    .or(orParts.join(','))
    .in('status', [
      'pending_admin',
      'pending_seller',
      'counter_offered',
      'unit_locked',
      'recommended',
    ])

  const affectedPropertyIds = new Set<string>()
  const cleanDeleteIds: string[] = []
  const nowIso = new Date().toISOString()

  for (const o of openBuyerOffers || []) {
    const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
    const isCompatPendingAdmin =
      o.status === 'recommended' &&
      (o.initiated_by === 'buyer' || diffs.includes(PENDING_ADMIN_TAG))

    if (
      o.status === 'recommended' ||
      o.status === 'pending_admin' ||
      o.status === 'unit_locked' ||
      isCompatPendingAdmin
    ) {
      cleanDeleteIds.push(String(o.id))
      continue
    }

    if (o.property_id) affectedPropertyIds.add(String(o.property_id))
    const nextDiffs = Array.from(
      new Set([
        ...diffs.filter((d: string) => d !== PENDING_ADMIN_TAG),
        BUYER_HIDDEN_TAG,
      ])
    )
    await supabase
      .from('property_offers')
      .update({
        status: 'rejected',
        diff_reasons: nextDiffs,
        updated_at: nowIso,
      })
      .eq('id', o.id)
  }

  if (cleanDeleteIds.length > 0) {
    await supabase.from('property_offers').delete().in('id', cleanDeleteIds)

    for (const oId of cleanDeleteIds) {
      try {
        await supabase
          .from('notifications')
          .delete()
          .ilike('link', `%offerId=${oId}%`)
      } catch {}
    }
  }

  for (const propId of affectedPropertyIds) {
    await syncUnitOfferStatusAfterOfferChange(supabase, propId)
  }
}

export async function logoutAccountAction() {
  const cookieStore = await cookies()
  cookieStore.delete('user_session')
  cookieStore.delete('session_hint')
  redirect('/login')
}

export async function incrementUnitViewsAction(unitId: string) {
  try {
    if (!unitId || !UUID_REGEX.test(String(unitId).trim())) {
      return { success: false }
    }
    const supabase = await getSupabase()
    const { data, error } = await supabase.rpc('increment_unit_views', {
      target_unit_id: unitId,
    })

    if (error) {
      const { data: row } = await supabase
        .from('sell_requests')
        .select('views_count')
        .eq('id', unitId)
        .maybeSingle()
      if (!row) return { success: false }
      const nextViews = Math.max(1, (Number(row?.views_count) || 0) + 1)
      await supabase
        .from('sell_requests')
        .update({ views_count: nextViews })
        .eq('id', unitId)
      return { success: true, viewsCount: nextViews }
    }

    return { success: true, viewsCount: Math.max(1, Number(data) || 1) }
  } catch {
    return { success: false }
  }
}

export async function createBoostRequestAction(payload: {
  amountGel: number
  packageTier: 'SUPER VIP' | 'VIP+'
  durationDays: number
  paymentMethod: 'card' | 'bank'
  unitId?: string
  unitCode?: string
}) {
  const { t: msg, siteSettings } = await getAccDict()
  try {
    const supabase = await getSupabase()
    const session = await getVerifiedSessionUser()
    if (!session) {
      return { success: false, error: msg.sessionExpired }
    }
    const userId = session.user.id

    const vipPlusDaily = Number(
      (siteSettings as Record<string, any>)?.vipPlusDailyGel || 5
    )
    const superVipDaily = Number(
      (siteSettings as Record<string, any>)?.superVipDailyGel || 10
    )

    const {
      amountGel: cleanAmount,
      dbTierCode,
      packageLabel: cleanTier,
      durationDays: cleanDays,
    } = resolveServerBoostPackage(
      Number(payload.amountGel),
      vipPlusDaily,
      superVipDaily
    )

    const cleanPaymentMethod: 'card' | 'bank' =
      payload.paymentMethod === 'card' ? 'card' : 'bank'
    const cleanCode = String(payload.unitCode || '')
      .replace(/[^A-Za-z0-9-]/g, '')
      .trim()
      .toUpperCase()
      .slice(0, 32)

    let resolvedUnit: any = null

    if (payload.unitId) {
      resolvedUnit = await verifyUnitOwnership(
        supabase,
        payload.unitId,
        session.user
      )
      if (!resolvedUnit) {
        return { success: false, error: msg.unitNotFound }
      }
    } else if (cleanCode) {
      const { data: uByCode } = await supabase
        .from('sell_requests')
        .select('*')
        .eq('code', cleanCode)
        .eq('user_id', userId)
        .limit(1)
        .maybeSingle()
      resolvedUnit = uByCode
    } else {
      const { data: latestUnit } = await supabase
        .from('sell_requests')
        .select('*')
        .eq('user_id', userId)
        .neq('status', 'deleted_by_seller')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      resolvedUnit = latestUnit
    }

    if (!resolvedUnit) {
      return { success: false, error: msg.unitNotFound }
    }

    if (!isUnitBoostEligible(resolvedUnit)) {
      return {
        success: false,
        error: msg.boostCompleteUnitFirstError || msg.promoFailed,
      }
    }

    const unitStatusNorm = String(resolvedUnit.status || 'pending')
      .trim()
      .toLowerCase()
    const isPendingReviewUnit =
      unitStatusNorm === 'pending' || unitStatusNorm === 'under_review'

    const resolvedUnitId = String(resolvedUnit.id)
    const resolvedUnitCode = getUnifiedUnitCode(
      resolvedUnitId,
      resolvedUnit.code || cleanCode
    )
    const resolvedProjectName = resolvedUnit.project_name || ''

    const prefix = cleanPaymentMethod === 'bank' ? 'BK' : 'AD'
    const refCore = resolvedUnitCode
      .replace(/[^A-Z0-9]/gi, '')
      .slice(-4)
      .toUpperCase()
    const randomSuffix = randomInt(100, 1000)
    const orderRef = `${prefix}-${refCore}${randomSuffix}`

    const { data: boostRow, error: insertErr } = await supabase
      .from('boost_requests')
      .insert({
        user_id: userId,
        unit_id: resolvedUnitId,
        unit_code: resolvedUnitCode,
        amount_gel: cleanAmount,
        package_tier: cleanTier,
        duration_days: cleanDays,
        payment_method: cleanPaymentMethod,
        status: 'pending_admin_approval',
        order_ref: orderRef,
      })
      .select('id')
      .maybeSingle()

    if (insertErr) {
      await supabase.from('boost_requests').insert({
        user_id: userId,
        unit_id: resolvedUnitId,
        unit_code: resolvedUnitCode,
        amount_gel: cleanAmount,
        package_tier: cleanTier,
        duration_days: cleanDays,
        payment_method: cleanPaymentMethod,
        status: 'pending_admin_approval',
      })
    }

    const isAlreadyActive =
      Boolean(resolvedUnit.is_featured) &&
      (!resolvedUnit.featured_until ||
        new Date(resolvedUnit.featured_until) > new Date())

    if (!isAlreadyActive) {
      await supabase
        .from('sell_requests')
        .update({
          featured_days: cleanDays,
          featured_price: cleanAmount,
          featured_status: 'pending_payment',
          featured_fawry_code: orderRef,
          boost_tier: dbTierCode,
        })
        .eq('id', resolvedUnitId)
    }

    const methodWord =
      cleanPaymentMethod === 'card'
        ? msg.methodCard || 'Card'
        : msg.methodBank || 'Bank'

    const priorityTag = isPendingReviewUnit
      ? ` ${msg.boostPriorityTag || ''}`
      : ''

    try {
      await supabase.from('notifications').insert({
        user_id: null,
        role: 'admin',
        type: 'property',
        title: `💳 ${msg.promoNewNotifTitle || ''} (${cleanTier} — ${cleanAmount} ₾ / ${cleanDays}d) · ${resolvedUnitCode}${priorityTag}`,
        message: `${session.user.name || msg.dearClient || ''} · (${resolvedUnitCode}) ${resolvedProjectName ? `· ${resolvedProjectName}` : ''} · ${methodWord}`,
        link: '/admin/promotions',
        is_read: false,
      })
    } catch {}

    revalidatePath('/')
    revalidatePath('/account')
    revalidatePath('/admin/properties')
    revalidatePath('/admin/promotions')

    const successMsg = isPendingReviewUnit
      ? String(msg.boostPendingUnitSuccess || '').replace(
          '{ref}',
          resolvedUnitCode
        )
      : String(msg.boostRecordedSimpleSuccess || '').replace(
          '{ref}',
          resolvedUnitCode
        )

    return {
      success: true,
      boostRequestId: boostRow?.id ? String(boostRow.id) : '',
      orderRef,
      unitId: resolvedUnitId,
      unitCode: resolvedUnitCode,
      days: cleanDays,
      price: cleanAmount,
      isPendingReviewUnit,
      message: successMsg,
    }
  } catch (e) {
    console.error('createBoostRequestAction error:', e)
    return { success: false, error: msg.promoFailed }
  }
}

export async function updatePersonalInfoAction(payload: {
  name: string
  phone: string
}) {
  const { t: msg, locale, phoneMessages } = await getAccDict()
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user } = session

    const cleanName = (payload.name || '')
      .replace(/[<>]/g, '')
      .trim()
      .slice(0, 120)
    const rawFormattedPhone = formatPrimaryPhone(payload.phone)

    if (!cleanName) {
      return {
        success: false,
        error: msg.invalidNamePhone,
      }
    }

    const phoneCheck = validateInternationalE164Phone(
      rawFormattedPhone,
      undefined,
      locale,
      phoneMessages
    )

    if (!phoneCheck.valid) {
      return {
        success: false,
        error: phoneCheck.error || msg.invalidNamePhone,
      }
    }

    const formattedPhone = phoneCheck.e164

    const { data: conflictPhone } = await supabase
      .from('users')
      .select('id')
      .eq('phone', formattedPhone)
      .neq('id', user.id)
      .limit(1)

    if (conflictPhone && conflictPhone.length > 0) {
      return {
        success: false,
        error: msg.phoneConflict,
      }
    }

    const isPhoneChanged =
      String(user.phone || '').trim() !== String(formattedPhone).trim()

    const updatePayload: Record<string, any> = {
      name: cleanName,
      phone: formattedPhone,
    }
    if (isPhoneChanged) {
      updatePayload.phone_verified = false
      updatePayload.otp_code = stripPhoneOkFlag(user.otp_code)
    }

    const { error } = await supabase
      .from('users')
      .update(updatePayload)
      .eq('id', user.id)

    if (error) {
      if (isPhoneChanged) {
        const { error: fallbackErr } = await supabase
          .from('users')
          .update({
            name: cleanName,
            phone: formattedPhone,
            otp_code: stripPhoneOkFlag(user.otp_code),
          })
          .eq('id', user.id)
        if (fallbackErr) return { success: false, error: msg.updateFailed }
      } else {
        return { success: false, error: msg.updateFailed }
      }
    }

    if (isPhoneChanged) {
      await upsertUserVerificationMeta(supabase, user.id, {
        phoneVerified: false,
      })
    }

    await Promise.all([
      supabase
        .from('sell_requests')
        .update({ name: cleanName, phone: formattedPhone })
        .eq('user_id', user.id),
      supabase
        .from('buy_requests')
        .update({ name: cleanName, phone: formattedPhone })
        .eq('user_id', user.id),
    ])

    revalidatePath('/account')
    revalidatePath('/account/details')
    return {
      success: true,
      message: msg.personalSaved,
    }
  } catch {
    return { success: false, error: msg.unexpected }
  }
}

export async function updateEmailInfoAction(payload: { email: string }) {
  const { t: msg, dir } = await getAccDict()
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user: currentUser } = session

    const cleanEmail = (payload.email || '').trim().toLowerCase().slice(0, 160)
    if (!cleanEmail || !SAFE_EMAIL_REGEX.test(cleanEmail)) {
      return { success: false, error: msg.invalidEmail }
    }

    const { data: conflictCandidates } = await supabase
      .from('users')
      .select('id, email')
      .ilike('email', escapeLikePattern(cleanEmail))
      .neq('id', currentUser.id)
      .limit(5)

    const hasConflict = (conflictCandidates || []).some(
      (u: any) => String(u.email || '').trim().toLowerCase() === cleanEmail
    )

    if (hasConflict) {
      return {
        success: false,
        error: msg.emailConflict,
      }
    }

    const isEmailChanged =
      String(currentUser.email || '').trim().toLowerCase() !== cleanEmail

    const { error } = await supabase
      .from('users')
      .update({
        email: cleanEmail,
        ...(isEmailChanged ? { is_verified: false } : {}),
      })
      .eq('id', currentUser.id)

    if (error) {
      return {
        success: false,
        error: msg.updateFailed,
      }
    }

    if (isEmailChanged) {
      await upsertUserVerificationMeta(supabase, currentUser.id, {
        emailVerified: false,
      })
    }

    await Promise.all([
      supabase
        .from('sell_requests')
        .update({ email: cleanEmail })
        .eq('user_id', currentUser.id),
      supabase
        .from('buy_requests')
        .update({ email: cleanEmail })
        .eq('user_id', currentUser.id),
    ])

    const comma = dir === 'rtl' ? '،' : ','

    sendAccountEmail({
      to: cleanEmail,
      senderName: msg.emailSenderName || 'DualDealz',
      subject: msg.emailUpdatedSubject,
      html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.8; color: #0a1122;">
               <p>${msg.greetingWord} <strong>${escapeEmailHtml(currentUser.name || msg.dearClient)}</strong>${comma}</p>
               <p>${msg.emailUpdatedBody} <strong>${escapeEmailHtml(cleanEmail)}</strong>.</p>
              </div>`,
    }).catch(() => {})

    revalidatePath('/account')
    revalidatePath('/account/details')
    return {
      success: true,
      message: `${msg.emailSavedPrefix} ${cleanEmail} ✓`,
    }
  } catch {
    return { success: false, error: msg.unexpected }
  }
}

export async function requestAccountDeletionAction(payload: {
  reason?: string
}) {
  const { t: msg, oDict, dir } = await getAccDict()
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user } = session

    const cleanReason = String(payload.reason || '')
      .replace(/[<>]/g, '')
      .trim()
      .slice(0, 500)
    const siteUrl = DEFAULT_SITE_URL
    const nowIso = new Date().toISOString()

    // 1. فحص الصفقات الجارية كمشتري قبل السماح بطلب حذف الحساب
    const buyerActiveDeal = await getBuyerActiveClosingDeal(supabase, {
      buyerUserId: user.id,
    })
    if (buyerActiveDeal) {
      return {
        success: false,
        error:
          msg.buyerReqDeleteLockedByDeal ||
          msg.unitLockedByDeal ||
          msg.unexpected,
      }
    }

    // 2. فحص الصفقات الجارية كبائع
    const { data: userUnits } = await supabase
      .from('sell_requests')
      .select('id, status, project_name')
      .eq('user_id', user.id)
      .neq('status', 'deleted_by_seller')
      .neq('status', 'sold')

    const activeUserUnits = userUnits || []

    if (activeUserUnits.length > 0) {
      const hasTransferringUnit = activeUserUnits.some(
        (u: any) =>
          String(u.status || '').trim().toLowerCase() === 'transferring'
      )
      const activeUnitIds = activeUserUnits.map((u: any) => String(u.id))
      const { data: activeAcceptedDeals } = await supabase
        .from('property_offers')
        .select('id')
        .in('property_id', activeUnitIds)
        .eq('status', 'accepted')
        .limit(1)

      if (
        hasTransferringUnit ||
        (activeAcceptedDeals && activeAcceptedDeals.length > 0)
      ) {
        return {
          success: false,
          error: msg.unitLockedByDeal || msg.unexpected,
        }
      }
    }

    const unitsCount = activeUserUnits.length

    if (unitsCount > 0) {
      const allUnitIds = activeUserUnits.map((u: any) => String(u.id))

      await supabase
        .from('sell_requests')
        .update({
          previous_status: null,
          status: 'deleted_by_seller',
          submission_type: 'deleted_by_account_closure',
          is_featured: false,
          boost_tier: null,
          featured_status: 'none',
          last_seller_edit_at: nowIso,
          admin_note: msg.closedByAccountDeletionNote || '',
        })
        .in('id', allUnitIds)
        .eq('user_id', user.id)

      await closeActiveOffersOnUnitWithdrawal(
        supabase,
        allUnitIds,
        activeUserUnits[0]?.project_name || msg.unitWord,
        oDict
      )
    }

    // 3. إغلاق طلبات الشراء المفتوحة وسحب عروض الشراء المعلّقة لهذا المستخدم
    const { data: openUserLeads } = await supabase
      .from('buy_requests')
      .select('id, status')
      .eq('user_id', user.id)

    const openLeadIds = (openUserLeads || [])
      .filter(
        (l: any) =>
          !CLOSED_BUY_STATUSES.has(
            String(l.status || 'new').trim().toLowerCase()
          )
      )
      .map((l: any) => String(l.id))

    if (openLeadIds.length > 0) {
      await supabase
        .from('buy_requests')
        .update({ status: 'archived' })
        .in('id', openLeadIds)
    }

    await closeOpenBuyerOffersForUser(supabase, user.id, openLeadIds)

    await supabase
      .from('users')
      .update({
        deletion_requested: true,
        deletion_reason: cleanReason || msg.noSpecificReason,
        deletion_requested_at: nowIso,
        status: 'deletion_pending',
      })
      .eq('id', user.id)

    try {
      await supabase.from('notifications').insert({
        user_id: null,
        role: 'admin',
        title: `${msg.deletionNotifTitle}: ${user.name || msg.dearClient}`,
        message: `${msg.reasonWord}: ${cleanReason || msg.noSpecificReason} · (${unitsCount})`,
        type: 'admin_alert',
        link: '/admin/users',
        is_read: false,
      })
    } catch {}

    if (user.email) {
      sendAccountEmail({
        to: user.email,
        senderName: msg.emailSenderName || 'DualDealz',
        subject: msg.deletionEmailSubject,
        html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.9; color: #0a1122;">
                <p>${msg.deletionEmailLine1}</p>
                ${
                  unitsCount > 0
                    ? `<p>(${unitsCount}) ${msg.deletionEmailUnitsLine}</p>`
                    : ''
                }
                <p>${msg.deletionEmailLine2}</p>
                <p style="margin-top: 18px;"><a href="${siteUrl}/contact">${siteUrl}/contact</a></p>
               </div>`,
      }).catch(() => {})
    }

    revalidatePath('/')
    revalidatePath('/account')
    revalidatePath('/account/offers')
    revalidatePath('/opportunities')
    revalidatePath('/admin/users')
    revalidatePath('/admin/properties')
    revalidatePath('/admin/leads')
    revalidatePath('/admin/deals')
    revalidatePath('/admin/offers')
    return { success: true }
  } catch {
    return { success: false, error: msg.unexpected }
  }
}

export async function cancelAccountDeletionAction() {
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false }
    const { supabase, user } = session

    if (String(user.status || '').trim().toLowerCase() !== 'deletion_pending') {
      return { success: false }
    }

    await supabase
      .from('users')
      .update({
        deletion_requested: false,
        deletion_reason: null,
        deletion_requested_at: null,
        status: 'active',
      })
      .eq('id', user.id)
      .eq('status', 'deletion_pending')

    revalidatePath('/account')
    revalidatePath('/opportunities')
    revalidatePath('/admin/properties')
    return { success: true }
  } catch {
    return { success: false }
  }
}

export async function toggleSellerUnitStatusAction(payload: {
  unitId: string
  action: 'pause' | 'resume'
}) {
  const { t: msg, oDict } = await getAccDict()
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user } = session

    const unit = await verifyUnitOwnership(supabase, payload.unitId, user)
    if (!unit) return { success: false, error: msg.unitNotFound }

    const cleanSt = String(unit.status || '').trim().toLowerCase()
    const acceptedDeal = await getUnitActiveClosingDeal(
      supabase,
      String(payload.unitId)
    )

    if (
      cleanSt === 'transferring' ||
      cleanSt === 'sold' ||
      cleanSt === 'paused_by_admin' ||
      acceptedDeal
    ) {
      return {
        success: false,
        error: msg.unitLockedByDeal || msg.pauseFailed,
      }
    }

    if (payload.action === 'pause') {
      if (
        cleanSt === 'deleted_by_seller' ||
        cleanSt === 'rejected' ||
        cleanSt === 'paused_by_seller'
      ) {
        return { success: false, error: msg.pauseFailed }
      }

      const { error } = await supabase
        .from('sell_requests')
        .update({
          previous_status: unit.status,
          status: 'paused_by_seller',
          last_seller_edit_at: new Date().toISOString(),
        })
        .eq('id', payload.unitId)

      if (error) return { success: false, error: msg.pauseFailed }

      await closeActiveOffersOnUnitWithdrawal(
        supabase,
        [String(payload.unitId)],
        unit.project_name || msg.unitWord,
        oDict
      )

      try {
        await supabase.from('notifications').insert({
          user_id: null,
          role: 'admin',
          title: `⏸ ${msg.unitPausedNotifTitle}: ${unit.project_name || msg.unitWord}`,
          message: `${unit.name || ''} (${unit.area || ''})`,
          type: 'property',
          link: '/admin/properties',
          is_read: false,
        })
      } catch {}
    } else {
      if (cleanSt !== 'paused_by_seller') {
        return { success: false, error: msg.resumeFailed }
      }

      const { error } = await supabase
        .from('sell_requests')
        .update({
          status: 'pending',
          submission_type: 'resumed_by_seller',
          last_seller_edit_at: new Date().toISOString(),
          admin_note: msg.resumedAdminNote,
        })
        .eq('id', payload.unitId)

      if (error) return { success: false, error: msg.resumeFailed }

      try {
        await supabase.from('notifications').insert({
          user_id: null,
          role: 'admin',
          title: `🔄 ${msg.unitResumedNotifTitle}: ${unit.project_name || msg.unitWord}`,
          message: `${unit.name || ''} (${unit.area || ''})`,
          type: 'property',
          link: '/admin/properties',
          is_read: false,
        })
      } catch {}
    }

    revalidatePath('/')
    revalidatePath('/account')
    revalidatePath('/account/offers')
    revalidatePath('/opportunities')
    revalidatePath('/admin/properties')
    revalidatePath('/admin/deals')
    revalidatePath('/admin/offers')
    return { success: true }
  } catch {
    return { success: false, error: msg.unexpected }
  }
}

export async function deleteUnitBySellerAction(unitId: string) {
  const { t: msg, oDict } = await getAccDict()
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user } = session

    const unit = await verifyUnitOwnership(supabase, unitId, user)
    if (!unit) return { success: false, error: msg.unitNotFound }

    const cleanSt = String(unit.status || '').trim().toLowerCase()
    const acceptedDeal = await getUnitActiveClosingDeal(
      supabase,
      String(unitId)
    )

    if (cleanSt === 'transferring' || cleanSt === 'sold' || acceptedDeal) {
      return {
        success: false,
        error: msg.unitLockedByDeal || msg.deleteFailed,
      }
    }

    const nowIso = new Date().toISOString()
    const noteText = `${msg.deletedBySellerNote} ${new Date().toLocaleDateString('en-GB')}`

    const { error } = await supabase
      .from('sell_requests')
      .update({
        previous_status: unit?.status || 'pending',
        status: 'deleted_by_seller',
        submission_type: 'deleted_by_seller',
        last_seller_edit_at: nowIso,
        admin_note: noteText,
      })
      .eq('id', unitId)

    if (error) {
      const { error: fallbackErr } = await supabase
        .from('sell_requests')
        .update({
          status: 'deleted_by_seller',
          admin_note: noteText,
        })
        .eq('id', unitId)

      if (fallbackErr) {
        return { success: false, error: msg.deleteFailed }
      }
    }

    await closeActiveOffersOnUnitWithdrawal(
      supabase,
      [String(unitId)],
      unit?.project_name || msg.unitWord,
      oDict
    )

    try {
      await supabase.from('notifications').insert({
        user_id: null,
        role: 'admin',
        title: `🗑 ${msg.unitDeletedNotifTitle}: ${unit?.project_name || msg.unitWord}`,
        message: `${unit?.name || ''} (${unit?.area || '—'})`,
        type: 'property',
        link: `/admin/properties?tab=deleted&unitId=${unitId}`,
        is_read: false,
      })
    } catch {}

    revalidatePath('/')
    revalidatePath('/account')
    revalidatePath('/account/offers')
    revalidatePath('/opportunities')
    revalidatePath('/admin/properties')
    revalidatePath('/admin/deals')
    revalidatePath('/admin/offers')
    return { success: true }
  } catch {
    return { success: false, error: msg.deleteFailed }
  }
}

export async function saveUnitDocumentAction(payload: {
  unitId: string
  docKey: 'contract' | 'receipts' | 'statement' | 'passport' | 'national_id'
  fileUrl: string
  fileName: string
}) {
  const { t: msg } = await getAccDict()
  try {
    if (!ALLOWED_DOC_KEYS.has(payload.docKey)) {
      return { success: false, error: msg.docSaveFailed }
    }

    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user } = session

    const unit = await verifyUnitOwnership(supabase, payload.unitId, user)
    if (!unit) return { success: false, error: msg.unitNotFound }

    const currentDocs =
      unit.documents && typeof unit.documents === 'object'
        ? { ...unit.documents }
        : {}

    const normalizedKey =
      payload.docKey === 'national_id' ? 'passport' : payload.docKey

    const cleanRole = String(user.role || 'user').trim().toLowerCase()
    const isStaff =
      cleanRole === 'owner' ||
      cleanRole === 'admin' ||
      cleanRole === 'moderator' ||
      cleanRole === 'sales'

    const existingDocUrl = String(
      currentDocs[normalizedKey]?.url ||
        (normalizedKey === 'passport' ? currentDocs.national_id?.url : '') ||
        ''
    )

    const rawFileUrl = String(payload.fileUrl || '').trim()
    const safeFileUrl = rawFileUrl
      ? await sanitizeAllowedDocumentUrl(rawFileUrl, {
          userId: String(user.id),
          unitId: String(payload.unitId),
          isStaff,
          prevUrl: existingDocUrl,
        })
      : ''

    if (rawFileUrl && !safeFileUrl) {
      return { success: false, error: msg.docSaveFailed }
    }

    if (!safeFileUrl) {
      delete currentDocs[normalizedKey]
      if (normalizedKey === 'passport') delete currentDocs.national_id
    } else {
      const safeFileName = String(payload.fileName || normalizedKey)
        .replace(/[<>]/g, '')
        .trim()
        .slice(0, 180)
      currentDocs[normalizedKey] = {
        url: safeFileUrl,
        name: safeFileName,
        uploaded_at: new Date().toLocaleDateString('en-GB'),
        status: 'pending_review',
      }
      if (normalizedKey === 'passport') delete currentDocs.national_id
    }

    const uploadedCount = (
      ['contract', 'receipts', 'statement', 'passport'] as const
    ).filter((k) => Boolean(currentDocs[k]?.url)).length

    const rawImages = Array.isArray(unit.images)
      ? unit.images
      : Array.isArray(currentDocs.__unit_meta?.images)
        ? currentDocs.__unit_meta.images
        : []
    const hasPhotos = rawImages.filter(Boolean).length > 0
    const isNowFullyReady = uploadedCount === 4 && hasPhotos

    currentDocs.__unit_meta = {
      ...(currentDocs.__unit_meta || {}),
      ready_for_admin_review: isNowFullyReady,
    }

    const updateFields: Record<string, any> = {
      documents: currentDocs,
    }

    if (!isNowFullyReady && !currentDocs.__unit_meta?.whatsapp_docs_verified) {
      updateFields.docs_verified = false
    }

    if (
      isNowFullyReady &&
      (unit.status === 'draft_unverified' ||
        unit.submission_type === 'draft' ||
        unit.submission_type === 'incomplete_media')
    ) {
      updateFields.status = 'pending'
      updateFields.submission_type = 'new'
    }

    const { error } = await supabase
      .from('sell_requests')
      .update(updateFields)
      .eq('id', payload.unitId)

    if (error) {
      await supabase
        .from('sell_requests')
        .update({ documents: currentDocs })
        .eq('id', payload.unitId)
    }

    if (safeFileUrl) {
      try {
        await supabase.from('notifications').insert({
          user_id: null,
          role: 'admin',
          title: isNowFullyReady
            ? `✅ ${msg.allDocsReadyNotifTitle || msg.docUploadedNotifTitle} (${uploadedCount}/4): ${unit.project_name || msg.unitWord}`
            : `📄 ${msg.docUploadedNotifTitle} (${uploadedCount}/4): ${unit.project_name || msg.unitWord}`,
          message: `${unit.name || ''}`,
          type: 'property',
          link: `/admin/properties?unitId=${payload.unitId}`,
          is_read: false,
        })
      } catch {}
    }

    revalidatePath('/account')
    revalidatePath('/account/documents')
    revalidatePath('/admin/properties')
    return {
      success: true,
      documents: currentDocs,
      isNowFullyReady,
    }
  } catch {
    return { success: false, error: msg.docSaveFailed }
  }
}

export async function deleteUnitDocumentAction(payload: {
  unitId: string
  docKey: 'contract' | 'receipts' | 'statement' | 'passport' | 'national_id'
}) {
  return saveUnitDocumentAction({
    unitId: payload.unitId,
    docKey: payload.docKey,
    fileUrl: '',
    fileName: '',
  })
}

export async function updateBuyerPreferencesAction(payload: {
  buyRequestId?: string
  available_cash: number
  max_installment: number
  payment_plan: string
  budget: number
  unit_types: string[]
  min_rooms: number
  delivery_status: string
  preferred_areas: string[]
  notify_exact_match: boolean
  notify_featured: boolean
}) {
  const { t: msg, formsDict, dir } = await getAccDict()
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user } = session

    const safeCash = Math.max(0, Number(payload.available_cash) || 0)
    const safeInst = Math.max(0, Number(payload.max_installment) || 0)
    const safeBudget = Math.max(safeCash, Number(payload.budget) || 0)
    const safeRooms = Math.max(
      0,
      Math.min(20, Math.round(Number(payload.min_rooms) || 0))
    )
    const nowIso = new Date().toISOString()

    const updateData = {
      country: 'GE',
      country_code: 'GE',
      currency_code: 'USD',
      target_category: 'exit',
      available_cash: safeCash,
      max_installment: safeInst,
      payment_plan: String(payload.payment_plan || msg.defaultMonthly).slice(
        0,
        60
      ),
      budget: safeBudget,
      unit_types: Array.isArray(payload.unit_types)
        ? payload.unit_types
            .map((t) => String(t || '').trim().slice(0, 60))
            .filter(Boolean)
            .slice(0, 20)
        : [],
      min_rooms: safeRooms,
      delivery_status: String(
        payload.delivery_status || msg.defaultReady
      ).slice(0, 60),
      preferred_areas: Array.isArray(payload.preferred_areas)
        ? payload.preferred_areas
            .map((a) => String(a || '').trim().slice(0, 120))
            .filter(Boolean)
            .slice(0, 25)
        : [],
      notify_exact_match: Boolean(payload.notify_exact_match),
      notify_featured: Boolean(payload.notify_featured),
    }

    let resolvedLeadId: string | null = null
    let olderDuplicateIds: string[] = []

    if (payload.buyRequestId) {
      const cleanReqId = String(payload.buyRequestId).trim()
      if (!UUID_REGEX.test(cleanReqId)) {
        return { success: false, error: msg.sessionExpired }
      }

      const { data: targetLead } = await supabase
        .from('buy_requests')
        .select('id, user_id, email, phone, status')
        .eq('id', cleanReqId)
        .maybeSingle()

      if (!targetLead) {
        return { success: false, error: msg.sessionExpired }
      }

      const isLeadOwner = targetLead.user_id
        ? targetLead.user_id === user.id
        : (Boolean(user.is_verified) &&
            user.email &&
            targetLead.email &&
            String(targetLead.email).trim().toLowerCase() ===
              String(user.email).trim().toLowerCase()) ||
          (isUserPhoneVerified(user) &&
            user.phone &&
            targetLead.phone &&
            String(targetLead.phone).trim() === String(user.phone).trim())

      if (!isLeadOwner) {
        return { success: false, error: msg.sessionExpired }
      }

      const targetStatus = String(targetLead.status || 'new')
        .trim()
        .toLowerCase()
      if (!CLOSED_BUY_STATUSES.has(targetStatus)) {
        resolvedLeadId = String(targetLead.id)
      }
    }

    if (!resolvedLeadId) {
      const { data: existingLeads } = await supabase
        .from('buy_requests')
        .select('id, status, preferred_areas, payment_plan, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(10)

      const activeGeneralLeads = (existingLeads || []).filter((l: any) => {
        const st = String(l.status || 'new').trim().toLowerCase()
        return !CLOSED_BUY_STATUSES.has(st) && !isLegacyPureUnitInquiry(l)
      })

      if (activeGeneralLeads.length > 0) {
        resolvedLeadId = String(activeGeneralLeads[0].id)
        olderDuplicateIds = activeGeneralLeads
          .slice(1)
          .map((l: any) => String(l.id))
      }
    }

    let finalLeadId = resolvedLeadId || ''
    const wasUpdated = Boolean(resolvedLeadId)

    if (resolvedLeadId) {
      const { error: updErr } = await supabase
        .from('buy_requests')
        .update({ ...updateData, user_id: user.id, updated_at: nowIso })
        .eq('id', resolvedLeadId)

      if (updErr) {
        const { error: retryNoUpdatedAt } = await supabase
          .from('buy_requests')
          .update({ ...updateData, user_id: user.id })
          .eq('id', resolvedLeadId)

        if (retryNoUpdatedAt) {
          const {
            currency_code: _c,
            target_category: _tc,
            notify_exact_match: _ne,
            notify_featured: _nf,
            ...coreBuyData
          } = updateData
          await supabase
            .from('buy_requests')
            .update({ ...coreBuyData, user_id: user.id })
            .eq('id', resolvedLeadId)
        }
      }

      if (olderDuplicateIds.length > 0) {
        try {
          await supabase
            .from('buy_requests')
            .update({ status: 'archived' })
            .in('id', olderDuplicateIds)
        } catch {}
      }
    } else {
      let { data: inserted, error: insErr } = await supabase
        .from('buy_requests')
        .insert({
          ...updateData,
          user_id: user.id,
          name: user.name || msg.buyerWord,
          phone: user.phone || '',
          email: user.email || '',
          status: 'new',
        })
        .select('id')
        .maybeSingle()

      if (insErr) {
        const {
          currency_code: _c,
          target_category: _tc,
          notify_exact_match: _ne,
          notify_featured: _nf,
          ...coreBuyData
        } = updateData
        const retry = await supabase
          .from('buy_requests')
          .insert({
            ...coreBuyData,
            user_id: user.id,
            name: user.name || msg.buyerWord,
            phone: user.phone || '',
            email: user.email || '',
            status: 'new',
          })
          .select('id')
          .maybeSingle()
        inserted = retry.data
      }

      if (inserted?.id) {
        finalLeadId = String(inserted.id)
      }
    }

    const cashFormatted = Number(safeCash || safeBudget || 0).toLocaleString(
      'en-US'
    )
    const listSep = dir === 'rtl' ? '، ' : ', '
    const areasSummary = updateData.preferred_areas.slice(0, 3).join(listSep)

    try {
      await supabase.from('notifications').insert({
        user_id: null,
        role: 'admin',
        title: `${wasUpdated ? formsDict.updatedBuyRequestAdminTitle : formsDict.newBuyRequestAdminTitle} (GE): ${user.name || msg.buyerWord}`,
        message: `$${cashFormatted}${areasSummary ? ` · ${areasSummary}` : ''}`,
        type: 'lead',
        link: `/admin/leads${finalLeadId ? `?leadId=${finalLeadId}` : ''}`,
        is_read: false,
      })
    } catch {}

    revalidatePath('/account')
    revalidatePath('/account/offers')
    revalidatePath('/admin/leads')
    revalidatePath('/admin', 'layout')
    return { success: true }
  } catch {
    return { success: false, error: msg.prefSaveFailed }
  }
}

export async function deleteBuyerRequestAction(buyRequestId?: string) {
  const { t: msg } = await getAccDict()
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user } = session

    let targetLead: any = null

    if (buyRequestId && UUID_REGEX.test(String(buyRequestId).trim())) {
      const { data } = await supabase
        .from('buy_requests')
        .select('id, user_id, email, phone, status, available_cash, budget')
        .eq('id', String(buyRequestId).trim())
        .maybeSingle()

      if (data) {
        const isOwner = data.user_id
          ? String(data.user_id) === String(user.id)
          : (Boolean(user.is_verified) &&
              user.email &&
              data.email &&
              String(data.email).trim().toLowerCase() ===
                String(user.email).trim().toLowerCase()) ||
            (isUserPhoneVerified(user) &&
              user.phone &&
              data.phone &&
              String(data.phone).trim() === String(user.phone).trim())

        if (isOwner) targetLead = data
      }
    }

    if (!targetLead) {
      const { data: userLeads } = await supabase
        .from('buy_requests')
        .select(
          'id, user_id, status, available_cash, budget, preferred_areas, payment_plan'
        )
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(10)

      targetLead =
        (userLeads || []).find((l: any) => {
          const st = String(l.status || 'new').trim().toLowerCase()
          return !CLOSED_BUY_STATUSES.has(st) && !isLegacyPureUnitInquiry(l)
        }) || null
    }

    if (!targetLead) {
      return { success: true, message: msg.buyerReqCancelledSuccess }
    }

    const activeDeal = await getBuyerActiveClosingDeal(supabase, {
      buyerUserId: user.id,
      leadId: String(targetLead.id),
    })

    if (activeDeal) {
      return {
        success: false,
        error: msg.buyerReqDeleteLockedByDeal || msg.buyerReqDeleteFailed,
      }
    }

    await closeOpenBuyerOffersForUser(supabase, user.id, [
      String(targetLead.id),
    ])

    const { error: archErr } = await supabase
      .from('buy_requests')
      .update({ status: 'archived' })
      .eq('id', targetLead.id)

    if (archErr) {
      return { success: false, error: msg.buyerReqDeleteFailed }
    }

    try {
      await supabase
        .from('buy_requests')
        .update({ status: 'archived' })
        .eq('user_id', user.id)
        .not(
          'status',
          'in',
          '("closed","archived","completed","sold","purchased")'
        )
    } catch {}

    const cashFormatted = Number(
      targetLead.available_cash || targetLead.budget || 0
    ).toLocaleString('en-US')

    try {
      await supabase.from('notifications').insert({
        user_id: null,
        role: 'admin',
        title: `🗑 ${msg.buyerReqCancelledNotifTitle}: ${user.name || msg.buyerWord}`,
        message: `$${cashFormatted}`,
        type: 'lead',
        link: `/admin/leads?leadId=${targetLead.id}`,
        is_read: false,
      })
    } catch {}

    revalidatePath('/account')
    revalidatePath('/account/offers')
    revalidatePath('/admin/leads')
    revalidatePath('/admin/offers')
    revalidatePath('/admin/properties')
    revalidatePath('/admin', 'layout')

    return {
      success: true,
      message: msg.buyerReqCancelledSuccess,
    }
  } catch {
    return { success: false, error: msg.buyerReqDeleteFailed }
  }
}

export async function requestUnitPromotionAction(payload: {
  unitId: string
  days: number
  price: number
  tier?: 'SUPER VIP' | 'VIP+'
  paymentMethod?: 'card' | 'bank'
}) {
  const { t: msg } = await getAccDict()
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user } = session

    const unit = await verifyUnitOwnership(supabase, payload.unitId, user)
    if (!unit) return { success: false, error: msg.unitNotFound }

    if (!isUnitBoostEligible(unit)) {
      return {
        success: false,
        error: msg.boostCompleteUnitFirstError || msg.promoFailed,
      }
    }

    const res = await createBoostRequestAction({
      unitId: payload.unitId,
      unitCode: unit.code || undefined,
      amountGel: payload.price,
      durationDays: payload.days,
      packageTier: payload.tier || (payload.price < 10 ? 'VIP+' : 'SUPER VIP'),
      paymentMethod: payload.paymentMethod || 'bank',
    })

    if (!res.success) {
      return { success: false, error: res.error || msg.promoFailed }
    }

    return {
      success: true,
      fawryCode: res.unitCode || res.orderRef || '',
      days: res.days ?? payload.days,
      price: res.price ?? payload.price,
      isPendingReviewUnit: res.isPendingReviewUnit,
      message: res.message,
    }
  } catch {
    return { success: false, error: msg.promoFailed }
  }
}

export async function cancelUnitPromotionBySellerAction(unitId: string) {
  const { t: msg } = await getAccDict()
  try {
    const session = await getVerifiedSessionUser()
    if (!session) return { success: false, error: msg.sessionExpired }
    const { supabase, user } = session

    const unit = await verifyUnitOwnership(supabase, unitId, user)
    if (!unit) return { success: false, error: msg.unitNotFound }

    const wasActive = Boolean(unit.is_featured)
    const unitCode = getUnifiedUnitCode(String(unit.id), unit.code)

    const { error } = await supabase
      .from('sell_requests')
      .update({
        is_featured: false,
        boost_tier: null,
        featured_status: 'none',
        featured_fawry_code: null,
        featured_days: 0,
        featured_price: 0,
        featured_until: null,
      })
      .eq('id', unitId)

    if (error) return { success: false, error: msg.cancelPromoFailed }

    try {
      await supabase
        .from('boost_requests')
        .update({ status: 'rejected' })
        .eq('unit_id', unitId)
        .in('status', ['pending_admin_approval', 'awaiting_payment'])

      await supabase.from('notifications').insert({
        user_id: null,
        role: 'admin',
        title: wasActive
          ? `⏹ ${msg.promoStoppedNotifTitle} (${unitCode})`
          : `✕ ${msg.promoCancelledNotifTitle} (${unitCode})`,
        message: `${unit.name || ''} (${unit.project_name || ''})`,
        type: 'property',
        link: '/admin/promotions',
        is_read: false,
      })
    } catch {}

    revalidatePath('/')
    revalidatePath('/account')
    revalidatePath('/opportunities')
    revalidatePath('/admin/properties')
    revalidatePath('/admin/promotions')
    return { success: true }
  } catch {
    return { success: false, error: msg.unexpected }
  }
}

export async function getAuthorizedUnitDocumentsAction(
  requestedUnitId?: string | null
) {
  try {
    const session = await getVerifiedSessionUser()
    if (!session) {
      return {
        isLoggedIn: false,
        authorized: false,
        unitId: null,
        projectName: null,
        documents: {},
        unitsList: [],
      }
    }

    const { supabase, user } = session

    const { data: userUnits } = await supabase
      .from('sell_requests')
      .select('id, code, project_name, area, documents, user_id, status')
      .eq('user_id', user.id)
      .neq('status', 'deleted_by_seller')
      .order('created_at', { ascending: false })

    const unitsList = (userUnits || []).map((u: any) => ({
      id: String(u.id),
      code: u.code || null,
      project_name: u.project_name || '',
      area: u.area || '',
    }))

    let targetUnit: any = null

    if (requestedUnitId) {
      const verified = await verifyUnitOwnership(
        supabase,
        requestedUnitId,
        user
      )
      if (!verified) {
        return {
          isLoggedIn: true,
          authorized: false,
          unitId: null,
          projectName: null,
          documents: {},
          unitsList,
        }
      }
      targetUnit = verified
    } else {
      targetUnit = userUnits?.[0] || null
    }

    if (!targetUnit) {
      return {
        isLoggedIn: true,
        authorized: true,
        unitId: null,
        projectName: null,
        documents: {},
        unitsList,
      }
    }

    const rawDocs =
      targetUnit.documents && typeof targetUnit.documents === 'object'
        ? { ...targetUnit.documents }
        : {}

    delete rawDocs.__unit_meta
    if (rawDocs.national_id && !rawDocs.passport) {
      rawDocs.passport = rawDocs.national_id
      delete rawDocs.national_id
    }

    return {
      isLoggedIn: true,
      authorized: true,
      unitId: String(targetUnit.id),
      projectName: targetUnit.project_name || null,
      documents: rawDocs,
      unitsList,
    }
  } catch {
    return {
      isLoggedIn: false,
      authorized: false,
      unitId: null,
      projectName: null,
      documents: {},
      unitsList: [],
    }
  }
}