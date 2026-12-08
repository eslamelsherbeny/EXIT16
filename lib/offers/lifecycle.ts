import { sendEmail } from '@/lib/services/mail'
import type { LocaleCode } from '@/lib/i18n/config'
import { getI18nForLocale } from '@/lib/i18n/server-dictionary'
import {
  DEFAULT_FALLBACK_LOCALE,
  resolveUserPreferredLocale,
} from '@/lib/i18n/user-locale'

export const AUTO_PUBLISH_MATCH_THRESHOLD = 80
export const MAX_ACTIVE_BUYER_OFFERS = 3
export const DEFAULT_SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || 'https://dualdealz.com'

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const PENDING_ADMIN_COMPAT_TAG = '__PENDING_ADMIN_VERIFICATION__'

export const REOPENED_PROMPT_TAG = '__REOPENED_PROMPT__'
export const PRIORITY_RETURNED_TAG = '__PRIORITY_FROM_BACKUP__'
export const ADMIN_SYNCED_PRICE_TAG = '__ADMIN_SYNCED_PRICE__'
export const BUYER_HIDDEN_TAG = '__BUYER_HIDDEN__'
export const SELLER_DELAYED_UNAVAILABLE_TAG = '__SELLER_UNAVAILABLE_NOW__'
export const BUYER_PAUSED_FOR_DEAL_TAG = '__PAUSED_FOR_ACTIVE_DEAL__'

const CLOSED_OR_UNAVAILABLE_UNIT_STATUSES = new Set([
  'sold',
  'deleted_by_seller',
  'paused_by_seller',
  'paused_by_admin',
  'paused_deletion',
  'rejected',
  'draft_unverified',
])

