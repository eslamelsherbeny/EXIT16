'use client'

import React, { useMemo, useRef } from 'react'
import Link from 'next/link'
import {
  ArrowDown,
  Bath,
  Bookmark,
  Building,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crown,
  Flame,
  Gem,
  Grid2X2,
  Home,
  Hotel,
  Layers,
  MapPin,
  Mountain,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Store,
  Trees,
  Waves,
  X,
} from 'lucide-react'
import {
  getOptionLabel,
  PROPERTY_KINDS,
} from '@/components/features/seller/seller-shared'
import { SivrceLocationModalPicker } from '@/components/features/seller/seller-location-modal'
import {
  AreaFilterPanel,
  MoreFiltersMegaPanel,
  PriceFilterPanel,
  RoomsFilterPanel,
  type SearchFiltersState,
} from '@/components/features/opportunities/search-filter-popovers'
import { getLocalizedGeorgiaAreaName } from '@/components/shared/georgia-areas'
import enDict from '@/dictionaries/en.json'
import { DICTIONARIES, type LocaleCode } from '@/lib/i18n/provider'

// سحب __unit_meta فقط بدون تعريض روابط العقود أو جوازات السفر داخل عمود documents
export const PUBLIC_SAFE_UNIT_COLUMNS =
  'id, code, project_name, developer_name, area, exact_street, house_number, cadastral_code, unit_type, size, garden_size, rooms, bedrooms, bathrooms, floor_number, total_floors, finishing, delivery_status, delivery_month, delivery_year, features, video_url, tour_3d_url, allow_online_viewing, description, contract_price, paid_amount, market_price, price_per_sqm, installment_amount, installment_frequency, contract_month, contract_year, years_left, willing_to_discount, discount_amount, images, status, is_featured, boost_tier, featured_until, docs_verified, views_count, approved_at, created_at, unit_meta:documents->__unit_meta'

export const CORE_SAFE_UNIT_COLUMNS =
  'id, project_name, developer_name, area, unit_type, size, rooms, bathrooms, finishing, delivery_status, features, description, contract_price, paid_amount, market_price, installment_amount, installment_frequency, contract_year, years_left, willing_to_discount, discount_amount, images, status, created_at'

export function localizePropertyTypeLabel(
  rawType: string,
  locale: LocaleCode
): string {
  const typesShort =
    DICTIONARIES[locale]?.common?.unitTypesShort || enDict.common.unitTypesShort
  const lower = (rawType || '').toLowerCase()

  if (
    lower.includes('studio') ||
    rawType.includes('استوديو') ||
    lower.includes('студия') ||
    rawType.includes('სტუდიო')
  ) {
    return typesShort.studio
  }
  if (
    lower.includes('hotel') ||
    rawType.includes('فندق') ||
    lower.includes('апарт') ||
    rawType.includes('აპარტ')
  ) {
    return typesShort.aparthotel
  }
  if (
    lower.includes('house') ||
    lower.includes('villa') ||
    rawType.includes('فيلا') ||
    rawType.includes('منزل')
  ) {
    return typesShort.villa
  }
  if (
    lower.includes('cottage') ||
    lower.includes('chalet') ||
    rawType.includes('شاليه') ||
    rawType.includes('كوخ')
  ) {
    return typesShort.cottage
  }
  if (lower.includes('commercial') || rawType.includes('تجاري')) {
    return typesShort.commercial
  }
  if (lower.includes('land') || rawType.includes('أرض')) {
    return typesShort.land
  }
  return typesShort.apartment
}

