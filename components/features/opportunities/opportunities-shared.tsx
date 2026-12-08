'use client'

import Link from 'next/link'
import { Check, Clock, ShieldCheck } from 'lucide-react'
import { getLocalizedGeorgiaAreaName } from '@/components/shared/georgia-areas'
import { HomePropertyCard } from '@/components/features/home/home-property-card'
import { type HomeUnitCardItem } from '@/components/features/home/home-data'
import enDict from '@/dictionaries/en.json'
import {
  DICTIONARIES,
  useTranslation,
  type Dictionary,
  type LocaleCode,
} from '@/lib/i18n/provider'
import {
  getUnifiedUnitCode,
  getUnifiedUnitHeadline,
} from '@/lib/properties/unit-display-helpers'

export type OpportunityCountryCode = 'ALL' | 'EG' | 'AE' | 'RU' | 'GE'

export function getCountryFilterOptions(t: Dictionary['opportunitiesPage']) {
  return [
    {
      code: 'GE' as OpportunityCountryCode,
      name: t?.countries?.GE || enDict.opportunitiesPage.countries.GE,
      nameEn: 'Georgia',
      flag: '🇬🇪',
    },
  ]
}

export type MappedProperty = {
  id: string
  code: string
  country: 'GE'
  currency: string
  project: string
  developer: string
  rawDeveloperName?: string
  area: string
  rawArea: string
  exactStreet?: string
  houseNumber?: string
  type: string
  rooms: number
  bedrooms: number
  baths: number
  size: number
  floor?: number
  totalFloors?: number
  cash: string
  cashNum: number
  negotiable: boolean
  gain?: string
  gainNum: number
  marketPrice?: string
  marketPriceNum: number
  contractPriceNum: number
  remaining: string
  remainingNum: number
  installment: string
  installmentNum: number
  monthlyInstallmentNum: number
  installmentFreq: string
  delivery: string
  isReady: boolean
  contractYear: number
  featured: boolean
  boostTier?: 'super_vip' | 'vip_plus' | null
  isUnderContract: boolean
  viewsCount: number
  createdAt?: string
  image: string
  images: string[]
}

export const DEFAULT_FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=900&q=85'

export function calcMonthlyEquivalent(amount: number, freq: string): number {
  if (!amount) return 0
  const f = (freq || '').trim().toLowerCase()
  if (
    f.includes('ربع') ||
    f.includes('quarter') ||
    f.includes('квартал') ||
    f.includes('კვარტ')
  )
    return Math.round(amount / 3)
  if (
    f.includes('نصف') ||
    f.includes('نص') ||
    f.includes('semi') ||
    f.includes('пол') ||
    f.includes('ნახევარ')
  )
    return Math.round(amount / 6)
  if (
    (f.includes('سنوي') ||
      f.includes('annual') ||
      f.includes('year') ||
      f.includes('год') ||
      f.includes('წლიური')) &&
    !f.includes('نصف') &&
    !f.includes('ربع') &&
    !f.includes('semi')
  ) {
    return Math.round(amount / 12)
  }
  return amount
}

