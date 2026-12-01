'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Globe, MapPin, Search, X } from 'lucide-react'
import {
  filterCities,
  getLocalizedCityName,
  loadGeorgiaCities,
  type GeorgiaCityItem,
} from '@/lib/georgia-streets-engine'
import { useTranslation, type LocaleCode } from '@/lib/i18n'

const COMBOBOX_COPY: Record<
  LocaleCode,
  {
    placeholder: string
    searchPlaceholder: string
    topCities: string
    otherCities: string
    allGeorgia: string
    noResults: string
  }
> = {
  ar: {
    placeholder: 'اختر المدينة...',
    searchPlaceholder: 'ابحث باسم المدينة...',
    topCities: 'أهم المدن',
    otherCities: 'باقي مدن جورجيا',
    allGeorgia: 'كل مدن جورجيا',
    noResults: 'لا توجد مدينة مطابقة',
  },
  en: {
    placeholder: 'Select city...',
    searchPlaceholder: 'Search city...',
    topCities: 'Top Cities',
    otherCities: 'Other Cities in Georgia',
    allGeorgia: 'All Cities in Georgia',
    noResults: 'No matching city found',
  },
  ru: {
    placeholder: 'Выберите город...',
    searchPlaceholder: 'Поиск города...',
    topCities: 'Основные города',
    otherCities: 'Другие города Грузии',
    allGeorgia: 'Все города Грузии',
    noResults: 'Город не найден',
  },
  ka: {
    placeholder: 'აირჩიეთ ქალაქი...',
    searchPlaceholder: 'ქალაქის ძებნა...',
    topCities: 'მთავარი ქალაქები',
    otherCities: 'საქართველოს სხვა ქალაქები',
    allGeorgia: 'საქართველოს ყველა ქალაქი',
    noResults: 'ქალაქი ვერ მოიძებნა',
  },
}

export function GeorgiaCityCombobox({
  selectedCitySlug,
  onSelectCity,
  showAllOption = false,
  placeholder,
  error,
  className = '',
}: {
  selectedCitySlug: string
  onSelectCity: (city: GeorgiaCityItem | null) => void
  showAllOption?: boolean
  placeholder?: string
  error?: string
  className?: string
}) {
  const { locale, dir } = useTranslation()
  const activeLocale = (locale as LocaleCode) || 'ar'
  const copy = COMBOBOX_COPY[activeLocale] || COMBOBOX_COPY.en

  const containerRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const [open, setOpen] = useState(false)
  const [cities, setCities] = useState<GeorgiaCityItem[]>([])
  const [query, setQuery] = useState('')

  useEffect(() => {
    void loadGeorgiaCities().then(setCities)
  }, [])

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => searchInputRef.current?.focus(), 30)
    const onOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onOutside)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', onOutside)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const selectedCity = useMemo(
    () =>
      cities.find(
        (c) =>
          c.slug.toLowerCase() === (selectedCitySlug || '').toLowerCase() ||
          c.nameEn.toLowerCase() === (selectedCitySlug || '').toLowerCase()
      ) || null,
    [cities, selectedCitySlug]
  )

  const filtered = useMemo(() => filterCities(cities, query), [cities, query])
  const priorityList = useMemo(
    () => filtered.filter((c) => c.isPriority),
    [filtered]
  )
  const otherList = useMemo(
    () => filtered.filter((c) => !c.isPriority),
    [filtered]
  )

  const handleChoose = (city: GeorgiaCityItem | null) => {
    onSelectCity(city)
    setQuery('')
    setOpen(false)
  }

  return (
    <div ref={containerRef} dir={dir} className={`relative w-full ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`flex h-12 w-full items-center justify-between rounded-xl border px-4 text-start text-xs font-bold transition sm:text-sm ${
          error
            ? 'border-2 border-red-500 bg-red-50/20 text-red-700'
            : open
              ? 'border-[#2563eb] bg-white text-[#0a1122] ring-2 ring-blue-500/15'
              : 'border-slate-200 bg-white text-[#0a1122] hover:border-[#2563eb]'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <MapPin
            className={`size-4 shrink-0 ${
              error
                ? 'text-red-500'
                : selectedCity
                  ? 'text-[#2563eb]'
                  : 'text-slate-400'
            }`}
          />
          <span
            className={`truncate ${
              selectedCity
                ? 'font-bold text-[#0a1122]'
                : 'font-normal text-slate-400'
            }`}
          >
            {selectedCity
              ? getLocalizedCityName(selectedCity, activeLocale)
              : showAllOption
                ? copy.allGeorgia
                : placeholder || copy.placeholder}
          </span>
        </span>

        <span className="flex shrink-0 items-center gap-1">
          {selectedCity && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation()
                handleChoose(null)
              }}
              className="flex size-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="size-3.5" />
            </span>
          )}
          <ChevronDown
            className={`size-4 text-slate-400 transition-transform duration-150 ${
              open ? 'rotate-180 text-[#2563eb]' : ''
            }`}
          />
        </span>
      </button>

      {open && (
        <div className="absolute top-[52px] start-0 z-50 w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          {/* خانة البحث السريع داخل القائمة */}
          <div className="border-b border-slate-100 p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={copy.searchPlaceholder}
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 ps-9 pe-8 text-start text-xs font-semibold text-[#0a1122] transition focus:border-[#2563eb] focus:bg-white focus:outline-none placeholder:font-normal placeholder:text-slate-400"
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

          {/* قائمة المدن القابلة للسكرول */}
          <div className="max-h-72 overflow-y-auto p-1.5">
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
              <div className="mb-1.5">
                <div className="px-3 py-1.5 text-[10px] font-extrabold tracking-wide text-slate-400 uppercase">
                  {copy.topCities}
                </div>
                {priorityList.map((city) => {
                  const isActive = selectedCity?.slug === city.slug
                  return (
                    <button
                      key={city.slug}
                      type="button"
                      onClick={() => handleChoose(city)}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-start text-xs transition sm:text-sm ${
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
                <div className="px-3 py-1.5 text-[10px] font-extrabold tracking-wide text-slate-400 uppercase">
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
      )}
    </div>
  )
}