export function InlineAdSlotCard({
  uT,
  tierLabel,
}: {
  uT: Record<string, any>
  tierLabel?: string
}) {
  return (
    <div className="group relative flex h-full flex-col justify-between overflow-hidden rounded-[22px] border border-slate-200/90 bg-white shadow-xs transition-all duration-500 hover:-translate-y-1.5 hover:border-[#f2a516]/70 hover:shadow-[0_20px_40px_rgba(15,29,64,0.13)]">
      <div>
        <div className="relative flex h-[200px] w-full items-center justify-center overflow-hidden bg-gradient-to-br from-[#0f1d40] via-[#172554] to-[#0b132b]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-10 -left-10 size-40 animate-pulse rounded-full bg-[#f2a516]/20 blur-2xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-10 -bottom-10 size-40 animate-pulse rounded-full bg-[#007a5a]/20 blur-2xl"
          />

          <div className="relative flex size-28 items-center justify-center">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 animate-[ping_3.2s_cubic-bezier(0,0,0.2,1)_infinite] rounded-full border border-[#f2a516]/30 bg-[#f2a516]/5"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-1.5 animate-[spin_14s_linear_infinite] rounded-full border border-dashed border-white/20"
            />
            <div className="relative flex size-22 items-center justify-center rounded-full border border-white/15 bg-white/5 backdrop-blur-xs transition-transform duration-500 group-hover:scale-110">
              <div className="flex size-14 items-center justify-center rounded-full border border-[#f2a516]/45 bg-gradient-to-br from-[#f2a516]/25 to-[#e06d10]/20 shadow-[0_0_25px_rgba(242,165,22,0.4)]">
                <Sparkles className="size-6 animate-pulse text-[#f2a516] transition-transform duration-500 group-hover:rotate-12 group-hover:scale-110" />
              </div>
            </div>
          </div>

          {tierLabel && (
            <span className="absolute top-3 start-3 inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-3 py-1 text-[10px] font-black text-white shadow-md">
              <Crown className="size-3 animate-bounce" />
              <span>{tierLabel}</span>
            </span>
          )}

          <span className="absolute end-3 bottom-3 rounded-full border border-white/15 bg-black/55 px-3 py-1 text-[10.5px] font-bold text-white backdrop-blur-xs">
            {uT.adCardBadge}
          </span>
        </div>

        <div className="p-5 text-start">
          <h3 className="text-base font-black text-[#0f1d40] transition-colors group-hover:text-[#e06d10] sm:text-lg">
            {uT.adCardTitle}
          </h3>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            {uT.adCardSub}
          </p>

          <ul className="mt-4 space-y-2 text-xs font-semibold text-slate-600">
            <li className="flex items-center gap-2">
              <span className="size-1.5 shrink-0 rounded-full bg-[#f2a516] shadow-[0_0_8px_#f2a516]" />
              <span>{uT.adBullet1}</span>
            </li>
            <li className="flex items-center gap-2">
              <span className="size-1.5 shrink-0 rounded-full bg-[#f2a516] shadow-[0_0_8px_#f2a516]" />
              <span>{uT.adBullet2}</span>
            </li>
            <li className="flex items-center gap-2">
              <span className="size-1.5 shrink-0 rounded-full bg-[#f2a516] shadow-[0_0_8px_#f2a516]" />
              <span>{uT.adBullet3}</span>
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-slate-100 px-5 py-3.5 text-start">
        <Link
          href="/#boost-packages-section"
          className="inline-flex h-10 items-center justify-center rounded-full bg-gradient-to-r from-[#f2a516] to-[#e06d10] px-5 text-xs font-extrabold text-white shadow-[0_6px_18px_rgba(242,140,22,0.32)] transition-all duration-300 hover:scale-105 hover:brightness-105"
        >
          {uT.adCardBtn}
        </Link>
      </div>
    </div>
  )
}

export function getQuickCategoryChips(uT: Record<string, any>) {
  return [
    {
      id: '',
      label: uT.chips.all,
      icon: Grid2X2,
      feature: '',
      type: '',
    },
    {
      id: 'Apartment',
      label: uT.chips.apartments,
      icon: Building2,
      feature: '',
      type: 'Apartment',
    },
    {
      id: 'Private house',
      label: uT.chips.houses,
      icon: Home,
      feature: '',
      type: 'Private house',
    },
    {
      id: 'Cottage',
      label: uT.chips.cottages,
      icon: Trees,
      feature: '',
      type: 'Cottage',
    },
    {
      id: 'luxury',
      label: uT.chips.luxury,
      icon: Gem,
      feature: 'Panoramic view',
      type: '',
    },
    {
      id: 'ready',
      label: uT.chips.ready,
      icon: Calendar,
      feature: '',
      type: '',
    },
    {
      id: 'under_const',
      label: uT.chips.underConst,
      icon: Building,
      feature: '',
      type: '',
    },
    {
      id: 'sea',
      label: uT.chips.sea,
      icon: Waves,
      feature: 'Sea view',
      type: '',
    },
    {
      id: 'pool',
      label: uT.chips.pool,
      icon: Sparkles,
      feature: 'Pool',
      type: '',
    },
    {
      id: 'jacuzzi',
      label: uT.chips.jacuzzi,
      icon: Bath,
      feature: 'Jacuzzi',
      type: '',
    },
    {
      id: 'ski',
      label: uT.chips.ski,
      icon: Mountain,
      feature: 'Ski access',
      type: '',
    },
    {
      id: 'Land',
      label: uT.chips.land,
      icon: MapPin,
      feature: '',
      type: 'Land',
    },
    {
      id: 'Commercial',
      label: uT.chips.commercial,
      icon: Store,
      feature: '',
      type: 'Commercial',
    },
    {
      id: 'Hotel',
      label: uT.chips.hotel,
      icon: Hotel,
      feature: '',
      type: 'Hotel',
    },
  ]
}

export function OpportunitiesFilterSection({
  t,
  uT,
  activeLocale,
  dir,
  isAr,
  search,
  setSearch,
  areaQuery,
  setAreaQuery,
  negotiable,
  setNegotiable,
  sortIdx,
  setSortIdx,
  strictDateSort,
  setStrictDateSort,
  maxCash,
  setMaxCash,
  maxInstallment,
  setMaxInstallment,
  maxContractPrice,
  setMaxContractPrice,
  selectedTypes,
  toggleType,
  localizedTypes,
  selectedFeature,
  setSelectedFeature,
  activeCategoryLabel,
  setActiveCategoryLabel,
  deliveryStatusIdx,
  setDeliveryStatusIdx,
  deliveryYearIdx,
  setDeliveryYearIdx,
  contractYearIdx,
  setContractYearIdx,
  minRoomsIdx,
  setMinRoomsIdx,
  sivrceFilters,
  updateSivrceFilter,
  openPanel,
  setOpenPanel,
  activeFilterCount,
  availableUnitsCount,
  savedSearchToast,
  onSaveSearch,
  setViewMode,
  clearAll,
}: {
  t: Record<string, any>
  uT: Record<string, any>
  activeLocale: LocaleCode
  dir: 'rtl' | 'ltr'
  isAr: boolean
  search: string
  setSearch: (v: string) => void
  areaQuery: string
  setAreaQuery: (v: string) => void
  negotiable: boolean
  setNegotiable: (v: boolean) => void
  sortIdx: number
  setSortIdx: (v: number) => void
  strictDateSort: boolean
  setStrictDateSort: (v: boolean) => void
  maxCash: string
  setMaxCash: (v: string) => void
  maxInstallment: string
  setMaxInstallment: (v: string) => void
  maxContractPrice: string
  setMaxContractPrice: (v: string) => void
  selectedTypes: string[]
  toggleType: (tp: string) => void
  localizedTypes: string[]
  selectedFeature: string
  setSelectedFeature: (v: string) => void
  activeCategoryLabel: string
  setActiveCategoryLabel: (v: string) => void
  deliveryStatusIdx: number
  setDeliveryStatusIdx: (v: number) => void
  deliveryYearIdx: number
  setDeliveryYearIdx: (v: number) => void
  contractYearIdx: number
  setContractYearIdx: (v: number) => void
  minRoomsIdx: number
  setMinRoomsIdx: (v: number) => void
  sivrceFilters: SearchFiltersState
  updateSivrceFilter: <K extends keyof SearchFiltersState>(
    key: K,
    val: SearchFiltersState[K]
  ) => void
  openPanel: null | 'type' | 'price' | 'rooms' | 'area' | 'more'
  setOpenPanel: (
    p: null | 'type' | 'price' | 'rooms' | 'area' | 'more'
  ) => void
  activeFilterCount: number
  availableUnitsCount: number
  savedSearchToast: boolean
  onSaveSearch: () => void
  setViewMode: (m: 'list' | 'map2d' | 'map3d') => void
  clearAll: () => void
}) {
  const chipsScrollRef = useRef<HTMLDivElement>(null)
  const quickCategoryChips = useMemo(() => getQuickCategoryChips(uT), [uT])

  const typeMenuOptions = useMemo(() => {
    return [
      { id: '', label: uT.allTypesOption },
      ...PROPERTY_KINDS.map((k) => ({
        id: k.id,
        label: getOptionLabel(k, activeLocale),
      })),
    ]
  }, [uT.allTypesOption, activeLocale])

  const selectedTypeDisplay = useMemo(() => {
    if (sivrceFilters.propertyType) {
      const found = PROPERTY_KINDS.find(
        (k) => k.id === sivrceFilters.propertyType
      )
      if (found) return getOptionLabel(found, activeLocale)
      return sivrceFilters.propertyType
    }
    return selectedTypes[0] || t.filters.unitTypeLabel
  }, [
    sivrceFilters.propertyType,
    selectedTypes,
    activeLocale,
    t.filters.unitTypeLabel,
  ])

  const activeFilterBtnClass =
    'border-[#0f1d40] bg-[#0f1d40]/5 text-[#0f1d40]'
  const idleFilterBtnClass =
    'border-slate-200 bg-slate-50/70 text-[#0f1d40] hover:bg-slate-100'

  return (
    <>
      <section className="mt-5 rounded-[22px] border border-slate-200/90 bg-white p-3 shadow-xs sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-[230px] flex-1 items-center gap-2 rounded-full bg-slate-100/80 py-1 ps-3.5 pe-1.5">
            <Search className="size-4 shrink-0 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.filters.searchPlaceholder}
              className="h-8 w-full bg-transparent text-xs font-semibold text-[#0f1d40] placeholder:text-slate-400 focus:outline-none sm:text-[13px]"
            />
            <button
              type="button"
              onClick={() => setOpenPanel(null)}
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full bg-[#0f1d40] px-4 text-xs font-bold text-white shadow-2xs transition hover:bg-[#1e3a8a]"
            >
              <Search className="size-3" />
              <span>{uT.searchBtn}</span>
            </button>
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() =>
                setOpenPanel(openPanel === 'type' ? null : 'type')
              }
              className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition ${
                sivrceFilters.propertyType || selectedTypes.length > 0
                  ? activeFilterBtnClass
                  : idleFilterBtnClass
              }`}
            >
              <Layers className="size-3.5 text-slate-400" />
              <span>{selectedTypeDisplay}</span>
              <ChevronDown className="size-3 text-slate-400" />
            </button>

            {openPanel === 'type' && (
              <div className="absolute start-0 top-11 z-40 w-56 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xl">
                {typeMenuOptions.map((tp) => (
                  <button
                    key={tp.id || 'all'}
                    type="button"
                    onClick={() => {
                      updateSivrceFilter('propertyType', tp.id)
                      setActiveCategoryLabel(tp.id ? tp.label : '')
                      setOpenPanel(null)
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold ${
                      sivrceFilters.propertyType === tp.id
                        ? 'bg-[#eaf8f2] font-bold text-[#007a5a]'
                        : 'text-[#0f1d40] hover:bg-slate-50'
                    }`}
                  >
                    <span>{tp.label}</span>
                    {sivrceFilters.propertyType === tp.id && (
                      <Check className="size-3.5 text-[#007a5a]" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <SivrceLocationModalPicker
            value={areaQuery}
            displayText={
              areaQuery
                ? getLocalizedGeorgiaAreaName(areaQuery, activeLocale)
                : ''
            }
            showEverywhereOption={true}
            onSelectLocation={({ areaId, displayLabel }) => {
              setAreaQuery(areaId)
              updateSivrceFilter('location', areaId)
              updateSivrceFilter('locationDisplay', displayLabel)
            }}
            customTrigger={({ onClick, resolvedDisplay }) => (
              <button
                type="button"
                onClick={onClick}
                className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition ${
                  areaQuery ? activeFilterBtnClass : idleFilterBtnClass
                }`}
              >
                <MapPin className="size-3.5 text-slate-400" />
                <span>{resolvedDisplay || uT.everywhereBtn}</span>
              </button>
            )}
          />

          <button
            type="button"
            onClick={() =>
              setOpenPanel(openPanel === 'price' ? null : 'price')
            }
            className={`inline-flex h-9 items-center gap-1 rounded-full border px-3.5 text-xs font-bold transition ${
              openPanel === 'price' ||
              sivrceFilters.minPrice ||
              sivrceFilters.maxPrice ||
              maxCash ||
              maxInstallment ||
              maxContractPrice
                ? activeFilterBtnClass
                : idleFilterBtnClass
            }`}
          >
            <span>{uT.cashAndInstallmentsBtn}</span>
            <ChevronDown className="size-3" />
          </button>

          <button
            type="button"
            onClick={() =>
              setOpenPanel(openPanel === 'rooms' ? null : 'rooms')
            }
            className={`inline-flex h-9 items-center gap-1 rounded-full border px-3.5 text-xs font-bold transition ${
              openPanel === 'rooms' || sivrceFilters.rooms || minRoomsIdx > 0
                ? activeFilterBtnClass
                : idleFilterBtnClass
            }`}
          >
            <span>
              {sivrceFilters.rooms
                ? `${sivrceFilters.rooms} ${t.card.roomsWord}`
                : uT.roomsBtn}
            </span>
            <ChevronDown className="size-3" />
          </button>

          <button
            type="button"
            onClick={() => setOpenPanel(openPanel === 'area' ? null : 'area')}
            className={`inline-flex h-9 items-center gap-1 rounded-full border px-3.5 text-xs font-bold transition ${
              openPanel === 'area' ||
              sivrceFilters.minArea ||
              sivrceFilters.maxArea
                ? activeFilterBtnClass
                : idleFilterBtnClass
            }`}
          >
            <span>{uT.areaBtn}</span>
            <ChevronDown className="size-3" />
          </button>

          <button
            type="button"
            onClick={() => setOpenPanel(openPanel === 'more' ? null : 'more')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition ${
              openPanel === 'more' || activeFilterCount > 0
                ? activeFilterBtnClass
                : idleFilterBtnClass
            }`}
          >
            <SlidersHorizontal className="size-3.5" />
            <span>{t.filters.advancedFilterBtn}</span>
            {activeFilterCount > 0 && (
              <span className="flex size-4.5 items-center justify-center rounded-full bg-[#0f1d40] text-[10px] font-bold text-white">
                {activeFilterCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setNegotiable(!negotiable)}
            className={`inline-flex h-9 items-center gap-1 rounded-full border px-3.5 text-xs font-bold transition ${
              negotiable
                ? 'border-[#e06d10] bg-amber-50/70 text-[#b45309]'
                : idleFilterBtnClass
            }`}
          >
            <span>{t.filters.negotiableBtn}</span>
            <ArrowDown className="size-3 text-[#e06d10]" />
          </button>

          <button
            type="button"
            onClick={clearAll}
            className="flex size-9 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-[#0f1d40]"
            title={t.filters.clearAllBtn}
          >
            <RotateCcw className="size-4" />
          </button>
        </div>

        {openPanel === 'price' && (
          <PriceFilterPanel
            filters={sivrceFilters}
            updateFilter={updateSivrceFilter}
            maxCash={maxCash}
            setMaxCash={setMaxCash}
            maxInstallment={maxInstallment}
            setMaxInstallment={setMaxInstallment}
            maxContractPrice={maxContractPrice}
            setMaxContractPrice={setMaxContractPrice}
            tFilters={t.filters}
            isAr={isAr}
          />
        )}
        {openPanel === 'rooms' && (
          <RoomsFilterPanel
            filters={sivrceFilters}
            updateFilter={updateSivrceFilter}
            setMinRoomsIdx={setMinRoomsIdx}
          />
        )}
        {openPanel === 'area' && (
          <AreaFilterPanel
            filters={sivrceFilters}
            updateFilter={updateSivrceFilter}
            isAr={isAr}
          />
        )}
        {openPanel === 'more' && (
          <MoreFiltersMegaPanel
            filters={sivrceFilters}
            updateFilter={updateSivrceFilter}
            selectedTypes={selectedTypes}
            toggleType={toggleType}
            localizedTypes={localizedTypes}
            deliveryStatusIdx={deliveryStatusIdx}
            setDeliveryStatusIdx={setDeliveryStatusIdx}
            deliveryYearIdx={deliveryYearIdx}
            setDeliveryYearIdx={setDeliveryYearIdx}
            contractYearIdx={contractYearIdx}
            setContractYearIdx={setContractYearIdx}
            tFilters={t.filters}
            onClearAll={clearAll}
            onClose={() => setOpenPanel(null)}
            isAr={isAr}
          />
        )}
      </section>

      <div className="relative mt-3 flex items-center">
        <div
          ref={chipsScrollRef}
          className="flex items-center gap-2 overflow-x-auto py-1.5 pe-10 no-scrollbar"
        >
          <button
            type="button"
            onClick={() =>
              updateSivrceFilter(
                'vipTier',
                sivrceFilters.vipTier === 'SUPER VIP' ? '' : 'SUPER VIP'
              )
            }
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-extrabold transition ${
              sivrceFilters.vipTier === 'SUPER VIP'
                ? 'border-[#e06d10] bg-gradient-to-r from-[#f2a516] to-[#e06d10] text-white shadow-2xs'
                : 'border-amber-200 bg-amber-50/75 text-[#b45309] hover:bg-amber-100/75'
            }`}
          >
            <Crown className="size-3.5" />
            <span>SUPER VIP</span>
          </button>

          <button
            type="button"
            onClick={() =>
              updateSivrceFilter(
                'vipTier',
                sivrceFilters.vipTier === '+VIP' ? '' : '+VIP'
              )
            }
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-extrabold transition ${
              sivrceFilters.vipTier === '+VIP'
                ? 'border-[#0f1d40] bg-[#0f1d40] text-white shadow-2xs'
                : 'border-slate-300/90 bg-slate-100/80 text-[#0f1d40] hover:bg-slate-200/70'
            }`}
          >
            <Flame className="size-3.5 text-[#f2a516]" />
            <span>+VIP</span>
          </button>

          {quickCategoryChips.map((chip) => {
            const Icon = chip.icon
            const active = sivrceFilters.quickTag === chip.id
            return (
              <button
                key={chip.id || 'all-chips'}
                type="button"
                onClick={() => {
                  updateSivrceFilter('quickTag', chip.id)
                  setActiveCategoryLabel(chip.id ? chip.label : '')
                  setSelectedFeature(chip.feature || '')
                  updateSivrceFilter('propertyType', chip.type || '')
                  if (chip.id === 'ready') {
                    setDeliveryStatusIdx(1)
                  } else if (chip.id === 'under_const') {
                    setDeliveryStatusIdx(2)
                  } else {
                    setDeliveryStatusIdx(0)
                  }
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-[#0f1d40] bg-[#0f1d40] font-bold text-white shadow-2xs'
                    : 'border-slate-200/80 bg-white text-slate-600 hover:border-slate-300 hover:text-[#0f1d40]'
                }`}
              >
                <Icon className="size-3.5" />
                <span>{chip.label}</span>
              </button>
            )
          })}
        </div>

        <button
          type="button"
          onClick={() =>
            chipsScrollRef.current?.scrollBy({
              left: dir === 'rtl' ? -240 : 240,
              behavior: 'smooth',
            })
          }
          className="absolute end-0 flex size-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-md hover:bg-slate-50"
        >
          {dir === 'rtl' ? (
            <ChevronLeft className="size-4" />
          ) : (
            <ChevronRight className="size-4" />
          )}
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-sm font-bold text-[#0f1d40]">
            {availableUnitsCount.toLocaleString('en-US')}{' '}
            {t.filters.availableUnitCountWord}
          </strong>

          {sivrceFilters.vipTier && (
            <button
              type="button"
              onClick={() => updateSivrceFilter('vipTier', '')}
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-extrabold text-[#b45309] transition hover:bg-amber-100"
            >
              <span>{sivrceFilters.vipTier}</span>
              <X className="size-3" />
            </button>
          )}

          {strictDateSort && (
            <button
              type="button"
              onClick={() => {
                setStrictDateSort(false)
                setActiveCategoryLabel('')
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-[#eaf8f2] px-3 py-1 text-xs font-extrabold text-[#007a5a]"
            >
              <span>{uT.newlyAddedHeading}</span>
              <X className="size-3" />
            </button>
          )}

          {negotiable && (
            <button
              type="button"
              onClick={() => setNegotiable(false)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-primary-light,#eaf8f2)] px-3 py-1 text-[11px] font-bold text-[var(--brand-primary,#007a5a)] sm:text-xs"
            >
              <span>{t.filters.negotiableBtn}</span>
              <X className="size-3" />
            </button>
          )}

          {selectedFeature && (
            <button
              type="button"
              onClick={() => {
                setSelectedFeature('')
                setActiveCategoryLabel('')
                updateSivrceFilter('quickTag', '')
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0f1d40]/5 px-3 py-1 text-[11px] font-bold text-[#0f1d40] sm:text-xs"
            >
              <span>{activeCategoryLabel || selectedFeature}</span>
              <X className="size-3" />
            </button>
          )}

          {areaQuery.trim() && (
            <button
              type="button"
              onClick={() => setAreaQuery('')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-primary-light,#eaf8f2)] px-3 py-1 text-[11px] font-bold text-[var(--brand-primary,#007a5a)] sm:text-xs"
            >
              <span>
                {t.filters.areaBadgePrefix}{' '}
                {getLocalizedGeorgiaAreaName(areaQuery, activeLocale)}
              </span>
              <X className="size-3" />
            </button>
          )}

          <button
            type="button"
            onClick={onSaveSearch}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold shadow-2xs transition ${
              savedSearchToast
                ? 'border-[#007a5a] bg-[#eaf8f2] text-[#007a5a]'
                : 'border-slate-200 bg-white text-[#0f1d40] hover:border-[#0f1d40]'
            }`}
          >
            {savedSearchToast ? (
              <Check className="size-3.5 text-[#007a5a]" />
            ) : (
              <Bookmark className="size-3.5" />
            )}
            <span>
              {savedSearchToast ? uT.searchSavedToast : uT.saveSearchBtn}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="sort-select"
              className="text-[11px] text-gray-400 sm:text-xs"
            >
              {t.filters.sortLabel}
            </label>
            <div className="relative">
              <select
                id="sort-select"
                value={sortIdx}
                onChange={(e) => {
                  const nextIdx = Number(e.target.value)
                  setSortIdx(nextIdx)
                  setStrictDateSort(nextIdx === 1)
                }}
                className="h-9 min-w-[130px] appearance-none rounded-full border border-slate-200 bg-white pr-3.5 pl-8 text-xs font-bold text-[#0f1d40] shadow-2xs focus:border-[#007a5a] focus:outline-none sm:min-w-[155px]"
              >
                {t.filters.sorts.map((item: string, idx: number) => (
                  <option key={item} value={idx}>
                    {item}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-gray-500" />
            </div>
          </div>

          <div className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="rounded-full bg-slate-100 px-3.5 py-1 text-xs font-bold text-[#0f1d40]"
            >
              {uT.listViewBtn}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('map2d')}
              className="inline-flex items-center gap-1 rounded-full px-3.5 py-1 text-xs font-bold text-slate-600 transition hover:bg-slate-50 hover:text-[#0f1d40]"
            >
              <span>{uT.map2dBtn}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setViewMode('map3d')}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0f1d40] px-4 text-xs font-bold text-white shadow-[0_6px_18px_rgba(15,29,64,0.22)] transition hover:bg-[#1e3a8a]"
          >
            <Layers className="size-3.5 text-[#f2a516]" />
            <span>{uT.map3dBtn}</span>
          </button>
        </div>
      </div>
    </>
  )
}

export function OpportunitiesPagination({
  totalPages,
  safeCurrentPage,
  pageNumbers,
  handleGoToPage,
  dir,
  uT,
}: {
  totalPages: number
  safeCurrentPage: number
  pageNumbers: number[]
  handleGoToPage: (p: number) => void
  dir: 'rtl' | 'ltr'
  uT: Record<string, any>
}) {
  if (totalPages <= 1) return null

  return (
    <nav
      aria-label="Pagination"
      className="mt-8 flex flex-wrap items-center justify-center gap-2 sm:mt-10"
    >
      <button
        type="button"
        disabled={safeCurrentPage <= 1}
        onClick={() => handleGoToPage(safeCurrentPage - 1)}
        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-bold text-[#0f1d40] shadow-2xs transition hover:border-[#0f1d40] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {dir === 'rtl' ? (
          <ChevronRight className="size-4" />
        ) : (
          <ChevronLeft className="size-4" />
        )}
        <span>{uT.prevPageBtn}</span>
      </button>

      {pageNumbers.map((pageNum) => {
        const isActive = pageNum === safeCurrentPage
        return (
          <button
            key={pageNum}
            type="button"
            onClick={() => handleGoToPage(pageNum)}
            className={`flex size-10 items-center justify-center rounded-xl border text-xs font-extrabold transition tabular-nums ${
              isActive
                ? 'border-[#007a5a] bg-[#007a5a] text-white shadow-sm'
                : 'border-slate-200 bg-white text-[#0f1d40] hover:border-[#0f1d40] hover:bg-slate-50'
            }`}
          >
            {pageNum}
          </button>
        )
      })}

      <button
        type="button"
        disabled={safeCurrentPage >= totalPages}
        onClick={() => handleGoToPage(safeCurrentPage + 1)}
        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-bold text-[#0f1d40] shadow-2xs transition hover:border-[#0f1d40] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <span>{uT.nextPageBtn}</span>
        {dir === 'rtl' ? (
          <ChevronLeft className="size-4" />
        ) : (
          <ChevronRight className="size-4" />
        )}
      </button>
    </nav>
  )
}