export function mapDbRowToProperty(
  row: any,
  locale: LocaleCode,
  t: Dictionary['opportunitiesPage'],
  commissionRate = 0.03
): MappedProperty {
  const activeLocale: LocaleCode = ['ar', 'en', 'ru', 'ka'].includes(locale)
    ? locale
    : 'ar'
  const fullDict = DICTIONARIES[activeLocale] || enDict
  const readyWord = fullDict.common.delivery.ready
  const defaultMonthly =
    t.card.defaultFreq || fullDict.common.frequencies.monthly
  const defaultProject = t.card.defaultProject
  const defaultArea = t.card.defaultArea
  const defaultType = t.card.defaultType

  const country = 'GE'
  const currency = '$'
  const meta =
    row.unit_meta && typeof row.unit_meta === 'object'
      ? row.unit_meta
      : row.documents && typeof row.documents === 'object'
        ? row.documents.__unit_meta || {}
        : {}

  const paid = Number(row.paid_amount) || 0
  const requiredCash = Math.max(0, paid)
  const contractPrice = Number(row.contract_price) || paid
  const remainingAmount = Math.max(0, contractPrice - paid)
  const marketPriceNum = Number(row.market_price) || contractPrice
  const installmentNum =
    Number(row.installment_amount ?? meta.installment_amount) || 0
  const installmentFreq =
    row.installment_frequency || meta.installment_frequency || defaultMonthly

  let gainStr: string | undefined = undefined
  let gainNum = 0
  let marketPriceStr: string | undefined = undefined

  if (marketPriceNum > 0 && marketPriceNum > contractPrice) {
    const commission = Math.round(contractPrice * commissionRate)
    gainNum = Math.max(0, marketPriceNum - contractPrice - commission)
    if (gainNum > 0) {
      gainStr = `+ ${gainNum.toLocaleString('en-US')}`
      marketPriceStr = marketPriceNum.toLocaleString('en-US')
    }
  }

  const rawDelStatus = String(
    row.delivery_status || meta.delivery_status || ''
  ).trim()
  const isReady = Boolean(
    rawDelStatus.includes('جاهز') ||
      rawDelStatus.includes('فوري') ||
      rawDelStatus.includes('مستلم') ||
      rawDelStatus.toLowerCase().includes('ready') ||
      rawDelStatus.toLowerCase().includes('готов') ||
      rawDelStatus.includes('მზად') ||
      (t?.filters?.deliveryStatuses?.[1] &&
        rawDelStatus.includes(t.filters.deliveryStatuses[1]))
  )

  const delivYearNum = Number(row.delivery_year || meta.delivery_year) || 0
  const yearMatch = rawDelStatus.match(/20\d{2}/)

  const deliveryDisplayStr = delivYearNum
    ? isReady
      ? `${readyWord} (${delivYearNum})`
      : String(delivYearNum)
    : yearMatch
      ? yearMatch[0]
      : isReady
        ? readyWord
        : rawDelStatus || '2026'

  const code = getUnifiedUnitCode(row.id, row.code || meta.code)
  const projectHeadline = getUnifiedUnitHeadline(row, defaultProject)

  const rawArea = row.area || meta.area || ''
  const localizedArea = rawArea
    ? getLocalizedGeorgiaAreaName(rawArea, activeLocale)
    : defaultArea

  const invalidDevNames = [
    'newly built',
    'under construction',
    'old built',
    'completed',
  ]
  const rawDev = row.developer_name || meta.developer_name || ''
  const devName =
    rawDev && !invalidDevNames.includes(String(rawDev).trim().toLowerCase())
      ? String(rawDev).trim()
      : ''

  const validImages = Array.isArray(row.images)
    ? row.images.filter((img: string) => Boolean(img && img.trim()))
    : []

  const validImage =
    validImages.length > 0 ? validImages[0] : DEFAULT_FALLBACK_IMAGE

  const cleanRowStatus = String(row.status || '').trim().toLowerCase()
  const isUnderContract =
    Boolean(row.__isUnderContractDeal) || cleanRowStatus === 'transferring'

  const isFeaturedActive =
    !isUnderContract &&
    Boolean(row.is_featured) &&
    (!row.featured_until || new Date(row.featured_until) > new Date())

  const resolvedBoostTier: 'super_vip' | 'vip_plus' | null = isFeaturedActive
    ? row.boost_tier === 'vip_plus'
      ? 'vip_plus'
      : 'super_vip'
    : null

  const floorNum =
    row.floor_number !== null &&
    row.floor_number !== undefined &&
    String(row.floor_number).trim() !== ''
      ? Number(row.floor_number)
      : undefined

  const totalFloorsRaw = Number(row.total_floors ?? meta.total_floors)
  const totalFloorsVal =
    Number.isFinite(totalFloorsRaw) && totalFloorsRaw > 0
      ? totalFloorsRaw
      : undefined

  const roomsVal = Number(row.rooms ?? meta.rooms) || 2
  const bedroomsVal =
    Number(row.bedrooms ?? meta.bedrooms) || Math.max(1, roomsVal - 1)

  const unifiedPublishedAt =
    row.approved_at || meta.approved_at || row.created_at

  return {
    id: String(row.id),
    code,
    country,
    currency,
    project: projectHeadline,
    developer: devName,
    rawDeveloperName: devName,
    area: localizedArea,
    rawArea,
    exactStreet: row.exact_street || meta.exact_street || '',
    houseNumber: row.house_number || meta.house_number || '',
    type: row.unit_type || meta.unit_type || defaultType,
    rooms: roomsVal,
    bedrooms: Math.min(roomsVal, bedroomsVal),
    baths: Number(row.bathrooms ?? meta.bathrooms) || 1,
    size: Number(row.size ?? meta.size) || 75,
    floor: floorNum,
    totalFloors: totalFloorsVal,
    cash: requiredCash.toLocaleString('en-US'),
    cashNum: requiredCash,
    negotiable: Boolean(row.willing_to_discount),
    gain: gainStr,
    gainNum,
    marketPrice: marketPriceStr,
    marketPriceNum,
    contractPriceNum: contractPrice,
    remaining: remainingAmount.toLocaleString('en-US'),
    remainingNum: remainingAmount,
    installment: installmentNum.toLocaleString('en-US'),
    installmentNum,
    monthlyInstallmentNum: calcMonthlyEquivalent(
      installmentNum,
      installmentFreq
    ),
    installmentFreq,
    delivery: deliveryDisplayStr,
    isReady,
    contractYear: Number(row.contract_year ?? meta.contract_year) || 2024,
    featured: isFeaturedActive,
    boostTier: resolvedBoostTier,
    isUnderContract,
    viewsCount: Math.max(1, Number(row.views_count) || 1),
    createdAt: unifiedPublishedAt,
    image: validImage,
    images: validImages.length > 0 ? validImages : [validImage],
  }
}

