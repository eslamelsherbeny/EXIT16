'use server'

import {
  getI18nForLocale,
  getServerI18n,
} from '@/lib/i18n/server-dictionary'
import {
  DEFAULT_FALLBACK_LOCALE,
  resolveUserPreferredLocale,
} from '@/lib/i18n/user-locale'
import {
  calculateSmartMatch,
  getUnitPricingGuardrails,
} from '@/lib/properties/matcher'
import {
  isSelfDealOffer,
  normalizeOfferRecord,
  PENDING_ADMIN_TAG,
  revalidateAllOfferPaths,
  sanitizeGeorgiaProjectTitle,
  verifyStaffSession,
  type OfferStatusType,
} from '@/lib/offers/helpers'
import {
  ADMIN_SYNCED_PRICE_TAG,
  AUTO_PUBLISH_MATCH_THRESHOLD,
  BUYER_HIDDEN_TAG,
  BUYER_PAUSED_FOR_DEAL_TAG,
  closeOtherOffersOnUnitSold,
  DEFAULT_SITE_URL,
  freezeBuyerOtherPendingOffers,
  getActiveClosingDealSets,
  getBuyerActiveClosingDeal,
  getUnitActiveClosingDeal,
  notifyEligibleWaitlistOnReopen,
  purgeBuyerOtherOffersOnSale,
  REOPENED_PROMPT_TAG,
  resolveBuyerEmail,
  resolveSellerEmail,
  SELLER_DELAYED_UNAVAILABLE_TAG,
  sendOfferTransactionalEmail,
  syncUnitOfferStatusAfterOfferChange,
  unfreezeBuyerPausedOffers,
} from '@/lib/offers/lifecycle'

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const ALLOWED_READINESS = new Set(['48h', '1_week', '2_weeks'])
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

function isAdvanceableToMatched(status?: string | null): boolean {
  const st = String(status || '').trim().toLowerCase()
  return !st || st === 'new' || st === 'contacted'
}

function agreedAmountText(amount: number): string {
  return Number(amount || 0).toLocaleString('en-US')
}

