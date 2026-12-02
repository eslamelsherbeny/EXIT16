'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Globe, MapPin, Search, X } from 'lucide-react'

export type GeorgiaCityItem = {
  slug: string
  nameEn: string
  nameAr: string
  nameRu: string
  nameKa: string
  lat: number
  lng: number
  defaultAreaId: string
  isPriority?: boolean
  streetCount?: number
  aliases?: string[]
}

export type SupportedLocale = 'ar' | 'en' | 'ru' | 'ka'

interface GeorgiaCityComboboxProps {
  value?: string | null
  onChange: (city: GeorgiaCityItem | null) => void
  locale?: string
  showAllOption?: boolean
  placeholder?: string
  disabled?: boolean
  className?: string
}

const COPY: Record<
  SupportedLocale,
  {
    placeholder: string
    searchPlaceholder: string
    allGeorgia: string
    topCities: string
    otherCities: string
    noResults: string
    selectCityTitle: string
  }
> = {
  ar: {
    placeholder: 'اختر المدينة',
    searchPlaceholder: 'ابحث عن مدينة في جورجيا...',
    allGeorgia: 'كل مدن جورجيا',
    topCities: 'المدن الرئيسية',
    otherCities: 'باقي المدن',
    noResults: 'لا توجد مدن مطابقة',
    selectCityTitle: 'اختر المدينة',
  },
  en: {
    placeholder: 'Select city',
    searchPlaceholder: 'Search city in Georgia...',
    allGeorgia: 'All Georgia',
    topCities: 'Top Cities',
    otherCities: 'Other Cities',
    noResults: 'No matching cities',
    selectCityTitle: 'Select City',
  },
  ru: {
    placeholder: 'Выберите город',
    searchPlaceholder: 'Поиск города в Грузии...',
    allGeorgia: 'Вся Грузия',
    topCities: 'Основные города',
    otherCities: 'Другие города',
    noResults: 'Города не найдены',
    selectCityTitle: 'Выберите город',
  },
  ka: {
    placeholder: 'აირჩიეთ ქალაქი',
    searchPlaceholder: 'მოძებნეთ ქალაქი...',
    allGeorgia: 'მთელი საქართველო',
    topCities: 'მთავარი ქალაქები',
    otherCities: 'სხვა ქალაქები',
    noResults: 'ქალაქი ვერ მოიძებნა',
    selectCityTitle: 'აირჩიეთ ქალაქი',
  },
}

let cachedCities: GeorgiaCityItem[] | null = null
let citiesPromise: Promise<GeorgiaCityItem[]> | null = null

async function fetchGeorgiaCities(): Promise<GeorgiaCityItem[]> {
  if (cachedCities) return cachedCities
  if (citiesPromise) return citiesPromise

  citiesPromise = fetch('/data/georgia/cities.json')
    .then((res) => (res.ok ? res.json() : { cities: [] }))
    .then((data) => {
      const list: GeorgiaCityItem[] = Array.isArray(data?.cities)
        ? data.cities
        : []
      cachedCities = list
      citiesPromise = null
      return list
    })
    .catch(() => {
      citiesPromise = null
      return []
    })

  return citiesPromise
}

export function getLocalizedCityName(
  city: GeorgiaCityItem,
  locale: SupportedLocale
): string {
  if (locale === 'ar') return city.nameAr || city.nameEn
  if (locale === 'ru') return city.nameRu || city.nameEn
  if (locale === 'ka') return city.nameKa || city.nameEn
  return city.nameEn
}

function normalizeLocale(locale?: string): SupportedLocale {
  const code = String(locale || 'en').toLowerCase().slice(0, 2)
  if (code === 'ar' || code === 'ru' || code === 'ka') return code
  return 'en'
}