export function OpportunityCard({
  property,
  liked,
  onToggleLike,
}: {
  property: MappedProperty
  liked: boolean
  onToggleLike: (id: string) => void
}) {
  const { t: dict } = useTranslation()
  const underContractLabel =
    (dict.unitDetailsPage as Record<string, any>)?.uiLabels
      ?.underContractBadge || enDict.unitDetailsPage.uiLabels.underContractBadge
  const waitlistHint =
    (dict.accountPages as Record<string, any>)?.offers?.waitlistBtnLabel ||
    enDict.accountPages.offers.waitlistBtnLabel

  const unifiedUnit: HomeUnitCardItem = {
    id: property.id,
    code: property.code,
    title: property.project,
    developer: property.rawDeveloperName,
    area: property.rawArea || property.area,
    unitTypeLabel: property.type,
    category: 'exit',
    price: property.cashNum,
    contractPrice: property.contractPriceNum,
    marketPrice: property.marketPriceNum,
    remainingAmount: property.remainingNum,
    gainAmount: property.gainNum,
    negotiable: property.negotiable,
    installmentAmount: property.installmentNum,
    installmentFreq: property.installmentFreq,
    deliveryText: property.delivery,
    size: property.size,
    rooms: property.rooms,
    bedrooms: property.bedrooms,
    bathrooms: property.baths,
    floor: property.floor,
    totalFloors: property.totalFloors,
    image: property.image,
    images: property.images,
    imagesCount: property.images.length,
    isFeatured: property.featured,
    boostTier: property.boostTier || (property.featured ? 'super_vip' : null),
    docsVerified: true,
    viewsCount: property.viewsCount,
    createdAt: property.createdAt,
  }

  if (!property.isUnderContract) {
    return (
      <HomePropertyCard
        unit={unifiedUnit}
        isFav={liked}
        onToggleFav={onToggleLike}
        fullWidthOnGrid={true}
      />
    )
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-[22px] border-2 border-amber-300/90 bg-amber-50/40 shadow-xs transition hover:border-amber-400">
      <Link
        href={`/opportunities/${property.id}`}
        className="flex items-center justify-between gap-2 border-b border-amber-200/90 bg-gradient-to-r from-amber-100/90 via-amber-50 to-orange-50 px-3.5 py-2 text-start"
      >
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-black text-amber-950">
          <Clock className="size-3.5 shrink-0 text-amber-600" />
          <span>{underContractLabel}</span>
        </span>
        <span className="truncate text-[10px] font-bold text-amber-800/90">
          {waitlistHint}
        </span>
      </Link>

      <div className="flex-1 [&>*]:h-full [&>*]:rounded-t-none [&>*]:border-0 [&>*]:shadow-none">
        <HomePropertyCard
          unit={unifiedUnit}
          isFav={liked}
          onToggleFav={onToggleLike}
          fullWidthOnGrid={true}
        />
      </div>
    </div>
  )
}

export function OpportunitiesBottomSections() {
  const { t: dict } = useTranslation()
  const sT = dict.opportunitiesPage.trustSection

  return (
    <section className="mt-12 border-t border-gray-200/80 pt-10 sm:mt-14 sm:pt-12">
      <h2 className="text-start text-lg font-bold text-[#0f1d40] sm:text-2xl">
        {sT.title}
      </h2>

      <div className="mt-5 grid grid-cols-1 gap-4 sm:mt-6 sm:gap-6 md:grid-cols-[1.35fr_1fr]">
        <div className="sivrce-card flex flex-col justify-between rounded-[20px] border border-gray-200/80 bg-white p-5 text-start shadow-xs sm:p-8">
          <div>
            <span className="inline-flex size-9 items-center justify-center rounded-xl bg-[#eaf8f2] text-[#007a5a] sm:size-10">
              <ShieldCheck className="size-4 sm:size-5" />
            </span>
            <h3 className="mt-3 text-sm font-bold text-[#0f1d40] sm:mt-4 sm:text-lg">
              {sT.card1Title}
            </h3>
            <p className="mt-2.5 text-xs leading-[1.9] text-gray-500 sm:mt-3 sm:text-[13px]">
              {sT.card1Desc}
            </p>
          </div>

          <div className="mt-5 sm:mt-6">
            <Link
              href="/buy"
              className="inline-flex h-10 items-center justify-center rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-6 text-xs font-bold text-white shadow-[0_6px_18px_rgba(242,140,22,0.28)] transition hover:brightness-105"
            >
              {sT.card1Btn}
            </Link>
          </div>
        </div>

        <div className="sivrce-card rounded-[20px] border border-gray-200/60 bg-white p-5 text-start shadow-xs sm:p-8">
          <h3 className="text-sm font-bold text-[#0f1d40] sm:text-base">
            {sT.card2Title}
          </h3>

          <ul className="mt-4 space-y-3 text-xs leading-relaxed text-gray-600 sm:mt-5 sm:space-y-3.5">
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-[#007a5a]" />
              <span>{sT.point1}</span>
            </li>
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-[#007a5a]" />
              <span>{sT.point2}</span>
            </li>
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-[#007a5a]" />
              <span>{sT.point3}</span>
            </li>
          </ul>
        </div>
      </div>
    </section>
  )
}