function isLeadSameAsSeller(lead: any, unit: any): boolean {
  if (!lead || !unit) return false
  if (
    isSelfDealOffer(
      { buyer_user_id: lead.user_id, buyer_phone: lead.phone },
      unit
    )
  ) {
    return true
  }
  const leadEmail = String(lead.email || '').trim().toLowerCase()
  const sellerEmail = String(unit.email || '').trim().toLowerCase()
  return Boolean(leadEmail && sellerEmail && leadEmail === sellerEmail)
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
    const diffs: string[] = Array.isArray(row.diff_reasons)
      ? row.diff_reasons
      : []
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
    const uMap = new Map<string, any>(
      cleanedUnits.map((u) => [String(u.id), u])
    )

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

    const { data: rawOffer } = await supabase
      .from('property_offers')
      .select('*')
      .eq('id', payload.offerId)
      .maybeSingle()

    if (!rawOffer) return { success: false, error: oDict.errUnitNotFound }
    const offer = normalizeOfferRecord(rawOffer)

    const { data: unit } = await supabase
      .from('sell_requests')
      .select('*')
      .eq('id', offer.property_id)
      .maybeSingle()

    if (!unit) return { success: false, error: oDict.errUnitNotFound }

    const unitSt = String(unit.status || '').trim().toLowerCase()
    const projectTitle = sanitizeGeorgiaProjectTitle(unit.project_name)
    const guardrails = getUnitPricingGuardrails(unit)
    const maxRequiredCash = Math.max(
      1,
      Number(
        guardrails.requiredCash || unit.paid_amount || offer.required_cash
      ) || 1
    )

    const cleanDiffs: string[] = Array.isArray(rawOffer.diff_reasons)
      ? rawOffer.diff_reasons.filter(
          (d: string) =>
            d !== PENDING_ADMIN_TAG &&
            d !== REOPENED_PROMPT_TAG &&
            d !== BUYER_HIDDEN_TAG &&
            d !== SELLER_DELAYED_UNAVAILABLE_TAG &&
            d !== BUYER_PAUSED_FOR_DEAL_TAG
        )
      : []

    if (payload.action === 'approve_to_seller') {
      if (offer.status === 'accepted') {
        return {
          success: false,
          error: oDict.errStaleOfferState || oDict.errUnitAlreadyLocked,
        }
      }

      if (UNAVAILABLE_UNIT_STATUSES.has(unitSt) || unitSt === 'transferring') {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      const activeDealOnUnit = await getUnitActiveClosingDeal(
        supabase,
        String(unit.id),
        String(offer.id)
      )
      if (activeDealOnUnit) {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      const buyerExistingDeal = await getBuyerActiveClosingDeal(supabase, {
        buyerUserId: offer.buyer_user_id || null,
        leadId: offer.lead_id || null,
        excludeOfferId: String(offer.id),
      })
      if (buyerExistingDeal) {
        return { success: false, error: oDict.errBuyerDoubleAcceptance }
      }

      const nextCash =
        payload.negotiatedCash !== undefined &&
        Number.isFinite(Number(payload.negotiatedCash)) &&
        Number(payload.negotiatedCash) > 0
          ? Math.round(Number(payload.negotiatedCash))
          : Number(offer.offered_cash)

      if (nextCash <= 0 || nextCash > maxRequiredCash) {
        return {
          success: false,
          error: `${oDict.errOfferExceedsPaid} ($${maxRequiredCash.toLocaleString('en-US')})`,
        }
      }

      if (!guardrails.allowNegotiation && nextCash < maxRequiredCash) {
        return { success: false, error: oDict.errFixedPriceOnly }
      }

      const wasPriceAdjustedByAdmin = nextCash !== Number(offer.offered_cash)
      const diffsWithSyncTag = wasPriceAdjustedByAdmin
        ? Array.from(new Set<string>([...cleanDiffs, ADMIN_SYNCED_PRICE_TAG]))
        : cleanDiffs

      await supabase
        .from('property_offers')
        .update({
          offered_cash: nextCash,
          required_cash: maxRequiredCash,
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
      if (
        !['pending_admin', 'pending_seller', 'counter_offered'].includes(
          offer.status
        )
      ) {
        return {
          success: false,
          error: oDict.errStaleOfferState || oDict.errUnitAlreadyLocked,
        }
      }

      if (UNAVAILABLE_UNIT_STATUSES.has(unitSt) || unitSt === 'transferring') {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      const otherAccepted = await getUnitActiveClosingDeal(
        supabase,
        String(unit.id),
        String(offer.id)
      )
      if (otherAccepted) {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      const buyerExistingDeal = await getBuyerActiveClosingDeal(supabase, {
        buyerUserId: offer.buyer_user_id || null,
        leadId: offer.lead_id || null,
        excludeOfferId: String(offer.id),
      })
      if (buyerExistingDeal) {
        return { success: false, error: oDict.errBuyerDoubleAcceptance }
      }

      const agreedCash =
        payload.negotiatedCash !== undefined &&
        Number.isFinite(Number(payload.negotiatedCash)) &&
        Number(payload.negotiatedCash) > 0
          ? Math.round(Number(payload.negotiatedCash))
          : Number(offer.counter_cash || offer.offered_cash)

      if (agreedCash <= 0 || agreedCash > maxRequiredCash) {
        return {
          success: false,
          error: `${oDict.errOfferExceedsPaid} ($${maxRequiredCash.toLocaleString('en-US')})`,
        }
      }

      if (!guardrails.allowNegotiation && agreedCash < maxRequiredCash) {
        return { success: false, error: oDict.errFixedPriceOnly }
      }

      const { error: acceptErr } = await supabase
        .from('property_offers')
        .update({
          offered_cash: agreedCash,
          required_cash: maxRequiredCash,
          status: 'accepted',
          diff_reasons: cleanDiffs,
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

      if (offer.status !== 'accepted') {
        return {
          success: false,
          error: oDict.errStaleOfferState || oDict.errSubmitFailed,
        }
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

      await notifyEligibleWaitlistOnReopen(supabase, {
        unitId: String(unit.id),
        projectTitle,
        sendEmails: true,
      })
    } else if (payload.action === 'mark_unit_sold') {
      if (unitSt === 'sold' || unitSt === 'deleted_by_seller') {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      if (offer.status !== 'accepted') {
        return {
          success: false,
          error: oDict.errStaleOfferState || oDict.errSubmitFailed,
        }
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

      await closeOtherOffersOnUnitSold(supabase, {
        unitId: String(unit.id),
        winningOfferId: String(offer.id),
        projectTitle,
      })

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
    } else if (payload.action === 'seller_unresponsive_cancel') {
      if (
        offer.status === 'accepted' ||
        unitSt === 'transferring' ||
        unitSt === 'sold'
      ) {
        return {
          success: false,
          error: oDict.errStaleOfferState || oDict.errUnitAlreadyLocked,
        }
      }

      const activeDealOnUnit = await getUnitActiveClosingDeal(
        supabase,
        String(unit.id)
      )
      if (activeDealOnUnit) {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      if (
        !['pending_admin', 'pending_seller', 'counter_offered'].includes(
          offer.status
        )
      ) {
        return {
          success: false,
          error: oDict.errStaleOfferState || oDict.errSubmitFailed,
        }
      }

      const { data: pendingUnitOffers } = await supabase
        .from('property_offers')
        .select('id, buyer_user_id, status, initiated_by, diff_reasons')
        .eq('property_id', unit.id)
        .in('status', [
          'pending_admin',
          'pending_seller',
          'counter_offered',
          'recommended',
        ])

      const filteredPending = (pendingUnitOffers || []).filter((o: any) => {
        if (o.status !== 'recommended') return true
        const d = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
        return o.initiated_by === 'buyer' || d.includes(PENDING_ADMIN_TAG)
      })

      const targets = filteredPending.length > 0 ? filteredPending : [offer]

      for (const tOffer of targets) {
        const tDiffs: string[] = Array.isArray(tOffer.diff_reasons)
          ? tOffer.diff_reasons.filter((d: string) => d !== PENDING_ADMIN_TAG)
          : []
        const updatedDiffs = Array.from(
          new Set<string>([...tDiffs, SELLER_DELAYED_UNAVAILABLE_TAG])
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

      await syncUnitOfferStatusAfterOfferChange(supabase, unit.id)
    } else if (payload.action === 'reject_offer') {
      if (offer.status === 'rejected') {
        return { success: true }
      }

      const wasAccepted = offer.status === 'accepted'

      if (wasAccepted && unitSt === 'sold') {
        return { success: false, error: oDict.errUnitAlreadyLocked }
      }

      await supabase
        .from('property_offers')
        .update({
          status: 'rejected',
          diff_reasons: cleanDiffs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', offer.id)

      if (wasAccepted) {
        await supabase
          .from('sell_requests')
          .update({ status: 'active' })
          .eq('id', unit.id)
          .eq('status', 'transferring')

        await unfreezeBuyerPausedOffers(supabase, offer)

        await notifyEligibleWaitlistOnReopen(supabase, {
          unitId: String(unit.id),
          projectTitle,
          sendEmails: true,
        })
      } else {
        await syncUnitOfferStatusAfterOfferChange(supabase, unit.id)
      }
    }

    revalidateAllOfferPaths()
    return { success: true }
  } catch {
    return { success: false, error: oDict.errSubmitFailed }
  }
}

export async function adminSendRecommendationAction(payload: {
  propertyId: string
  leadId: string
}): Promise<{
  success: boolean
  error?: string
  matchScore?: number
  alreadyExists?: boolean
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
    const unitActiveDeal = await getUnitActiveClosingDeal(
      supabase,
      String(unit.id)
    )
    if (
      unitSt === 'transferring' ||
      UNAVAILABLE_UNIT_STATUSES.has(unitSt) ||
      Boolean(unitActiveDeal)
    ) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    if (isLeadSameAsSeller(lead, unit)) {
      return {
        success: false,
        error: oDict.errCannotOfferOwnUnit || oDict.errSubmitFailed,
      }
    }

    let buyerUserId: string | null = lead.user_id ? String(lead.user_id) : null
    if (!buyerUserId && lead.phone) {
      const { data: matchedUser } = await supabase
        .from('users')
        .select('id')
        .eq('phone', String(lead.phone).trim())
        .limit(1)
        .maybeSingle()
      if (matchedUser?.id) buyerUserId = String(matchedUser.id)
    }

    // منع ترشيح وحدة لمشتري لديه صفقة جارية حالياً
    const buyerActiveDeal = await getBuyerActiveClosingDeal(supabase, {
      buyerUserId,
      leadId: lead.id,
    })
    if (buyerActiveDeal) {
      return { success: false, error: oDict.errBuyerDoubleAcceptance }
    }

    const match = calculateSmartMatch(unit, lead, undefined, locale)

    let existingQuery = supabase
      .from('property_offers')
      .select('id, status')
      .eq('property_id', unit.id)
      .limit(1)

    if (buyerUserId && UUID_REGEX.test(buyerUserId)) {
      existingQuery = existingQuery.or(
        `lead_id.eq.${lead.id},buyer_user_id.eq.${buyerUserId}`
      )
    } else {
      existingQuery = existingQuery.eq('lead_id', lead.id)
    }

    const { data: existing } = await existingQuery.maybeSingle()

    // منع التكرار وإرسال إيميلات/إشعارات مكررة إذا كان الترشيح أو العرض موجوداً مسبقاً
    if (existing) {
      return {
        success: true,
        alreadyExists: true,
        matchScore: match.score,
      }
    }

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

    const [{ data: unit }, { data: allLeads }, dealSets] = await Promise.all([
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
      getActiveClosingDealSets(supabase),
    ])

    if (!unit || !allLeads) {
      return { success: false, error: oDict.errUnitNotFound, sentCount: 0 }
    }

    const unitSt = String(unit.status || '').trim().toLowerCase()
    if (
      unitSt === 'transferring' ||
      UNAVAILABLE_UNIT_STATUSES.has(unitSt) ||
      dealSets.activeDealUnitIds.has(String(unit.id))
    ) {
      return { success: false, error: oDict.errUnitAlreadyLocked, sentCount: 0 }
    }

    let sentCount = 0
    for (const lead of allLeads) {
      if (
        (lead.user_id &&
          dealSets.activeDealBuyerUserIds.has(String(lead.user_id))) ||
        dealSets.activeDealLeadIds.has(String(lead.id))
      ) {
        continue
      }
      if (isLeadSameAsSeller(lead, unit)) {
        continue
      }
      const m = calculateSmartMatch(unit, lead, undefined, locale)
      if (m.score >= threshold && m.score < AUTO_PUBLISH_MATCH_THRESHOLD) {
        const res = await adminSendRecommendationAction({
          propertyId: unit.id,
          leadId: lead.id,
        })
        if (res.success && !res.alreadyExists) {
          sentCount++
        }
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
    const lockedOnUnit = await getUnitActiveClosingDeal(
      supabase,
      String(unit.id)
    )
    if (
      unitSt === 'transferring' ||
      UNAVAILABLE_UNIT_STATUSES.has(unitSt) ||
      Boolean(lockedOnUnit)
    ) {
      return { success: false, error: oDict.errUnitAlreadyLocked }
    }

    if (isLeadSameAsSeller(lead, unit)) {
      return {
        success: false,
        error: oDict.errCannotOfferOwnUnit || oDict.errSubmitFailed,
      }
    }

    let buyerUserId: string | null = lead.user_id ? String(lead.user_id) : null
    if (!buyerUserId && lead.phone) {
      const { data: matchedUser } = await supabase
        .from('users')
        .select('id')
        .eq('phone', String(lead.phone).trim())
        .limit(1)
        .maybeSingle()
      if (matchedUser?.id) buyerUserId = String(matchedUser.id)
    }

    // منع تسجيل عرض جديد أو بدء صفقة لمشتري موجود بالفعل داخل صفقة قيد التنازل
    const buyerAlreadyInDeal = await getBuyerActiveClosingDeal(supabase, {
      buyerUserId,
      leadId: lead.id,
      excludePropertyId: String(unit.id),
    })
    if (buyerAlreadyInDeal) {
      return {
        success: false,
        error: oDict.errBuyerDoubleAcceptance,
      }
    }

    const guardrails = getUnitPricingGuardrails(unit)
    const maxRequiredCash = Math.max(1, Number(guardrails.requiredCash) || 1)
    const cleanCash =
      Math.round(Number(payload.offeredCash)) || maxRequiredCash

    if (!Number.isFinite(cleanCash) || cleanCash <= 0) {
      return {
        success: false,
        error: oDict.errOfferSanityIncomplete || oDict.errSubmitFailed,
      }
    }

    if (cleanCash > maxRequiredCash) {
      return {
        success: false,
        error: `${oDict.errOfferExceedsPaid} ($${maxRequiredCash.toLocaleString('en-US')})`,
      }
    }

    if (!guardrails.allowNegotiation && cleanCash < maxRequiredCash) {
      return { success: false, error: oDict.errFixedPriceOnly }
    }

    const finalCash = guardrails.allowNegotiation ? cleanCash : maxRequiredCash
    const match = calculateSmartMatch(unit, lead, undefined, locale)

    let existingQuery = supabase
      .from('property_offers')
      .select('id, status')
      .eq('property_id', unit.id)
      .order('created_at', { ascending: false })
      .limit(1)

    if (buyerUserId && UUID_REGEX.test(buyerUserId)) {
      existingQuery = existingQuery.or(
        `lead_id.eq.${lead.id},buyer_user_id.eq.${buyerUserId}`
      )
    } else {
      existingQuery = existingQuery.eq('lead_id', lead.id)
    }

    const { data: existingOffer } = await existingQuery.maybeSingle()

    const targetOfferStatus: OfferStatusType = isDirectDeal
      ? 'accepted'
      : 'pending_seller'

    let savedOfferId = ''

    if (existingOffer?.id) {
      savedOfferId = String(existingOffer.id)
      const { error: updErr } = await supabase
        .from('property_offers')
        .update({
          lead_id: lead.id,
          buyer_user_id: buyerUserId,
          seller_user_id: unit.user_id || null,
          offered_cash: finalCash,
          required_cash: maxRequiredCash,
          counter_cash: null,
          status: targetOfferStatus,
          diff_reasons: match.differences,
          initiated_by: 'admin',
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingOffer.id)

      if (updErr) {
        return {
          success: false,
          error: isDirectDeal
            ? oDict.errUnitAlreadyLocked
            : oDict.errSubmitFailed,
        }
      }
    } else {
      const { data: inserted, error: insErr } = await supabase
        .from('property_offers')
        .insert({
          property_id: unit.id,
          lead_id: lead.id,
          buyer_user_id: buyerUserId,
          seller_user_id: unit.user_id || null,
          buyer_name: lead.name || '',
          buyer_phone: lead.phone || '',
          offered_cash: finalCash,
          required_cash: maxRequiredCash,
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

      if (insErr || !inserted?.id) {
        return {
          success: false,
          error: isDirectDeal
            ? oDict.errUnitAlreadyLocked
            : oDict.errSubmitFailed,
        }
      }
      savedOfferId = String(inserted.id)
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
      await lockOtherPendingOffersOnUnit(
        supabase,
        String(unit.id),
        savedOfferId
      )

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
          message: `$${finalCash.toLocaleString('en-US')}`,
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
          message: `$${finalCash.toLocaleString('en-US')} — ${buyerI18n.oDict.buyerOfferAcceptedNotifMsg}`,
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
            `${projectTitle} — $${finalCash.toLocaleString('en-US')}.`,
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
            `${buyerI18n.oDict.buyerOfferAcceptedNotifMsg} (${projectTitle}) — $${finalCash.toLocaleString('en-US')}.`,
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
          message: `$${finalCash.toLocaleString('en-US')}`,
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
          message: `${projectTitle} — $${finalCash.toLocaleString('en-US')}`,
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
            `${projectTitle} — $${finalCash.toLocaleString('en-US')}.`,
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

    await syncUnitOfferStatusAfterOfferChange(supabase, offer.property_id)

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