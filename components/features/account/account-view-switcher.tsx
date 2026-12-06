'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Building2, Compass } from 'lucide-react'
import { SellerDashboard, type SellerUnitItem } from './seller-dashboard'
import {
  BuyerDashboard,
  type BuyerRequestItem,
  type PurchasedUnitSummary,
} from './buyer-dashboard'
import { AccountActionLinks } from './delete-account-modal'
import { useTranslation } from '@/lib/i18n/provider'

export function AccountViewSwitcher({
  userName = '',
  initialView,
  sells,
  buys,
  activeMarketUnits,
  initialSelectedUnitId,
  offersCountMap,
  buyerOffersCount = 0,
  matchedBuyersCountMap,
  purchasedUnits = [],
  advisorPickedUnitIds = [],
  deletionRequested,
}: {
  userName?: string
  initialView: 'seller' | 'buyer'
  sells: SellerUnitItem[]
  buys: BuyerRequestItem[]
  activeMarketUnits: SellerUnitItem[]
  initialSelectedUnitId?: string
  offersCountMap: Record<string, number>
  buyerOffersCount?: number
  matchedBuyersCountMap: Record<string, number>
  purchasedUnits?: PurchasedUnitSummary[]
  advisorPickedUnitIds?: string[]
  deletionRequested: boolean
}) {
  const { t: dict, dir } = useTranslation()
  const t = dict.accountComponents.switcher

  const [currentView, setCurrentView] = useState<'seller' | 'buyer'>(
    initialView
  )

  const hasBuyerActivity = buys.length > 0 || purchasedUnits.length > 0

  // الأولوية للطلب النشط غير المغلق؛ لو كل الطلبات مغلقة يمرر المغلق ليعرض قسم الوحدات المشتراة وزر طلب جديد
  const mainBuyerRequest =
    buys.find((b) => {
      const st = String(b.status || '').trim().toLowerCase()
      if (st === 'closed' || st === 'archived') return false
      const areasStr = Array.isArray(b.preferred_areas)
        ? b.preferred_areas.join(' ')
        : String(b.preferred_areas || '')
      return !areasStr.includes('🎯')
    }) ||
    buys[0] ||
    null

  const handleSwitch = (target: 'seller' | 'buyer') => {
    if (target === currentView) return
    setCurrentView(target)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.set('view', target)
      window.history.replaceState({}, '', url.toString())
    }
  }

  return (
    <div dir={dir}>
      {sells.length > 0 && hasBuyerActivity && (
        <div className="mx-auto mb-6 max-w-[680px] px-4 sm:px-6">
          <div className="grid grid-cols-2 gap-2 rounded-2xl border border-gray-200/90 bg-white p-1.5 shadow-2xs">
            <button
              type="button"
              onClick={() => handleSwitch('seller')}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold transition sm:text-sm ${
                currentView === 'seller'
                  ? 'bg-[var(--brand-navy,#0a1122)] text-white shadow-xs'
                  : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              <Building2 className="size-4 shrink-0" />
              <span className="truncate">
                {t.sellerTab} ({sells.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleSwitch('buyer')}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold transition sm:text-sm ${
                currentView === 'buyer'
                  ? 'bg-[var(--brand-primary,#007a5a)] text-white shadow-xs'
                  : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              <Compass className="size-4 shrink-0" />
              <span className="truncate">{t.buyerTab}</span>
            </button>
          </div>
        </div>
      )}

      {currentView === 'seller' && sells.length > 0 ? (
        <SellerDashboard
          sells={sells}
          initialSelectedUnitId={initialSelectedUnitId}
          offersCountMap={offersCountMap}
          matchedBuyersCountMap={matchedBuyersCountMap}
          deletionRequested={deletionRequested}
        />
      ) : currentView === 'buyer' && hasBuyerActivity ? (
        <BuyerDashboard
          userName={userName}
          buyReq={mainBuyerRequest}
          marketUnits={activeMarketUnits}
          offersCount={buyerOffersCount}
          purchasedUnits={purchasedUnits}
          advisorPickedUnitIds={advisorPickedUnitIds}
          deletionRequested={deletionRequested}
        />
      ) : (
        <div className="mx-auto max-w-[680px] px-4 sm:px-6">
          <section className="rounded-[20px] border border-gray-200/80 bg-white p-8 text-center shadow-xs sm:p-12">
            <h2 className="text-lg font-extrabold text-[var(--brand-navy,#0a1122)] sm:text-xl">
              {t.emptyTitle}
            </h2>
            <p className="mx-auto mt-2.5 max-w-md text-xs leading-relaxed text-gray-500 sm:text-sm">
              {t.emptyDesc}
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              <Link
                href="/sell?new=1"
                className="rounded-xl bg-[var(--brand-primary,#007a5a)] px-7 py-2.5 text-xs font-bold text-white transition hover:bg-[var(--brand-primary-hover,#006248)] sm:text-sm"
              >
                {t.sellCta}
              </Link>
              {hasBuyerActivity ? (
                <button
                  type="button"
                  onClick={() => handleSwitch('buyer')}
                  className="rounded-xl bg-[var(--brand-navy,#0a1122)] px-7 py-2.5 text-xs font-bold text-white transition hover:bg-[var(--brand-navy-hover,#16223f)] sm:text-sm"
                >
                  {t.openBuyerCta}
                </button>
              ) : (
                <Link
                  href="/buy"
                  className="rounded-xl bg-[var(--brand-navy,#0a1122)] px-7 py-2.5 text-xs font-bold text-white transition hover:bg-[var(--brand-navy-hover,#16223f)] sm:text-sm"
                >
                  {t.buyCta}
                </Link>
              )}
            </div>
          </section>

          <div className="mt-8 flex justify-center [&>*]:justify-center [&_div]:justify-center [&_form]:hidden">
            <AccountActionLinks
              unitsCount={sells.length}
              initialDeletionRequested={deletionRequested}
              position="bottom"
            />
          </div>
        </div>
      )}
    </div>
  )
}