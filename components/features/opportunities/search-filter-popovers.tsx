'use client'

import {
  CONDITION_OPTIONS,
  getOptionLabel,
  toEnglishDigits,
} from '@/components/features/seller/seller-shared'
import { useTranslation } from '@/lib/i18n/provider'

export type SearchFiltersState = {
  q: string
  propertyType: string
  location: string
  locationDisplay: string
  minPrice: string
  maxPrice: string
  rooms: string
  minArea: string
  maxArea: string
  vipTier: string
  bathrooms: string
  minFloor: string
  maxFloor: string
  condition: string
  buildingStatus: string
  buildingSeries: string
  floorType: string
  heating: string
  quickTag: string
}

function sanitizePositiveInt(raw: string): string {
  return toEnglishDigits(raw).replace(/[^0-9]/g, '')
}

export function PriceFilterPanel({
  filters,
  updateFilter,
  maxCash,
  setMaxCash,
  maxInstallment,
  setMaxInstallment,
  maxContractPrice,
  setMaxContractPrice,
  tFilters,
}: {
  filters: SearchFiltersState
  updateFilter: <K extends keyof SearchFiltersState>(
    key: K,
    val: SearchFiltersState[K]
  ) => void
  maxCash: string
  setMaxCash: (v: string) => void
  maxInstallment: string
  setMaxInstallment: (v: string) => void
  maxContractPrice: string
  setMaxContractPrice: (v: string) => void
  tFilters: Record<string, any>
  isAr?: boolean
}) {
  const { t: dict } = useTranslation()
  const pT = dict.opportunitiesPage.popovers

  const handleSyncMaxCash = (rawVal: string) => {
    const clean = sanitizePositiveInt(rawVal)
    updateFilter('maxPrice', clean)
    setMaxCash(clean)
  }

  return (
    <div className="mt-3 space-y-4 rounded-2xl border border-slate-200/90 bg-[#f8fafc] p-4 shadow-sm animate-in fade-in slide-in-from-top-1 duration-150">
      <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
        <div className="flex flex-1 items-center gap-2.5">
          <input
            type="text"
            inputMode="numeric"
            dir="ltr"
            value={filters.minPrice}
            onChange={(e) =>
              updateFilter('minPrice', sanitizePositiveInt(e.target.value))
            }
            placeholder={tFilters.minCashPlaceholder || pT.minCashPlaceholder}
            className="h-11 w-full rounded-xl border border-slate-200 bg-white px-4 text-center text-xs font-bold text-[#0f1d40] focus:border-[#0f1d40] focus:outline-none sm:text-sm"
          />
          <span className="font-bold text-slate-300">—</span>
          <input
            type="text"
            inputMode="numeric"
            dir="ltr"
            value={filters.maxPrice}
            onChange={(e) => handleSyncMaxCash(e.target.value)}
            placeholder={tFilters.maxCashPlaceholder || pT.maxCashPlaceholder}
            className="h-11 w-full rounded-xl border border-slate-200 bg-white px-4 text-center text-xs font-bold text-[#0f1d40] focus:border-[#0f1d40] focus:outline-none sm:text-sm"
          />
        </div>
        <span className="inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-[#0f1d40] px-4 text-xs font-bold text-white shadow-2xs">
          USD ($)
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 border-t border-slate-200/70 pt-3.5 sm:grid-cols-3">
        <div className="text-start">
          <label className="mb-1 block text-[11px] font-bold text-[#0f1d40]">
            {tFilters.maxCashLabel}
          </label>
          <div className="relative">
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={maxCash}
              onChange={(e) => handleSyncMaxCash(e.target.value)}
              placeholder="0"
              className="h-10 w-full rounded-xl border border-slate-200 bg-white pr-3 pl-10 text-left text-xs font-bold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none"
            />
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-xs font-bold text-slate-400">
              $
            </span>
          </div>
        </div>

        <div className="text-start">
          <label className="mb-1 block text-[11px] font-bold text-[#0f1d40]">
            {tFilters.maxInstLabel}
          </label>
          <div className="relative">
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={maxInstallment}
              onChange={(e) =>
                setMaxInstallment(sanitizePositiveInt(e.target.value))
              }
              placeholder="0"
              className="h-10 w-full rounded-xl border border-slate-200 bg-white pr-3 pl-10 text-left text-xs font-bold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none"
            />
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-xs font-bold text-slate-400">
              $
            </span>
          </div>
        </div>

        <div className="text-start">
          <label className="mb-1 block text-[11px] font-bold text-[#0f1d40]">
            {tFilters.maxContractPriceLabel}
          </label>
          <div className="relative">
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={maxContractPrice}
              onChange={(e) =>
                setMaxContractPrice(sanitizePositiveInt(e.target.value))
              }
              placeholder="0"
              className="h-10 w-full rounded-xl border border-slate-200 bg-white pr-3 pl-10 text-left text-xs font-bold text-[#0f1d40] focus:border-[#007a5a] focus:outline-none"
            />
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-xs font-bold text-slate-400">
              $
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

export function RoomsFilterPanel({
  filters,
  updateFilter,
  setMinRoomsIdx,
}: {
  filters: SearchFiltersState
  updateFilter: <K extends keyof SearchFiltersState>(
    key: K,
    val: SearchFiltersState[K]
  ) => void
  setMinRoomsIdx: (idx: number) => void
}) {
  return (
    <div className="mt-3 flex justify-center rounded-2xl border border-slate-200/90 bg-[#f8fafc] p-3.5 shadow-sm animate-in fade-in slide-in-from-top-1 duration-150">
      <div className="flex flex-wrap items-center gap-2.5">
        {['1', '2', '3', '4', '+5'].map((num, idx) => {
          const cleanVal = num.replace('+', '')
          const active = filters.rooms === cleanVal
          return (
            <button
              key={num}
              type="button"
              onClick={() => {
                const nextVal = active ? '' : cleanVal
                updateFilter('rooms', nextVal)
                setMinRoomsIdx(nextVal ? idx + 1 : 0)
              }}
              className={`flex size-10 items-center justify-center rounded-full border text-xs font-bold transition ${
                active
                  ? 'border-[#0f1d40] bg-[#0f1d40] text-white shadow-xs'
                  : 'border-slate-200 bg-white text-[#0f1d40] hover:border-slate-300'
              }`}
            >
              {num}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function AreaFilterPanel({
  filters,
  updateFilter,
}: {
  filters: SearchFiltersState
  updateFilter: <K extends keyof SearchFiltersState>(
    key: K,
    val: SearchFiltersState[K]
  ) => void
  isAr?: boolean
}) {
  const { t: dict } = useTranslation()
  const pT = dict.opportunitiesPage.popovers

  return (
    <div className="mt-3 rounded-2xl border border-slate-200/90 bg-[#f8fafc] p-3.5 shadow-sm animate-in fade-in slide-in-from-top-1 duration-150">
      <div className="flex items-center gap-2.5">
        <input
          type="text"
          inputMode="numeric"
          dir="ltr"
          value={filters.minArea}
          onChange={(e) =>
            updateFilter('minArea', sanitizePositiveInt(e.target.value))
          }
          placeholder={pT.minWord}
          className="h-11 w-full rounded-xl border border-slate-200 bg-white px-4 text-center text-xs font-bold text-[#0f1d40] focus:border-[#0f1d40] focus:outline-none sm:text-sm"
        />
        <span className="font-bold text-slate-300">—</span>
        <input
          type="text"
          inputMode="numeric"
          dir="ltr"
          value={filters.maxArea}
          onChange={(e) =>
            updateFilter('maxArea', sanitizePositiveInt(e.target.value))
          }
          placeholder={pT.maxWord}
          className="h-11 w-full rounded-xl border border-slate-200 bg-white px-4 text-center text-xs font-bold text-[#0f1d40] focus:border-[#0f1d40] focus:outline-none sm:text-sm"
        />
        <span className="shrink-0 px-2 text-xs font-bold text-slate-400">
          {pT.sqmUnit}
        </span>
      </div>
    </div>
  )
}

export function MoreFiltersMegaPanel({
  filters,
  updateFilter,
  selectedTypes,
  toggleType,
  localizedTypes,
  deliveryStatusIdx,
  setDeliveryStatusIdx,
  deliveryYearIdx,
  setDeliveryYearIdx,
  contractYearIdx,
  setContractYearIdx,
  tFilters,
  onClearAll,
  onClose,
}: {
  filters: SearchFiltersState
  updateFilter: <K extends keyof SearchFiltersState>(
    key: K,
    val: SearchFiltersState[K]
  ) => void
  selectedTypes: string[]
  toggleType: (tp: string) => void
  localizedTypes: string[]
  deliveryStatusIdx: number
  setDeliveryStatusIdx: (idx: number) => void
  deliveryYearIdx: number
  setDeliveryYearIdx: (idx: number) => void
  contractYearIdx: number
  setContractYearIdx: (idx: number) => void
  tFilters: Record<string, any>
  onClearAll: () => void
  onClose: () => void
  isAr?: boolean
}) {
  const { t: dict, locale } = useTranslation()
  const pT = dict.opportunitiesPage.popovers

  const pillClass = (active: boolean) =>
    `rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
      active
        ? 'border-[#0f1d40] bg-[#0f1d40] text-white shadow-2xs'
        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
    }`

  return (
    <div className="mt-3 space-y-5 rounded-3xl border border-slate-200/90 bg-white p-5 text-start shadow-lg animate-in fade-in slide-in-from-top-2 duration-150 sm:p-6">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <div>
          <span className="mb-2 block text-xs font-bold text-slate-400">
            {pT.boostStatusLabel}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {['SUPER VIP', '+VIP'].map((tier) => {
              const active = filters.vipTier === tier
              return (
                <button
                  key={tier}
                  type="button"
                  onClick={() => updateFilter('vipTier', active ? '' : tier)}
                  className={
                    tier === 'SUPER VIP'
                      ? `rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                          active
                            ? 'border-[#e06d10] bg-gradient-to-r from-[#f2a516] to-[#e06d10] text-white shadow-2xs'
                            : 'border-amber-200 bg-amber-50/70 text-[#b45309] hover:bg-amber-100/70'
                        }`
                      : pillClass(active)
                  }
                >
                  {tier}
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <span className="mb-2 block text-xs font-bold text-slate-400">
            {pT.bathroomsLabel}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {['+1', '+2', '+3', '+4'].map((b) => {
              const clean = b.replace('+', '')
              const active = filters.bathrooms === clean
              return (
                <button
                  key={b}
                  type="button"
                  onClick={() => updateFilter('bathrooms', active ? '' : clean)}
                  className={`flex size-9 items-center justify-center rounded-full border text-xs font-bold transition ${
                    active
                      ? 'border-[#0f1d40] bg-[#0f1d40] text-white'
                      : 'border-slate-200 bg-slate-50 text-[#0f1d40] hover:border-slate-300'
                  }`}
                >
                  {b}
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <span className="mb-2 block text-xs font-bold text-slate-400">
            {pT.floorLabel}
          </span>
          <div className="flex items-center gap-2">
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={filters.minFloor}
              onChange={(e) =>
                updateFilter('minFloor', sanitizePositiveInt(e.target.value))
              }
              placeholder={pT.minWord}
              className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-center text-xs font-bold text-[#0f1d40] focus:border-[#0f1d40] focus:bg-white focus:outline-none"
            />
            <span className="text-slate-300">—</span>
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={filters.maxFloor}
              onChange={(e) =>
                updateFilter('maxFloor', sanitizePositiveInt(e.target.value))
              }
              placeholder={pT.maxWord}
              className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-center text-xs font-bold text-[#0f1d40] focus:border-[#0f1d40] focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      </div>

      <div className="border-t border-slate-100 pt-4">
        <span className="mb-2 block text-xs font-bold text-slate-400">
          {tFilters.unitTypeLabel}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {localizedTypes.map((type) => {
            const active = selectedTypes.includes(type)
            return (
              <button
                key={type}
                type="button"
                onClick={() => toggleType(type)}
                className={pillClass(active)}
              >
                {type}
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 md:grid-cols-3">
        <div>
          <span className="mb-2 block text-xs font-bold text-slate-400">
            {tFilters.deliveryLabel}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {tFilters.deliveryStatuses.map((status: string, idx: number) => (
              <button
                key={status}
                type="button"
                onClick={() => setDeliveryStatusIdx(idx)}
                className={pillClass(deliveryStatusIdx === idx)}
              >
                {status}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-2 block text-xs font-bold text-slate-400">
            {tFilters.deliveryYearLabel}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {tFilters.deliveryYears.map((yr: string, idx: number) => (
              <button
                key={yr}
                type="button"
                onClick={() => setDeliveryYearIdx(idx)}
                className={pillClass(deliveryYearIdx === idx)}
              >
                {yr}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-2 block text-xs font-bold text-slate-400">
            {tFilters.contractYearLabel}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {tFilters.contractYears.map((yr: string, idx: number) => (
              <button
                key={yr}
                type="button"
                onClick={() => setContractYearIdx(idx)}
                className={pillClass(contractYearIdx === idx)}
              >
                {yr}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="border-t border-slate-100 pt-4">
        <span className="mb-2 block text-xs font-bold text-slate-400">
          {pT.conditionLabel}
        </span>
        <div className="flex flex-wrap gap-2">
          {CONDITION_OPTIONS.map((c) => {
            const active = filters.condition === c.id
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => updateFilter('condition', active ? '' : c.id)}
                className={pillClass(active)}
              >
                {getOptionLabel(c, locale)}
              </button>
            )
          })}
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-slate-100 pt-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-[#007a5a] px-6 py-2 text-xs font-bold text-white transition hover:bg-[#006248]"
          >
            {tFilters.showResultsBtn}
          </button>
          <button
            type="button"
            onClick={onClearAll}
            className="text-xs font-semibold text-slate-500 hover:text-[#0f1d40]"
          >
            {tFilters.clearAllBtn}
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="text-xs font-semibold text-slate-400 hover:text-slate-700"
        >
          {tFilters.hideBtn}
        </button>
      </div>
    </div>
  )
}