const ACTIVE_MARKET_UNIT_STATUSES = new Set([
  'active',
  'approved',
  'published',
  'offer_received',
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

function escapeEmailHtmlText(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// يسمح فقط بوسم <strong> المستخدم في قوالب الإيميل الداخلية ويمنع أي وسوم خطيرة
function sanitizeEmailBodyLine(raw: string): string {
  const escaped = escapeEmailHtmlText(raw)
  return escaped
    .replace(/&lt;strong&gt;/gi, '<strong>')
    .replace(/&lt;\/strong&gt;/gi, '</strong>')
}

function sanitizeCtaUrl(rawUrl: string): string {
  try {
    const parsed = new URL(String(rawUrl || '').trim())
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString()
    }
  } catch {}
  return DEFAULT_SITE_URL
}

function extractUniqueStrings(rows: any[], key: string): string[] {
  const set = new Set<string>()
  for (const row of rows || []) {
    const raw = row?.[key]
    if (raw !== null && raw !== undefined) {
      const val = String(raw).trim()
      if (val) set.add(val)
    }
  }
  return Array.from(set)
}

function buildBuyerOwnerFilter(
  buyerUserId?: string | null,
  leadId?: string | null
): string | null {
  const parts: string[] = []
  const cleanUserId = String(buyerUserId || '').trim()
  const cleanLeadId = String(leadId || '').trim()
  if (cleanUserId && UUID_REGEX.test(cleanUserId)) {
    parts.push(`buyer_user_id.eq.${cleanUserId}`)
  }
  if (cleanLeadId && UUID_REGEX.test(cleanLeadId)) {
    parts.push(`lead_id.eq.${cleanLeadId}`)
  }
  return parts.length > 0 ? parts.join(',') : null
}

function getOffersDictForLocale(targetLocale?: string | null) {
  const { dict, locale, dir } = getI18nForLocale(targetLocale)
  const oDict = ((dict.accountPages as Record<string, any>)?.offers ||
    {}) as Record<string, string>
  return { oDict, dict, locale, dir }
}

export async function sendOfferTransactionalEmail({
  to,
  subject,
  heading,
  bodyLines,
  ctaText,
  ctaUrl,
  dir = 'ltr',
  replyTo = 'info@dualdealz.com',
}: {
  to?: string | null
  subject: string
  heading: string
  bodyLines: string[]
  ctaText: string
  ctaUrl: string
  dir?: 'rtl' | 'ltr'
  replyTo?: string | null
}) {
  const cleanTo = String(to || '').trim()
  if (!cleanTo || !cleanTo.includes('@') || cleanTo.endsWith('@aqarexit.ge')) {
    return false
  }

  const safeDir = dir === 'rtl' ? 'rtl' : 'ltr'
  const safeHeading = escapeEmailHtmlText(heading)
  const safeCtaText = escapeEmailHtmlText(ctaText)
  const safeCtaUrl = escapeEmailHtmlText(sanitizeCtaUrl(ctaUrl))
  const safeLinesHtml = (bodyLines || [])
    .filter((line) => Boolean(String(line || '').trim()))
    .map((line) => `<p style="margin: 10px 0;">${sanitizeEmailBodyLine(line)}</p>`)
    .join('')

  const htmlBody = `
    <div dir="${safeDir}" style="font-family: Arial, sans-serif; max-width: 580px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 16px; overflow: hidden; background: #ffffff; color: #0a1122;">
      <div style="background: #0a1122; padding: 18px 24px; color: #ffffff; font-weight: bold; font-size: 16px;">
        DualDealz
      </div>
      <div style="padding: 24px; line-height: 1.8; font-size: 14px;">
        <h2 style="margin-top: 0; color: #007a5a; font-size: 18px;">${safeHeading}</h2>
        ${safeLinesHtml}
        <div style="margin-top: 24px; text-align: center;">
          <a href="${safeCtaUrl}" style="display: inline-block; background: #007a5a; color: #ffffff; text-decoration: none; font-weight: bold; padding: 12px 28px; border-radius: 10px; font-size: 14px;">
            ${safeCtaText}
          </a>
        </div>
      </div>
    </div>
  `

  return sendEmail({
    to: cleanTo,
    subject,
    html: htmlBody,
    senderName: 'DualDealz',
    replyTo,
  })
}

export async function resolveSellerEmail(
  supabase: any,
  unit: any
): Promise<{ email: string | null; name: string; locale: LocaleCode }> {
  let resolvedEmail: string | null = unit?.email
    ? String(unit.email).trim()
    : null
  let resolvedName: string = unit?.name || ''

  if (unit?.user_id) {
    const { data: sellerProfile } = await supabase
      .from('users')
      .select('email, name')
      .eq('id', unit.user_id)
      .maybeSingle()

    if (sellerProfile?.email) {
      resolvedEmail = String(sellerProfile.email).trim()
    }
    if (sellerProfile?.name) {
      resolvedName = sellerProfile.name
    }
  }

  const locale = await resolveUserPreferredLocale(supabase, {
    userId: unit?.user_id || null,
    email: resolvedEmail,
    fallbackLocale: DEFAULT_FALLBACK_LOCALE,
  })

  return {
    email: resolvedEmail,
    name: resolvedName,
    locale,
  }
}

export async function resolveBuyerEmail(
  supabase: any,
  offer: any
): Promise<{ email: string | null; name: string; locale: LocaleCode }> {
  let resolvedEmail: string | null = null
  let resolvedName: string = offer?.buyer_name || ''
  let resolvedUserId: string | null = offer?.buyer_user_id || null

  if (offer?.buyer_user_id) {
    const { data: buyerProfile } = await supabase
      .from('users')
      .select('email, name')
      .eq('id', offer.buyer_user_id)
      .maybeSingle()

    if (buyerProfile?.email) {
      resolvedEmail = String(buyerProfile.email).trim()
      resolvedName = buyerProfile.name || resolvedName
    }
  }

  if (!resolvedEmail && offer?.lead_id) {
    const { data: leadRow } = await supabase
      .from('buy_requests')
      .select('email, name, user_id')
      .eq('id', offer.lead_id)
      .maybeSingle()

    if (leadRow?.email) {
      resolvedEmail = String(leadRow.email).trim()
      resolvedName = leadRow.name || resolvedName
    }
    if (!resolvedUserId && leadRow?.user_id) {
      resolvedUserId = String(leadRow.user_id)
    }
  }

  const locale = await resolveUserPreferredLocale(supabase, {
    userId: resolvedUserId,
    email: resolvedEmail,
    fallbackLocale: DEFAULT_FALLBACK_LOCALE,
  })

  return {
    email: resolvedEmail,
    name: resolvedName,
    locale,
  }
}

/**
 * فحص وجود صفقة جارية حالياً (غير مباعة) على وحدة محددة
 */
export async function getUnitActiveClosingDeal(
  supabase: any,
  propertyId: string,
  excludeOfferId?: string | null
) {
  if (!propertyId) return null

  const { data: acceptedOffers } = await supabase
    .from('property_offers')
    .select('id, property_id, buyer_user_id, lead_id, offered_cash, status')
    .eq('property_id', propertyId)
    .eq('status', 'accepted')

  const candidates = (acceptedOffers || []).filter(
    (o: any) => !excludeOfferId || String(o.id) !== String(excludeOfferId)
  )
  if (candidates.length === 0) return null

  const { data: unitRow } = await supabase
    .from('sell_requests')
    .select('id, status')
    .eq('id', propertyId)
    .maybeSingle()

  const uSt = String(unitRow?.status || '').trim().toLowerCase()
  if (!unitRow || uSt === 'sold' || uSt === 'deleted_by_seller') {
    return null
  }

  return candidates[0]
}

/**
 * فحص ما إذا كان المشتري لديه صفقة جارية حالياً (قيد التنازل — ليست مباعة)
 * يمنع تعليق المشتري الذي اشترى سابقاً (sold) ويحمي من الصفقات المزدوجة المتزامنة
 */
export async function getBuyerActiveClosingDeal(
  supabase: any,
  params: {
    buyerUserId?: string | null
    leadId?: string | null
    excludeOfferId?: string | null
    excludePropertyId?: string | null
  }
) {
  const orFilter = buildBuyerOwnerFilter(params.buyerUserId, params.leadId)
  if (!orFilter) return null

  const { data: acceptedOffers } = await supabase
    .from('property_offers')
    .select('id, property_id, buyer_user_id, lead_id, status')
    .or(orFilter)
    .eq('status', 'accepted')

  const candidates = (acceptedOffers || []).filter((o: any) => {
    if (
      params.excludeOfferId &&
      String(o.id) === String(params.excludeOfferId)
    ) {
      return false
    }
    if (
      params.excludePropertyId &&
      String(o.property_id) === String(params.excludePropertyId)
    ) {
      return false
    }
    return true
  })

  if (candidates.length === 0) return null

  const propIds = extractUniqueStrings(candidates, 'property_id')
  if (propIds.length === 0) return null

  const { data: propRows } = await supabase
    .from('sell_requests')
    .select('id, status')
    .in('id', propIds)

  const propStatusMap = new Map<string, string>(
    (propRows || []).map((p: any) => [
      String(p.id),
      String(p.status || '').trim().toLowerCase(),
    ])
  )

  return (
    candidates.find((o: any) => {
      const st = propStatusMap.get(String(o.property_id))
      return Boolean(st) && st !== 'sold' && st !== 'deleted_by_seller'
    }) || null
  )
}

/**
 * جلب مجموعات الوحدات والمشترين الموجودين حالياً داخل صفقة جارية (غير مباعة) دفعة واحدة
 */
export async function getActiveClosingDealSets(supabase: any): Promise<{
  activeDealUnitIds: Set<string>
  activeDealBuyerUserIds: Set<string>
  activeDealLeadIds: Set<string>
}> {
  const activeDealUnitIds = new Set<string>()
  const activeDealBuyerUserIds = new Set<string>()
  const activeDealLeadIds = new Set<string>()

  const { data: acceptedOffers } = await supabase
    .from('property_offers')
    .select('id, property_id, buyer_user_id, lead_id')
    .eq('status', 'accepted')

  if (!acceptedOffers || acceptedOffers.length === 0) {
    return { activeDealUnitIds, activeDealBuyerUserIds, activeDealLeadIds }
  }

  const propIds = extractUniqueStrings(acceptedOffers, 'property_id')
  if (propIds.length === 0) {
    return { activeDealUnitIds, activeDealBuyerUserIds, activeDealLeadIds }
  }

  const { data: propRows } = await supabase
    .from('sell_requests')
    .select('id, status')
    .in('id', propIds)

  const activePropSet = new Set<string>(
    (propRows || [])
      .filter((p: any) => {
        const st = String(p.status || '').trim().toLowerCase()
        return st !== 'sold' && st !== 'deleted_by_seller'
      })
      .map((p: any) => String(p.id))
  )

  for (const o of acceptedOffers) {
    const pid = String(o.property_id || '')
    if (!activePropSet.has(pid)) continue
    activeDealUnitIds.add(pid)
    if (o.buyer_user_id) activeDealBuyerUserIds.add(String(o.buyer_user_id))
    if (o.lead_id) activeDealLeadIds.add(String(o.lead_id))
  }

  return { activeDealUnitIds, activeDealBuyerUserIds, activeDealLeadIds }
}

/**
 * حساب عدد عروض الشراء النشطة الحقيقية للمشتري فقط على الوحدات المتاحة حالياً في السوق
 * يمنع تعليق رصيد الـ 3 عروض بسبب وحدات مباعة أو محذوفة أو موقوفة
 */
export async function countBuyerRealActiveOffers(
  supabase: any,
  params: {
    buyerUserId?: string | null
    leadId?: string | null
    excludePropertyId?: string | null
  }
): Promise<number> {
  const orFilter = buildBuyerOwnerFilter(params.buyerUserId, params.leadId)
  if (!orFilter) return 0

  const { data: rawOffers } = await supabase
    .from('property_offers')
    .select('id, property_id, status, initiated_by, diff_reasons')
    .or(orFilter)
    .in('status', [
      'pending_admin',
      'pending_seller',
      'counter_offered',
      'recommended',
    ])

  const activeCandidates = (rawOffers || []).filter((o: any) => {
    if (
      params.excludePropertyId &&
      String(o.property_id) === String(params.excludePropertyId)
    ) {
      return false
    }
    if (o.status !== 'recommended') return true
    const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
    return (
      o.initiated_by === 'buyer' || diffs.includes(PENDING_ADMIN_COMPAT_TAG)
    )
  })

  if (activeCandidates.length === 0) return 0

  const propIds = extractUniqueStrings(activeCandidates, 'property_id')
  if (propIds.length === 0) return 0

  const { data: propRows } = await supabase
    .from('sell_requests')
    .select('id, status')
    .in('id', propIds)

  const liveUnitIds = new Set<string>(
    (propRows || [])
      .filter((p: any) =>
        ACTIVE_MARKET_UNIT_STATUSES.has(
          String(p.status || '').trim().toLowerCase()
        )
      )
      .map((p: any) => String(p.id))
  )

  return activeCandidates.filter((o: any) =>
    liveUnitIds.has(String(o.property_id))
  ).length
}

/**
 * مزامنة حالة الوحدة بعد إلغاء أو سحب عرض: تعود إلى active إذا لم تتبقَ عروض نشطة عند البائع
 */
export async function syncUnitOfferStatusAfterOfferChange(
  supabase: any,
  propertyId?: string | null
) {
  const cleanId = String(propertyId || '').trim()
  if (!cleanId) return
  const { data: remainingOffers } = await supabase
    .from('property_offers')
    .select('id')
    .eq('property_id', cleanId)
    .in('status', ['pending_seller', 'counter_offered', 'accepted'])
    .limit(1)

  if (!remainingOffers || remainingOffers.length === 0) {
    await supabase
      .from('sell_requests')
      .update({ status: 'active' })
      .eq('id', cleanId)
      .eq('status', 'offer_received')
  }
}

/**
 * تجميد عروض المشتري الأخرى مؤقتاً بمجرد قبول صفقة له (شامل عروض وضع التوافق وقائمة الانتظار المفتوحة)
 */
export async function freezeBuyerOtherPendingOffers(
  supabase: any,
  acceptedOffer: any
) {
  const orFilter = buildBuyerOwnerFilter(
    acceptedOffer?.buyer_user_id,
    acceptedOffer?.lead_id
  )
  if (!orFilter) return

  try {
    const { data: rawOtherOffers } = await supabase
      .from('property_offers')
      .select('id, property_id, status, initiated_by, diff_reasons')
      .or(orFilter)
      .neq('id', acceptedOffer.id)
      .in('status', [
        'pending_admin',
        'pending_seller',
        'counter_offered',
        'unit_locked',
        'recommended',
      ])

    const otherOffers = (rawOtherOffers || []).filter((o: any) => {
      if (o.status !== 'recommended') return true
      const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
      return (
        o.initiated_by === 'buyer' || diffs.includes(PENDING_ADMIN_COMPAT_TAG)
      )
    })

    if (otherOffers.length === 0) return

    const affectedUnitIds = new Set<string>()
    const nowIso = new Date().toISOString()

    for (const o of otherOffers) {
      const diffs: string[] = Array.isArray(o.diff_reasons)
        ? o.diff_reasons.filter(
            (d: string) =>
              d !== PENDING_ADMIN_COMPAT_TAG && d !== REOPENED_PROMPT_TAG
          )
        : []
      const nextDiffs = Array.from(
        new Set<string>([...diffs, BUYER_PAUSED_FOR_DEAL_TAG])
      )
      await supabase
        .from('property_offers')
        .update({
          status: 'unit_locked',
          diff_reasons: nextDiffs,
          updated_at: nowIso,
        })
        .eq('id', o.id)
      if (o.property_id) affectedUnitIds.add(String(o.property_id))
    }

    for (const uId of affectedUnitIds) {
      await syncUnitOfferStatusAfterOfferChange(supabase, uId)
    }
  } catch (e) {
    console.error('freezeBuyerOtherPendingOffers error:', e)
  }
}

/**
 * حذف وتنظيف عروض المشتري الأخرى نهائياً عند تأكيد إتمام البيع (mark_unit_sold)
 */
export async function purgeBuyerOtherOffersOnSale(
  supabase: any,
  soldOffer: any
) {
  const orFilter = buildBuyerOwnerFilter(
    soldOffer?.buyer_user_id,
    soldOffer?.lead_id
  )
  if (!orFilter) return

  try {
    const { data: otherOffers } = await supabase
      .from('property_offers')
      .select('id, property_id')
      .or(orFilter)
      .neq('id', soldOffer.id)
      .in('status', [
        'pending_admin',
        'pending_seller',
        'counter_offered',
        'unit_locked',
        'recommended',
      ])

    if (!otherOffers || otherOffers.length === 0) return

    const idsToDelete: string[] = extractUniqueStrings(otherOffers, 'id')
    const affectedUnitIds: string[] = extractUniqueStrings(
      otherOffers,
      'property_id'
    )

    if (idsToDelete.length > 0) {
      await supabase.from('property_offers').delete().in('id', idsToDelete)
    }

    for (const oId of idsToDelete) {
      try {
        await supabase
          .from('notifications')
          .delete()
          .ilike('link', `%offerId=${oId}%`)
      } catch {}
    }

    for (const uId of affectedUnitIds) {
      await syncUnitOfferStatusAfterOfferChange(supabase, uId)
    }
  } catch (e) {
    console.error('purgeBuyerOtherOffersOnSale error:', e)
  }
}

/**
 * فك تجميد عروض المشتري الأخرى إذا تعثرت صفقته الأولى، مع إظهار خيار إعادة الإرسال بدون إرسال تلقائي
 */
export async function unfreezeBuyerPausedOffers(
  supabase: any,
  cancelledOffer: any
) {
  const orFilter = buildBuyerOwnerFilter(
    cancelledOffer?.buyer_user_id,
    cancelledOffer?.lead_id
  )
  if (!orFilter) return

  try {
    const { data: lockedOffers } = await supabase
      .from('property_offers')
      .select('id, property_id, diff_reasons')
      .or(orFilter)
      .neq('id', cancelledOffer.id)
      .eq('status', 'unit_locked')

    if (!lockedOffers || lockedOffers.length === 0) return

    for (const o of lockedOffers) {
      const diffs: string[] = Array.isArray(o.diff_reasons)
        ? o.diff_reasons
        : []
      if (!diffs.includes(BUYER_PAUSED_FOR_DEAL_TAG)) continue

      const { data: targetUnit } = await supabase
        .from('sell_requests')
        .select('id, status')
        .eq('id', o.property_id)
        .maybeSingle()

      const uSt = String(targetUnit?.status || '').trim().toLowerCase()
      if (!targetUnit || CLOSED_OR_UNAVAILABLE_UNIT_STATUSES.has(uSt)) {
        await supabase.from('property_offers').delete().eq('id', o.id)
        continue
      }

      const activeDealOnTarget = await getUnitActiveClosingDeal(
        supabase,
        String(o.property_id)
      )

      const cleanedDiffs = diffs.filter(
        (d: string) =>
          d !== BUYER_PAUSED_FOR_DEAL_TAG && d !== PENDING_ADMIN_COMPAT_TAG
      )
      const nextDiffs =
        uSt === 'transferring' || Boolean(activeDealOnTarget)
          ? cleanedDiffs
          : Array.from(new Set<string>([...cleanedDiffs, REOPENED_PROMPT_TAG]))

      await supabase
        .from('property_offers')
        .update({
          diff_reasons: nextDiffs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', o.id)
    }
  } catch (e) {
    console.error('unfreezeBuyerPausedOffers error:', e)
  }
}

/**
 * إشعار عملاء قائمة الانتظار المؤهلين فقط عند إلغاء صفقة وعودة الوحدة للسوق:
 * يستبعد تلقائياً المجمّدين بسبب صفقة أخرى خاصة بهم أو من دخلوا صفقة قائمة أو أُغلقت طلباتهم
 */
export async function notifyEligibleWaitlistOnReopen(
  supabase: any,
  params: {
    unitId: string
    projectTitle: string
    sendEmails?: boolean
  }
) {
  try {
    const { data: backupOffers } = await supabase
      .from('property_offers')
      .select('*')
      .eq('property_id', params.unitId)
      .eq('status', 'unit_locked')

    if (!backupOffers || backupOffers.length === 0) return

    const { activeDealBuyerUserIds, activeDealLeadIds } =
      await getActiveClosingDealSets(supabase)

    const leadIds = extractUniqueStrings(backupOffers, 'lead_id')
    const closedLeadSet = new Set<string>()
    if (leadIds.length > 0) {
      const { data: leadRows } = await supabase
        .from('buy_requests')
        .select('id, status')
        .in('id', leadIds)
      for (const l of leadRows || []) {
        if (
          CLOSED_BUY_STATUSES.has(String(l.status || '').trim().toLowerCase())
        ) {
          closedLeadSet.add(String(l.id))
        }
      }
    }

    for (const bOffer of backupOffers) {
      const rawDiffs: string[] = Array.isArray(bOffer.diff_reasons)
        ? bOffer.diff_reasons
        : []

      // لا نرسل تنبيه إعادة الفتح لعرض مُجمّد بسبب صفقة قائمة أخرى للمشتري نفسه
      if (rawDiffs.includes(BUYER_PAUSED_FOR_DEAL_TAG)) continue

      if (
        (bOffer.buyer_user_id &&
          activeDealBuyerUserIds.has(String(bOffer.buyer_user_id))) ||
        (bOffer.lead_id && activeDealLeadIds.has(String(bOffer.lead_id))) ||
        (bOffer.lead_id && closedLeadSet.has(String(bOffer.lead_id)))
      ) {
        continue
      }

      const bDiffs = rawDiffs.filter((d: string) => d !== BUYER_HIDDEN_TAG)
      const nextDiffs = Array.from(
        new Set<string>([...bDiffs, REOPENED_PROMPT_TAG])
      )

      await supabase
        .from('property_offers')
        .update({
          diff_reasons: nextDiffs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', bOffer.id)

      const bContact = await resolveBuyerEmail(supabase, bOffer)
      const bI18n = getOffersDictForLocale(bContact.locale)

      if (bOffer.buyer_user_id) {
        try {
          await supabase.from('notifications').insert({
            user_id: bOffer.buyer_user_id,
            role: 'client',
            title: `🔥 ${bI18n.oDict.reopenedUnitBuyerNotifTitle} (${params.projectTitle})`,
            message: bI18n.oDict.reopenedUnitBuyerNotifMsg,
            type: 'status_update',
            link: '/account/offers?role=buyer',
            is_read: false,
          })
        } catch {}
      }

      if (params.sendEmails !== false && bContact.email) {
        sendOfferTransactionalEmail({
          to: bContact.email,
          dir: bI18n.dir,
          subject: `🔥 ${bI18n.oDict.reopenedUnitBuyerNotifTitle} (${params.projectTitle})`,
          heading: params.projectTitle,
          bodyLines: [bI18n.oDict.reopenedUnitBuyerNotifMsg],
          ctaText: bI18n.oDict.confirmReopenedBtn,
          ctaUrl: `${DEFAULT_SITE_URL}/account/offers?role=buyer`,
        }).catch(() => {})
      }
    }
  } catch (e) {
    console.error('notifyEligibleWaitlistOnReopen error:', e)
  }
}

/**
 * إغلاق وتنظيف كل العروض غير الفائزة على وحدة تم بيعها نهائياً (sold)
 * وإشعار المشترين المتأثرين بدون ترك عروض معلقة تحجز رصيد الـ 3 عروض
 */
export async function closeOtherOffersOnUnitSold(
  supabase: any,
  params: {
    unitId: string
    winningOfferId?: string | null
    projectTitle: string
  }
) {
  try {
    let query = supabase
      .from('property_offers')
      .select('id, buyer_user_id, status, initiated_by, diff_reasons')
      .eq('property_id', params.unitId)
      .in('status', [
        'pending_admin',
        'pending_seller',
        'counter_offered',
        'unit_locked',
        'recommended',
      ])

    if (params.winningOfferId) {
      query = query.neq('id', params.winningOfferId)
    }

    const { data: otherOffers } = await query
    if (!otherOffers || otherOffers.length === 0) return

    const pureRecIds: string[] = []
    const realOfferRows: any[] = []

    for (const o of otherOffers) {
      const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
      const isCompatPendingAdmin =
        o.status === 'recommended' &&
        (o.initiated_by === 'buyer' || diffs.includes(PENDING_ADMIN_COMPAT_TAG))

      if (o.status === 'recommended' && !isCompatPendingAdmin) {
        pureRecIds.push(String(o.id))
      } else {
        realOfferRows.push(o)
      }
    }

    if (pureRecIds.length > 0) {
      await supabase.from('property_offers').delete().in('id', pureRecIds)
    }

    const nowIso = new Date().toISOString()
    for (const o of realOfferRows) {
      const cleanedDiffs = (
        Array.isArray(o.diff_reasons) ? o.diff_reasons : []
      ).filter(
        (d: string) =>
          d !== PENDING_ADMIN_COMPAT_TAG &&
          d !== REOPENED_PROMPT_TAG &&
          d !== BUYER_PAUSED_FOR_DEAL_TAG
      )

      await supabase
        .from('property_offers')
        .update({
          status: 'rejected',
          diff_reasons: cleanedDiffs,
          updated_at: nowIso,
        })
        .eq('id', o.id)
    }

    const buyerIds: string[] = extractUniqueStrings(
      realOfferRows,
      'buyer_user_id'
    )

    if (buyerIds.length > 0) {
      try {
        const notifsPayload = await Promise.all(
          buyerIds.map(async (bId) => {
            const bLocale = await resolveUserPreferredLocale(supabase, {
              userId: bId,
              fallbackLocale: DEFAULT_FALLBACK_LOCALE,
            })
            const bI18n = getOffersDictForLocale(bLocale)
            return {
              user_id: bId,
              role: 'client',
              title: `ℹ️ ${bI18n.oDict.unitSoldToOtherNotifTitle} (${params.projectTitle})`,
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
  } catch (e) {
    console.error('closeOtherOffersOnUnitSold error:', e)
  }
}