export default function GeorgiaCityCombobox({
  value,
  onChange,
  locale = 'en',
  showAllOption = false,
  placeholder,
  disabled = false,
  className = '',
}: GeorgiaCityComboboxProps) {
  const activeLocale = normalizeLocale(locale)
  const copy = COPY[activeLocale]

  const [cities, setCities] = useState<GeorgiaCityItem[]>(cachedCities || [])
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const containerRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let mounted = true
    if (!cachedCities) {
      fetchGeorgiaCities().then((list) => {
        if (mounted) setCities(list)
      })
    }
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 640
    if (!isMobile) {
      setTimeout(() => searchInputRef.current?.focus(), 50)
      return
    }
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [open])

  const selectedCity = useMemo(() => {
    if (!value) return null
    const target = String(value).toLowerCase().trim()
    return (
      cities.find(
        (c) =>
          c.slug.toLowerCase() === target ||
          c.nameEn.toLowerCase() === target ||
          c.defaultAreaId.toLowerCase() === target
      ) || null
    )
  }, [cities, value])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return cities
    return cities.filter((c) => {
      if (c.slug.toLowerCase().includes(q)) return true
      if (c.nameEn.toLowerCase().includes(q)) return true
      if (c.nameAr?.toLowerCase().includes(q)) return true
      if (c.nameRu?.toLowerCase().includes(q)) return true
      if (c.nameKa?.toLowerCase().includes(q)) return true
      if (
        Array.isArray(c.aliases) &&
        c.aliases.some((a) => a.toLowerCase().includes(q))
      ) {
        return true
      }
      return false
    })
  }, [cities, query])

  const priorityList = useMemo(
    () => filtered.filter((c) => c.isPriority),
    [filtered]
  )
  const otherList = useMemo(
    () => filtered.filter((c) => !c.isPriority),
    [filtered]
  )

  const handleChoose = (city: GeorgiaCityItem | null) => {
    onChange(city)
    setOpen(false)
    setQuery('')
  }

  const displayValue = selectedCity
    ? getLocalizedCityName(selectedCity, activeLocale)
    : showAllOption
      ? copy.allGeorgia
      : placeholder || copy.placeholder

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex h-12 w-full items-center justify-between gap-2 rounded-xl border bg-white px-3.5 text-start text-sm font-semibold transition focus:outline-none ${
          open
            ? 'border-[#2563eb] ring-2 ring-[#2563eb]/15'
            : 'border-slate-200 hover:border-slate-300'
        } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <MapPin className="size-4 shrink-0 text-[#2563eb]" />
          <span
            className={`truncate ${
              selectedCity || showAllOption
                ? 'text-[#0a1122]'
                : 'font-normal text-slate-400'
            }`}
          >
            {displayValue}
          </span>
        </span>
        <ChevronDown
          className={`size-4 shrink-0 text-slate-400 transition-transform ${
            open ? 'rotate-180 text-[#2563eb]' : ''
          }`}
        />
      </button>

      {open && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/45 p-5 backdrop-blur-[1px] sm:static sm:inset-auto sm:block sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
          <div
            onClick={() => setOpen(false)}
            className="fixed inset-0 sm:hidden"
          />

          <div className="relative z-10 flex max-h-[60dvh] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:absolute sm:top-[52px] sm:start-0 sm:z-50 sm:max-h-none sm:max-w-none">
            {/* هيدر خفيف للموبايل فقط */}
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 sm:hidden">
              <span className="text-xs font-extrabold text-[#0a1122]">
                {copy.selectCityTitle}
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* خانة البحث السريع */}
            <div className="border-b border-slate-100 p-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={copy.searchPlaceholder}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 ps-9 pe-8 text-start text-xs font-semibold text-[#0a1122] transition placeholder:font-normal placeholder:text-slate-400 focus:border-[#2563eb] focus:bg-white focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute top-1/2 end-2.5 -translate-y-1/2 rounded-full p-0.5 text-slate-400 hover:text-slate-700"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* قائمة المدن بسكرول ناعم */}
            <div className="flex-1 touch-pan-y overflow-y-auto overscroll-contain p-1.5 sm:max-h-72">
              {showAllOption && !query.trim() && (
                <button
                  type="button"
                  onClick={() => handleChoose(null)}
                  className={`mb-1 flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-start text-xs font-bold transition ${
                    !selectedCity
                      ? 'bg-blue-50 text-[#2563eb]'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Globe className="size-3.5 shrink-0" />
                    <span>{copy.allGeorgia}</span>
                  </span>
                  {!selectedCity && <Check className="size-4 shrink-0" />}
                </button>
              )}

              {priorityList.length > 0 && (
                <div className="mb-1">
                  <div className="px-3 py-1 text-[10px] font-extrabold tracking-wide text-slate-400 uppercase">
                    {copy.topCities}
                  </div>
                  {priorityList.map((city) => {
                    const isActive = selectedCity?.slug === city.slug
                    return (
                      <button
                        key={city.slug}
                        type="button"
                        onClick={() => handleChoose(city)}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-start text-sm transition ${
                          isActive
                            ? 'bg-blue-50 font-extrabold text-[#2563eb]'
                            : 'font-semibold text-[#0a1122] hover:bg-slate-50'
                        }`}
                      >
                        <span className="truncate">
                          {getLocalizedCityName(city, activeLocale)}
                        </span>
                        {isActive && (
                          <Check className="size-4 shrink-0 text-[#2563eb]" />
                        )}
                      </button>
                    )
                  })}
                </div>
              )}

              {otherList.length > 0 && (
                <div>
                  <div className="px-3 py-1 text-[10px] font-extrabold tracking-wide text-slate-400 uppercase">
                    {copy.otherCities}
                  </div>
                  {otherList.map((city) => {
                    const isActive = selectedCity?.slug === city.slug
                    return (
                      <button
                        key={city.slug}
                        type="button"
                        onClick={() => handleChoose(city)}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-start text-xs transition ${
                          isActive
                            ? 'bg-blue-50 font-extrabold text-[#2563eb]'
                            : 'font-medium text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="truncate">
                          {getLocalizedCityName(city, activeLocale)}
                        </span>
                        {isActive && (
                          <Check className="size-4 shrink-0 text-[#2563eb]" />
                        )}
                      </button>
                    )
                  })}
                </div>
              )}

              {filtered.length === 0 && (
                <div className="py-6 text-center text-xs font-medium text-slate-400">
                  {copy.noResults}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
