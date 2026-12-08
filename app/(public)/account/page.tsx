import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createServerClient } from '@supabase/ssr'
import Link from 'next/link'
import type { SellerUnitItem } from '@/components/features/account/seller-dashboard'
import type {
  BuyerRequestItem,
  PurchasedUnitSummary,
} from '@/components/features/account/buyer-dashboard'
import { AccountActionLinks } from '@/components/features/account/delete-account-modal'
import { AccountViewSwitcher } from '@/components/features/account/account-view-switcher'
import { AccountTopBar } from '@/components/features/account/account-top-bar'
import { ScrollReveal } from '@/components/shared/scroll-reveal'
import { getServerI18n } from '@/lib/i18n/server-dictionary'
import {
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from '@/lib/auth/session'
import {
  calculateSmartMatch,
  isNonGeorgianLegacyArea,
} from '@/lib/properties/matcher'
import { getUnifiedUnitCode } from '@/lib/properties/unit-display-helpers'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const PENDING_ADMIN_TAG = '__PENDING_ADMIN_VERIFICATION__'
const BUYER_HIDDEN_TAG = '__BUYER_HIDDEN__'
const AUTO_PUBLISH_MATCH_THRESHOLD = 80
const CLOSED_BUY_STATUSES = new Set([
  'closed',
  'archived',
  'completed',
  'sold',
  'purchased',
  'cancelled',
  'deleted',
])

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

function isActiveGeneralBuyReq(b: any): boolean {
  if (!b) return false
  const st = String(b.status || 'new').trim().toLowerCase()
  if (CLOSED_BUY_STATUSES.has(st)) return false
  return !isLegacyPureUnitInquiry(b)
}

function normalizeOfferStatus(raw: any): string {
  const rawDiffs = Array.isArray(raw?.diff_reasons) ? raw.diff_reasons : []
  const hasPendingAdminTag = rawDiffs.includes(PENDING_ADMIN_TAG)
  if (
    raw?.status === 'pending_admin' ||
    (raw?.status === 'recommended' &&
      (raw?.initiated_by === 'buyer' || hasPendingAdminTag))
  ) {
    return 'pending_admin'
  }
  return String(raw?.status || 'pending_admin')
}

// تنظيف بيانات وحدات السوق على السيرفر لمنع تسريب هواتف/إيميلات البائعين أو الخصم السري أو المستندات الخاصة
function sanitizeMarketUnitForBuyer(row: any): SellerUnitItem {
  const rawMeta =
    row?.documents &&
    typeof row.documents === 'object' &&
    row.documents.__unit_meta &&
    typeof row.documents.__unit_meta === 'object'
      ? row.documents.__unit_meta
      : {}

  const safeMeta = {
    code: rawMeta.code ?? null,
    area: rawMeta.area ?? null,
    unit_type: rawMeta.unit_type ?? null,
    size: rawMeta.size ?? null,
    rooms: rawMeta.rooms ?? null,
    bedrooms: rawMeta.bedrooms ?? null,
    bathrooms: rawMeta.bathrooms ?? null,
    delivery_status: rawMeta.delivery_status ?? null,
    contract_year: rawMeta.contract_year ?? null,
    installment_amount: rawMeta.installment_amount ?? null,
    installment_frequency: rawMeta.installment_frequency ?? null,
  }

  return {
    id: String(row.id),
    code: row.code ?? null,
    user_id: null,
    name: null,
    project_name: row.project_name ?? null,
    developer_name: row.developer_name ?? null,
    area: row.area ?? null,
    unit_type: row.unit_type ?? null,
    building_status: row.building_status ?? null,
    size: row.size ?? null,
    rooms: row.rooms ?? null,
    bedrooms: row.bedrooms ?? null,
    bathrooms: row.bathrooms ?? null,
    floor_number: row.floor_number ?? null,
    total_floors: row.total_floors ?? null,
    finishing: row.finishing ?? null,
    delivery_status: row.delivery_status ?? null,
    delivery_month: row.delivery_month ?? null,
    delivery_year: row.delivery_year ?? null,
    description: row.description ?? null,
    contract_price: row.contract_price ?? null,
    paid_amount: row.paid_amount ?? null,
    market_price: row.market_price ?? null,
    installment_amount: row.installment_amount ?? null,
    installment_frequency: row.installment_frequency ?? null,
    contract_month: row.contract_month ?? null,
    contract_year: row.contract_year ?? null,
    years_left: row.years_left ?? null,
    willing_to_discount: row.willing_to_discount ?? null,
    discount_amount: 0,
    has_overdue_installments: row.has_overdue_installments ?? null,
    features: Array.isArray(row.features) ? row.features : null,
    status: row.status ?? null,
    admin_note: null,
    images: Array.isArray(row.images) ? row.images : null,
    documents: { __unit_meta: safeMeta },
    country: row.country ?? null,
    country_code: row.country_code ?? null,
    currency_code: row.currency_code ?? null,
    is_featured: row.is_featured ?? null,
    boost_tier: row.boost_tier ?? null,
    featured_until: row.featured_until ?? null,
    views_count: row.views_count ?? null,
    approved_at: row.approved_at ?? null,
    created_at: row.created_at ?? null,
  }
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

export default async function AccountPage({
  searchParams,
}: {
  searchParams?:
    | Promise<{ view?: string; unitId?: string }>
    | { view?: string; unitId?: string }
}) {
  let resolvedParams: { view?: string; unitId?: string } = {}
  try {
    resolvedParams = searchParams ? await Promise.resolve(searchParams) : {}
  } catch {
    resolvedParams = {}
  }

  const cookieStore = await cookies()
  const rawSession = cookieStore.get('user_session')?.value
  const sessionId = extractUserIdFromCookie(rawSession)

  if (!rawSession || !sessionId) {
    redirect('/login?expired=1')
  }

  const supabase = await getSupabase()

  const { data: profile } = await supabase
    .from('users')
    .select('id, name, email, phone, status, deletion_requested, password_hash')
    .eq('id', sessionId)
    .maybeSingle()

  if (!profile) {
    redirect('/login?expired=1')
  }

  const sessionCheck = parseAndVerifySessionCookie(
    rawSession,
    profile.password_hash
  )
  const userStatus = String(profile.status || 'active').trim().toLowerCase()

  if (!sessionCheck.valid || userStatus === 'suspended') {
    redirect('/login?expired=1')
  }

  const { dict, dir, locale } = await getServerI18n()
  const tMain = dict.accountPages.main

  let mySellsData: any[] = []
  let myBuysData: any[] = []
  let allBuyersForMatch: any[] = []
  let activeMarketUnits: any[] = []
  let allOffers: any[] = []
  let myBoostRows: any[] = []

  try {
    const [mySellsRes, myBuysRes, allBuysRes, marketRes, offersRes, boostsRes] =
      await Promise.all([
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
          .from('buy_requests')
          .select(
            'id, user_id, phone, available_cash, max_installment, payment_plan, budget, unit_types, min_rooms, delivery_status, preferred_areas, status'
          )
          .neq('status', 'closed')
          .neq('status', 'archived')
          .order('created_at', { ascending: false }),
        supabase
          .from('sell_requests')
          .select(
            'id, code, user_id, project_name, developer_name, area, unit_type, building_status, size, rooms, bedrooms, bathrooms, floor_number, total_floors, finishing, delivery_status, delivery_month, delivery_year, description, contract_price, paid_amount, market_price, installment_amount, installment_frequency, contract_month, contract_year, years_left, willing_to_discount, has_overdue_installments, features, status, images, documents, country, country_code, currency_code, is_featured, boost_tier, featured_until, views_count, approved_at, created_at'
          )
          .in('status', [
            'active',
            'approved',
            'published',
            'offer_received',
            'transferring',
            'sold',
          ])
          .order('is_featured', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('property_offers')
          .select(
            'id, property_id, lead_id, buyer_user_id, seller_user_id, offered_cash, status, initiated_by, diff_reasons, updated_at'
          ),
        supabase
          .from('boost_requests')
          .select('*')
          .eq('user_id', profile.id)
          .neq('status', 'awaiting_payment')
          .order('created_at', { ascending: false }),
      ])

    mySellsData = mySellsRes.data || []
    myBuysData = myBuysRes.data || []
    allBuyersForMatch = allBuysRes.data || []
    activeMarketUnits = marketRes.data || []
    allOffers = offersRes.data || []
    myBoostRows = boostsRes.data || []
  } catch (dbErr) {
    console.error('Account page queries error:', dbErr)
  }

  const unitStatusById = new Map<string, string>()
  ;(activeMarketUnits || []).forEach((u: any) => {
    unitStatusById.set(
      String(u.id),
      String(u.status || '').trim().toLowerCase()
    )
  })
  ;(mySellsData || []).forEach((u: any) => {
    unitStatusById.set(
      String(u.id),
      String(u.status || '').trim().toLowerCase()
    )
  })

  // مجموعات الصفقات الجارية حالياً (قيد التنازل — مع استثناء الوحدات المباعة sold)
  const activeClosingUnitIds = new Set<string>()
  const activeClosingBuyerUserIds = new Set<string>()
  const activeClosingLeadIds = new Set<string>()

  for (const o of allOffers) {
    if (!o || normalizeOfferStatus(o) !== 'accepted') continue
    const pid = String(o.property_id || '')
    const uSt = unitStatusById.get(pid)
    if (!uSt || uSt === 'sold' || uSt === 'deleted_by_seller') continue
    activeClosingUnitIds.add(pid)
    if (o.buyer_user_id) activeClosingBuyerUserIds.add(String(o.buyer_user_id))
    if (o.lead_id) activeClosingLeadIds.add(String(o.lead_id))
  }

  // إثراء كل وحدة ببيانات التمييز ومزامنة المراحل (4 و 5) مع جدول العروض مباشرة لتطابق 100% مع لوحة الأدمن
  const sells = (mySellsData as any[])
    .filter((s) => s && s.status !== 'deleted_by_seller')
    .map((unit) => {
      const unitIdStr = String(unit.id)
      const unitBoosts = myBoostRows.filter(
        (b) => String(b.unit_id || '') === unitIdStr
      )
      const latestPendingBoost = unitBoosts.find(
        (b) =>
          b.status === 'paid_pending_approval' ||
          b.status === 'pending_admin_approval'
      )
      const latestApprovedBoost = unitBoosts.find(
        (b) => b.status === 'approved'
      )

      const existingDocs =
        unit.documents && typeof unit.documents === 'object'
          ? { ...unit.documents }
          : {}
      const existingMeta =
        existingDocs.__unit_meta && typeof existingDocs.__unit_meta === 'object'
          ? { ...existingDocs.__unit_meta }
          : {}

      const isCurrentlyLiveBoost =
        Boolean(unit.is_featured) &&
        (!unit.featured_until || new Date(unit.featured_until) > new Date())

      if (latestPendingBoost) {
        const tierCode = String(latestPendingBoost.package_tier || '')
          .toUpperCase()
          .includes('VIP+')
          ? 'vip_plus'
          : 'super_vip'

        existingMeta.boost_pending = {
          ...(existingMeta.boost_pending || {}),
          order_ref:
            latestPendingBoost.order_ref ||
            existingMeta.boost_pending?.order_ref ||
            unit.featured_fawry_code ||
            null,
          paid_via:
            latestPendingBoost.payment_method ||
            existingMeta.boost_pending?.paid_via ||
            'flitt',
          paid_at:
            existingMeta.boost_pending?.paid_at ||
            latestPendingBoost.created_at ||
            null,
          tier: tierCode,
          days: Number(latestPendingBoost.duration_days) || 1,
          amount_gel: Number(latestPendingBoost.amount_gel) || 0,
          is_renewal: isCurrentlyLiveBoost,
        }
      }

      if (isCurrentlyLiveBoost && latestApprovedBoost) {
        existingMeta.boost_active = {
          ...(existingMeta.boost_active || {}),
          started_at:
            existingMeta.boost_active?.started_at ||
            latestApprovedBoost.approved_at ||
            latestApprovedBoost.created_at ||
            null,
          ends_at:
            unit.featured_until || existingMeta.boost_active?.ends_at || null,
          order_ref:
            existingMeta.boost_active?.order_ref ||
            latestApprovedBoost.order_ref ||
            unit.featured_fawry_code ||
            null,
          amount_gel:
            existingMeta.boost_active?.amount_gel ??
            Number(latestApprovedBoost.amount_gel || unit.featured_price || 0),
        }
      }

      existingDocs.__unit_meta = existingMeta

      const unitLiveOffers = allOffers
        .filter((o: any) => {
          if (!o || String(o.property_id) !== unitIdStr) return false
          if (
            o.buyer_user_id &&
            String(o.buyer_user_id) === String(profile.id)
          ) {
            return false
          }
          return true
        })
        .map((o: any) => ({ ...o, status: normalizeOfferStatus(o) }))
        .filter(
          (o: any) => o.status !== 'recommended' && o.status !== 'rejected'
        )

      let syncedStatus = String(unit.status || 'pending').trim().toLowerCase()
      const isLiveInMarket = [
        'active',
        'approved',
        'published',
        'offer_received',
        'transferring',
      ].includes(syncedStatus)

      if (isLiveInMarket && syncedStatus !== 'sold') {
        if (unitLiveOffers.some((o: any) => o.status === 'accepted')) {
          syncedStatus = 'transferring'
        } else if (
          unitLiveOffers.some(
            (o: any) =>
              o.status === 'pending_seller' || o.status === 'counter_offered'
          )
        ) {
          syncedStatus = 'offer_received'
        } else if (
          syncedStatus === 'offer_received' ||
          syncedStatus === 'transferring'
        ) {
          syncedStatus = 'active'
        }
      }

      return {
        ...unit,
        status: syncedStatus,
        documents: existingDocs,
      } as SellerUnitItem
    })

  // ترتيب طلبات الشراء بحيث يكون الطلب النشط أولاً قبل أي طلب مغلق أو مؤرشف
  const rawBuys = (myBuysData as BuyerRequestItem[]).filter(Boolean)
  const buys = [...rawBuys].sort((a, b) => {
    const aActive = isActiveGeneralBuyReq(a) ? 0 : 1
    const bActive = isActiveGeneralBuyReq(b) ? 0 : 1
    return aActive - bActive
  })

  const myUnitIds = new Set(sells.map((s) => String(s.id)))
  const myLeadIds = new Set(buys.map((b) => String(b.id)))

  const georgiaMarketUnits: SellerUnitItem[] = (activeMarketUnits as any[])
    .filter((u) => {
      if (!u) return false
      const st = String(u.status || '').trim().toLowerCase()
      return (
        st !== 'sold' &&
        st !== 'transferring' &&
        !activeClosingUnitIds.has(String(u.id)) &&
        !isNonGeorgianLegacyArea(u.area) &&
        !myUnitIds.has(String(u.id))
      )
    })
    .map(sanitizeMarketUnitForBuyer)

  const soldUnitsMap = new Map<string, any>(
    (activeMarketUnits || [])
      .filter((u: any) => String(u.status || '').toLowerCase() === 'sold')
      .map((u: any) => [String(u.id), u])
  )

  const purchasedUnits: PurchasedUnitSummary[] = allOffers
    .filter((o: any) => {
      if (!o || normalizeOfferStatus(o) !== 'accepted') return false
      const isMyBuy =
        String(o.buyer_user_id || '') === String(profile.id) ||
        (o.lead_id && myLeadIds.has(String(o.lead_id)))
      return isMyBuy && soldUnitsMap.has(String(o.property_id))
    })
    .map((o: any) => {
      const u = soldUnitsMap.get(String(o.property_id))
      return {
        id: String(u.id),
        code: getUnifiedUnitCode(String(u.id), u.code),
        projectName: u.project_name || '—',
        area: u.area || '',
        unitType: u.unit_type || '',
        rooms: Number(u.rooms) || 1,
        size: Number(u.size) || 0,
        paidAmount: Number(o.offered_cash || u.paid_amount) || 0,
        contractPrice: Number(u.contract_price || u.paid_amount) || 0,
        image:
          Array.isArray(u.images) && u.images[0] ? u.images[0] : undefined,
        purchasedAt: o.updated_at || u.created_at,
      }
    })

  const offersCountMap: Record<string, number> = {}
  const matchedBuyersCountMap: Record<string, number> = {}

  sells.forEach((unit) => {
    const unitIdStr = String(unit.id)
    const unitHasAccepted = activeClosingUnitIds.has(unitIdStr)

    const unitApprovedOffers = allOffers.filter((o: any) => {
      if (!o || String(o.property_id) !== unitIdStr) return false
      if (o.buyer_user_id && String(o.buyer_user_id) === String(profile.id)) {
        return false
      }
      const st = normalizeOfferStatus(o)
      if (
        st === 'recommended' ||
        st === 'pending_admin' ||
        st === 'rejected' ||
        st === 'unit_locked'
      ) {
        return false
      }
      if (unitHasAccepted && st !== 'accepted') {
        return false
      }
      return true
    })
    offersCountMap[unit.id] = unitApprovedOffers.length

    let totalMatchingBuyersCount = 0
    const unitPhoneDigits = String((unit as any).phone || '').replace(/\D/g, '')

    allBuyersForMatch.forEach((b: any) => {
      if (!b || !b.id || !isActiveGeneralBuyReq(b)) return
      if (b.user_id && String(b.user_id) === String(profile.id)) return
      if (
        activeClosingLeadIds.has(String(b.id)) ||
        (b.user_id && activeClosingBuyerUserIds.has(String(b.user_id)))
      ) {
        return
      }
      const bPhoneDigits = String(b.phone || '').replace(/\D/g, '')
      if (
        bPhoneDigits.length >= 8 &&
        unitPhoneDigits.length >= 8 &&
        bPhoneDigits.slice(-8) === unitPhoneDigits.slice(-8)
      ) {
        return
      }
      try {
        const res = calculateSmartMatch(unit, b, undefined, locale)
        if (res.score >= 60) {
          totalMatchingBuyersCount++
        }
      } catch {}
    })
    matchedBuyersCountMap[unit.id] = totalMatchingBuyersCount
  })

  const mainBuyerReq = buys.find((b) => isActiveGeneralBuyReq(b)) || null
  const buyerHasActiveClosingDeal =
    activeClosingBuyerUserIds.has(String(profile.id)) ||
    Array.from(myLeadIds).some((lid) => activeClosingLeadIds.has(lid))

  const directBuyerOffers = allOffers.filter((o: any) => {
    if (!o) return false
    if (myUnitIds.has(String(o.property_id))) return false
    const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
    if (diffs.includes(BUYER_HIDDEN_TAG)) return false
    const st = normalizeOfferStatus(o)
    if (st === 'recommended' || st === 'rejected') return false
    if (st === 'accepted' && soldUnitsMap.has(String(o.property_id))) {
      return false
    }
    return (
      String(o.buyer_user_id || '') === String(profile.id) ||
      (o.lead_id && myLeadIds.has(String(o.lead_id)))
    )
  })
  const offeredUnitIds = new Set(
    directBuyerOffers.map((o: any) => String(o.property_id))
  )

  const marketUnitIdSet = new Set(georgiaMarketUnits.map((u) => String(u.id)))

  const adminRecUnitIds =
    mainBuyerReq && !buyerHasActiveClosingDeal
      ? new Set(
          allOffers
            .filter(
              (o: any) =>
                o &&
                normalizeOfferStatus(o) === 'recommended' &&
                marketUnitIdSet.has(String(o.property_id)) &&
                !myUnitIds.has(String(o.property_id)) &&
                !activeClosingUnitIds.has(String(o.property_id)) &&
                (String(o.lead_id || '') === String(mainBuyerReq.id) ||
                  (!o.lead_id &&
                    String(o.buyer_user_id || '') === String(profile.id)))
            )
            .map((o: any) => String(o.property_id))
        )
      : new Set<string>()

  let smartMatchesForBuyerCount = 0
  if (mainBuyerReq && !buyerHasActiveClosingDeal) {
    const seenSignatures = new Set<string>()
    georgiaMarketUnits.forEach((u) => {
      try {
        const uIdStr = String(u.id)
        if (myUnitIds.has(uIdStr) || offeredUnitIds.has(uIdStr)) return
        const m = calculateSmartMatch(u, mainBuyerReq, undefined, locale)
        const isFromAdmin = adminRecUnitIds.has(uIdStr)
        if (isFromAdmin || m.score >= AUTO_PUBLISH_MATCH_THRESHOLD) {
          const sig = `${u.project_name || ''}_${u.area || ''}_${u.paid_amount || 0}_${u.unit_type || ''}`
          if (isFromAdmin || !seenSignatures.has(sig)) {
            seenSignatures.add(sig)
            smartMatchesForBuyerCount++
          }
        }
      } catch {}
    })
  }

  const totalBuyerOffersCount =
    directBuyerOffers.length + smartMatchesForBuyerCount

  const hasSells = sells.length > 0
  const hasBuys = buys.length > 0 || purchasedUnits.length > 0

  const initialView: 'seller' | 'buyer' =
    resolvedParams.view === 'seller' && hasSells
      ? 'seller'
      : resolvedParams.view === 'buyer' && hasBuys
        ? 'buyer'
        : hasSells
          ? 'seller'
          : 'buyer'

  const deletionRequested = Boolean(profile.deletion_requested)

  return (
    <main
      dir={dir}
      className="min-h-screen bg-[var(--brand-surface,#f5f6f8)] py-6 pb-24 text-[var(--brand-navy,#0a1122)] sm:py-10"
    >
      <AccountTopBar userName={profile.name || ''} />

      {hasSells || hasBuys ? (
        <AccountViewSwitcher
          userName={profile.name || ''}
          initialView={initialView}
          sells={sells}
          buys={buys}
          activeMarketUnits={georgiaMarketUnits}
          initialSelectedUnitId={resolvedParams.unitId}
          offersCountMap={offersCountMap}
          buyerOffersCount={totalBuyerOffersCount}
          matchedBuyersCountMap={matchedBuyersCountMap}
          purchasedUnits={purchasedUnits}
          advisorPickedUnitIds={Array.from(adminRecUnitIds)}
          deletionRequested={deletionRequested}
        />
      ) : (
        <ScrollReveal>
          <div className="mx-auto max-w-[680px] px-4 sm:px-6">
            <section className="rounded-[20px] border border-gray-200/80 bg-white p-8 text-center shadow-xs sm:p-12">
              <h2 className="text-lg font-extrabold text-[var(--brand-navy,#0a1122)] sm:text-xl">
                {tMain.emptyWelcomePrefix}{' '}
                {profile.name?.split(' ')[0] || tMain.emptyWelcomeFallbackName}{' '}
                {tMain.emptyWelcomeSuffix}
              </h2>
              <p className="mx-auto mt-2.5 max-w-md text-xs leading-relaxed text-gray-500 sm:text-sm">
                {tMain.emptyDesc}
              </p>
              <div className="mt-7 flex flex-wrap justify-center gap-3">
                <Link
                  href="/sell?new=1"
                  className="rounded-xl bg-[var(--brand-primary,#007a5a)] px-7 py-2.5 text-xs font-bold text-white transition hover:bg-[var(--brand-primary-hover,#006248)] sm:text-sm"
                >
                  {tMain.sellCta}
                </Link>
                <Link
                  href="/buy"
                  className="rounded-xl bg-[var(--brand-navy,#0a1122)] px-7 py-2.5 text-xs font-bold text-white transition hover:bg-[var(--brand-navy-hover,#16223f)] sm:text-sm"
                >
                  {tMain.buyCta}
                </Link>
              </div>
            </section>

            <div className="mt-8 flex justify-center [&>*]:justify-center [&_div]:justify-center [&_form]:hidden">
              <AccountActionLinks
                unitsCount={0}
                initialDeletionRequested={deletionRequested}
                position="bottom"
              />
            </div>
          </div>
        </ScrollReveal>
      )}
    </main>
  )
}