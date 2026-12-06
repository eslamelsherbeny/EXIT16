import { sendEmail } from '@/lib/services/mail'
import type { LocaleCode } from '@/lib/i18n/config'
import {
  DEFAULT_FALLBACK_LOCALE,
  resolveUserPreferredLocale,
} from '@/lib/i18n/user-locale'

export const AUTO_PUBLISH_MATCH_THRESHOLD = 80
export const MAX_ACTIVE_BUYER_OFFERS = 3
export const DEFAULT_SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || 'https://dualdealz.com'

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
 * تجميد عروض المشتري الأخرى مؤقتاً بمجرد قبول صفقة له (شامل عروض وضع التوافق PENDING_ADMIN_TAG)
 */
export async function freezeBuyerOtherPendingOffers(
  supabase: any,
  acceptedOffer: any
) {
  if (!acceptedOffer?.buyer_user_id && !acceptedOffer?.lead_id) return
  try {
    let query = supabase
      .from('property_offers')
      .select('id, property_id, status, initiated_by, diff_reasons')
      .neq('id', acceptedOffer.id)
      .in('status', [
        'pending_admin',
        'pending_seller',
        'counter_offered',
        'recommended',
      ])

    if (acceptedOffer.buyer_user_id) {
      query = query.eq('buyer_user_id', acceptedOffer.buyer_user_id)
    } else {
      query = query.eq('lead_id', acceptedOffer.lead_id)
    }

    const { data: rawOtherOffers } = await query
    const otherOffers = (rawOtherOffers || []).filter((o: any) => {
      if (o.status !== 'recommended') return true
      const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
      return (
        o.initiated_by === 'buyer' || diffs.includes(PENDING_ADMIN_COMPAT_TAG)
      )
    })

    if (otherOffers.length === 0) return

    const affectedUnitIds = new Set<string>()
    for (const o of otherOffers) {
      const diffs = Array.isArray(o.diff_reasons)
        ? o.diff_reasons.filter((d: string) => d !== PENDING_ADMIN_COMPAT_TAG)
        : []
      const nextDiffs = Array.from(
        new Set([...diffs, BUYER_PAUSED_FOR_DEAL_TAG])
      )
      await supabase
        .from('property_offers')
        .update({
          status: 'unit_locked',
          diff_reasons: nextDiffs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', o.id)
      if (o.property_id) affectedUnitIds.add(String(o.property_id))
    }

    for (const uId of affectedUnitIds) {
      const { data: rem } = await supabase
        .from('property_offers')
        .select('id')
        .eq('property_id', uId)
        .in('status', ['pending_seller', 'counter_offered', 'accepted'])
      if (!rem || rem.length === 0) {
        await supabase
          .from('sell_requests')
          .update({ status: 'active' })
          .eq('id', uId)
          .eq('status', 'offer_received')
      }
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
  if (!soldOffer?.buyer_user_id && !soldOffer?.lead_id) return
  try {
    let query = supabase
      .from('property_offers')
      .select('id, property_id')
      .neq('id', soldOffer.id)
      .in('status', [
        'pending_admin',
        'pending_seller',
        'counter_offered',
        'unit_locked',
        'recommended',
      ])

    if (soldOffer.buyer_user_id) {
      query = query.eq('buyer_user_id', soldOffer.buyer_user_id)
    } else {
      query = query.eq('lead_id', soldOffer.lead_id)
    }

    const { data: otherOffers } = await query
    if (!otherOffers || otherOffers.length === 0) return

    const idsToDelete = otherOffers.map((o: any) => String(o.id))
    const affectedUnitIds = Array.from(
      new Set(
        otherOffers.map((o: any) => String(o.property_id)).filter(Boolean)
      )
    )

    await supabase.from('property_offers').delete().in('id', idsToDelete)

    for (const oId of idsToDelete) {
      try {
        await supabase
          .from('notifications')
          .delete()
          .ilike('link', `%offerId=${oId}%`)
      } catch {}
    }

    for (const uId of affectedUnitIds) {
      const { data: rem } = await supabase
        .from('property_offers')
        .select('id')
        .eq('property_id', uId)
        .in('status', ['pending_seller', 'counter_offered', 'accepted'])
      if (!rem || rem.length === 0) {
        await supabase
          .from('sell_requests')
          .update({ status: 'active' })
          .eq('id', uId)
          .eq('status', 'offer_received')
      }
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
  if (!cancelledOffer?.buyer_user_id && !cancelledOffer?.lead_id) return
  try {
    let query = supabase
      .from('property_offers')
      .select('id, property_id, diff_reasons')
      .neq('id', cancelledOffer.id)
      .eq('status', 'unit_locked')

    if (cancelledOffer.buyer_user_id) {
      query = query.eq('buyer_user_id', cancelledOffer.buyer_user_id)
    } else {
      query = query.eq('lead_id', cancelledOffer.lead_id)
    }

    const { data: lockedOffers } = await query
    if (!lockedOffers || lockedOffers.length === 0) return

    for (const o of lockedOffers) {
      const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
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

      const cleanedDiffs = diffs.filter(
        (d: string) =>
          d !== BUYER_PAUSED_FOR_DEAL_TAG && d !== PENDING_ADMIN_COMPAT_TAG
      )
      const nextDiffs =
        uSt === 'transferring'
          ? cleanedDiffs
          : Array.from(new Set([...cleanedDiffs, REOPENED_PROMPT_TAG]))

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