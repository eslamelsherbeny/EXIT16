'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, MapPin, Plus, Search, X } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { RequiredLabel } from '@/components/features/seller/seller-shared'
import {
  filterCities,
  getLocalizedCityName,
  loadGeorgiaCities,
  type GeorgiaCityItem,
} from '@/lib/geo/streets-search'
import { useTranslation, type LocaleCode } from '@/lib/i18n/provider'

export type BuyerSelectedLocationItem = {
  areaId: string
  displayLabel: string
}

// الـ 10 مدن الأساسية بترتيب العميل
export const SIVRCE_BUYER_POPULAR_CITIES = [
  'Tbilisi',
  'Batumi',
  'Bakuriani',
  'Borjomi',
  'Gudauri',
  'Mtskheta',
  'Kobuleti',
  'Telavi',
  'Rustavi',
  'Sighnaghi',
]

export const SIVRCE_BUYER_SIDEBAR_CITIES = [
  'Tbilisi',
  'Batumi',
  'Bakuriani',
  'Borjomi',
  'Gudauri',
  'Mtskheta',
  'Kobuleti',
  'Telavi',
  'Rustavi',
  'Sighnaghi',
  'Kutaisi',
  'Gori',
  'Zugdidi',
  'Poti',
  'Tskaltubo',
  'Mestia',
  'Kvareli',
  'Kazbegi',
  'Gonio',
  'Chakvi',
  'Abastumani',
  'Abasha',
  'Agara',
  'Adigeni',
  'Ambrolauri',
  'Aspindza',
  'Akhaltsikhe',
  'Akhmeta',
  'Baghdati',
  'Bolnisi',
  'Gardabani',
  'Gurjaani',
  'Dedoplistsqaro',
  'Dmanisi',
  'Dusheti',
  'Vani',
  'Zestafoni',
  'Tetritsqaro',
  'Terjola',
  'Tianeti',
  'Kaspi',
  'Lagodekhi',
  'Lanchkhuti',
  'Marneuli',
  'Martvili',
  'Ozurgeti',
  'Sagarejo',
  'Samtredia',
  'Senaki',
  'Tkibuli',
  'Kareli',
  'Keda',
  'Chiatura',
  'Chokhatauri',
  'Khashuri',
  'Khelvachauri',
  'Khobi',
  'Khoni',
]

// نحتفظ بهذه الثوابت لعدم كسر أي استيراد قديم في ملفات أخرى
export const SIVRCE_CITY_DISTRICT_COLUMNS: Record<
  string,
  Array<{ title: string; keys: string[] }>
> = {
  Tbilisi: [
    {
      title: 'Vake-Saburtalo',
      keys: [
        'Vake',
        'Saburtalo',
        'Vashlijvari',
        'Vedzisi',
        'Tkhinvali',
        'Kus Tba',
        'Lisi',
        'Lisis Tba',
        'Mukhatgverdi',
        'Mukhattsqaro',
        'Bagebi',
        'Sop. Dighomi',
        'Dighmis Chala',
        'Koshigora',
        'Dighomi 1-9',
        'Nutsubidzis Perdobi',
        'Didgori',
        'Didi Dighomi',
        'Vazha-Pshavelas Kvartlebi',
        'Zurgovana',
      ],
    },
    {
      title: 'Isani-Samgori',
      keys: [
        'Varketili',
        'Isani',
        'Lilo',
        'Mesame Masivi',
        'Moskovis Ave.',
        'Aprika',
        'Aeroportis Dasakhleba',
        'Dampalos Dasakhleba',
        'Vazisubani',
        'Navtlughi',
        'Orkhevi',
        'Samgori',
        'Ponichala',
        'Varketilis Meurneoba',
      ],
    },
    {
      title: 'Gldani-Nadzaladevi',
      keys: [
        'Gldani',
        'Gldanula',
        'Tbilisis Zghva',
        'Temka',
        'Koniakis Dasakhleba',
        'Lotkini',
        'Mukhiani',
        'Nadzaladevi',
        'Sanzona',
        'Avshniani',
        'Avchala',
        'Zahesi',
        'Giorgitsminda',
        'Zghvisubani',
        'Gldanis Masivi',
      ],
    },
    {
      title: 'Didube-Chughureti',
      keys: [
        'Didube',
        'Dighmis Masivi',
        'Kukia',
        'Chughureti',
        'Ivertubani',
        'Svanetis Ubani',
      ],
    },
    {
      title: 'Dzveli Tbilisi',
      keys: [
        'Dzveli Tbilisi',
        'Vera',
        'Krtsanisi',
        'Mtatsminda',
        'Sololaki',
        'Tsavkisis Veli',
        'Abanotubani',
        'Avlabari',
        'Elia',
        'Ortachala',
        'Metekhi',
        'Okrokana',
        'Tsqneti',
        'Tabakhmela',
        'Kojori',
        'Shindisi',
        'Tsavkisi',
        'Kiketi',
        'Betania',
        'Akhaldaba',
        'Kaklebi',
        'Tsveri',
        'Mskhaldidi',
        'Tsodoreti',
      ],
    },
  ],
  Batumi: [
    {
      title: 'Boulevard & Coast',
      keys: [
        'New Boulevard',
        'Old Boulevard',
        'Alley of Heroes',
        'Rustaveli Ave',
        'Khimshiashvili',
      ],
    },
    {
      title: 'City & Central',
      keys: [
        'Bagrationi',
        'Chavchavadze',
        'Gorgiladze',
        'Pushkin',
        'Airport District',
      ],
    },
    {
      title: 'Suburbs & Resorts',
      keys: [
        'Gonio',
        'Kvariati',
        'Sarpi',
        'Makhinjauri',
        'Green Cape',
        'Chakvi',
      ],
    },
  ],
}

export type DistrictAZEntry = {
  district: string
  city: string
  areaId: string
}

export const SIVRCE_DISTRICTS_AZ_DIRECTORY: Record<string, DistrictAZEntry[]> =
  {}

export const SIVRCE_BUYER_MUNICIPALITIES_AZ: Record<string, string[]> = {}

const BUYER_DROPDOWN_COPY: Record<
  LocaleCode,
  {
    searchPlaceholder: string
    topCities: string
    otherCities: string
    noResults: string
    doneBtn: string
  }
> = {
  ar: {
    searchPlaceholder: 'ابحث باسم المدينة...',
    topCities: 'أهم المدن',
    otherCities: 'باقي مدن جورجيا',
    noResults: 'لا توجد مدينة مطابقة',
    doneBtn: 'تم',
  },
  en: {
    searchPlaceholder: 'Search city...',
    topCities: 'Top Cities',
    otherCities: 'Other Cities in Georgia',
    noResults: 'No matching city found',
    doneBtn: 'Done',
  },
  ru: {
    searchPlaceholder: 'Поиск города...',
    topCities: 'Основные города',
    otherCities: 'Другие города Грузии',
    noResults: 'Город не найден',
    doneBtn: 'Готово',
  },
  ka: {
    searchPlaceholder: 'ქალაქის ძებნა...',
    topCities: 'მთავარი ქალაქები',
    otherCities: 'საქართველოს სხვა ქალაქები',
    noResults: 'ქალაქი ვერ მოიძებნა',
    doneBtn: 'მზადაა',
  },
}

export function BuyerLocationModalPicker({
  label,
  selectedAreas,
  areaDisplayLabels,
  onChangeAreas,
  error,
}: {
  label: string
  selectedAreas: string[]
  areaDisplayLabels: Record<string, string>
  onChangeAreas: (
    nextIds: string[],
    nextLabels: Record<string, string>
  ) => void
  error?: string
}) {
  const { t: dict, locale, dir } = useTranslation()
  const activeLocale = (locale as LocaleCode) || 'ar'
  const uT = dict.locationModal
  const copy = BUYER_DROPDOWN_COPY[activeLocale] || BUYER_DROPDOWN_COPY.en

  const containerRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const [open, setOpen] = useState(false)
  const [cities, setCities] = useState<GeorgiaCityItem[]>([])
  const [searchQuery, setSearchQuery] = useState('')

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

  const filteredCities = useMemo(
    () => filterCities(cities, searchQuery),
    [cities, searchQuery]
  )
  const priorityList = useMemo(
    () => filteredCities.filter((c) => c.isPriority),
    [filteredCities]
  )
  const otherList = useMemo(
    () => filteredCities.filter((c) => !c.isPriority),
    [filteredCities]
  )

  const isSelected = (cityNameEn: string) =>
    selectedAreas.some(
      (id) => id.trim().toLowerCase() === cityNameEn.trim().toLowerCase()
    )

  const toggleCity = (city: GeorgiaCityItem) => {
    const key = city.nameEn
    const localized = getLocalizedCityName(city, activeLocale)

    if (isSelected(key)) {
      const nextIds = selectedAreas.filter(
        (id) => id.trim().toLowerCase() !== key.toLowerCase()
      )
      onChangeAreas(nextIds, areaDisplayLabels)
    } else {
      const nextIds = [...selectedAreas, key]
      const nextLabels = { ...areaDisplayLabels, [key]: localized }
      onChangeAreas(nextIds, nextLabels)
    }
  }

  const formatTriggerSelected = (count: number) =>
    `${uT.triggerSelectedPrefix} (${count} ${uT.selectedCountSuffix})`

  return (
    <div ref={containerRef} dir={dir} className="relative text-start">
      <Label className="mb-2 block text-start text-sm font-bold">
        <RequiredLabel>{label.replace(/\s*\*\s*$/, '')}</RequiredLabel>
      </Label>

      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className={`flex h-12 w-full items-center justify-between gap-2 rounded-xl border px-4 text-start text-xs font-bold transition sm:text-sm ${
          error
            ? 'border-red-500 bg-red-50/20 text-red-700'
            : open
              ? 'border-[#2563eb] bg-white text-[#0a1122] ring-2 ring-blue-500/15'
              : selectedAreas.length > 0
                ? 'border-[var(--brand-primary,#007a5a)] bg-[#eaf8f2]/40 text-[#0a1122] hover:bg-[#eaf8f2]/70'
                : 'border-slate-200 bg-white text-slate-500 hover:border-[#2563eb]'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          <MapPin
            className={`size-4 shrink-0 ${
              selectedAreas.length > 0
                ? 'text-[var(--brand-primary,#007a5a)]'
                : 'text-slate-400'
            }`}
          />
          <span className="truncate">
            {selectedAreas.length > 0
              ? formatTriggerSelected(selectedAreas.length)
              : uT.triggerEmpty}
          </span>
        </span>
        <span className="flex items-center gap-1 text-slate-400">
          <Plus className="size-4 text-[var(--brand-primary,#007a5a)]" />
          <ChevronDown
            className={`size-4 transition-transform duration-150 ${
              open ? 'rotate-180 text-[#2563eb]' : ''
            }`}
          />
        </span>
      </button>

      {error && (
        <p className="mt-1.5 text-start text-xs font-semibold text-red-600">
          {error}
        </p>
      )}

      {/* Dropdown بحث واختيار المدن فقط */}
      {open && (
        <div className="absolute top-[82px] start-0 z-50 w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <div className="border-b border-slate-100 p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={copy.searchPlaceholder}
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 ps-9 pe-8 text-start text-xs font-semibold text-[#0a1122] transition focus:border-[#2563eb] focus:bg-white focus:outline-none placeholder:font-normal placeholder:text-slate-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 end-2.5 -translate-y-1/2 rounded-full p-0.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto p-1.5">
            {priorityList.length > 0 && (
              <div className="mb-1.5">
                <div className="px-3 py-1.5 text-[10px] font-extrabold tracking-wide text-slate-400 uppercase">
                  {copy.topCities}
                </div>
                {priorityList.map((city) => {
                  const checked = isSelected(city.nameEn)
                  return (
                    <button
                      key={city.slug}
                      type="button"
                      onClick={() => toggleCity(city)}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-start text-xs transition sm:text-sm ${
                        checked
                          ? 'bg-emerald-50/80 font-extrabold text-[#007a5a]'
                          : 'font-semibold text-[#0a1122] hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">
                        {getLocalizedCityName(city, activeLocale)}
                      </span>
                      <span
                        className={`flex size-4 shrink-0 items-center justify-center rounded border transition ${
                          checked
                            ? 'border-[#007a5a] bg-[#007a5a] text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {checked && <Check className="size-3 stroke-[3]" />}
                      </span>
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
                  const checked = isSelected(city.nameEn)
                  return (
                    <button
                      key={city.slug}
                      type="button"
                      onClick={() => toggleCity(city)}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-start text-xs transition ${
                        checked
                          ? 'bg-emerald-50/80 font-extrabold text-[#007a5a]'
                          : 'font-medium text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">
                        {getLocalizedCityName(city, activeLocale)}
                      </span>
                      <span
                        className={`flex size-4 shrink-0 items-center justify-center rounded border transition ${
                          checked
                            ? 'border-[#007a5a] bg-[#007a5a] text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {checked && <Check className="size-3 stroke-[3]" />}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {filteredCities.length === 0 && (
              <div className="py-6 text-center text-xs font-medium text-slate-400">
                {copy.noResults}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-3 py-2">
            <button
              type="button"
              onClick={() => onChangeAreas([], areaDisplayLabels)}
              className="text-xs font-semibold text-slate-500 hover:text-red-600"
            >
              {uT.clearBtn}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg bg-[#007a5a] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#006248]"
            >
              {copy.doneBtn}
            </button>
          </div>
        </div>
      )}

      {/* شارات المدن المختارة */}
      {selectedAreas.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {selectedAreas.map((areaId) => {
            const matchedCity = cities.find(
              (c) => c.nameEn.toLowerCase() === areaId.toLowerCase()
            )
            const displayLabel = matchedCity
              ? getLocalizedCityName(matchedCity, activeLocale)
              : areaDisplayLabels[areaId] || areaId

            return (
              <span
                key={areaId}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-primary,#007a5a)] px-3.5 py-1.5 text-xs font-bold text-white shadow-2xs"
              >
                <span>{displayLabel}</span>
                <button
                  type="button"
                  onClick={() =>
                    onChangeAreas(
                      selectedAreas.filter((item) => item !== areaId),
                      areaDisplayLabels
                    )
                  }
                  className="ms-0.5 rounded-full p-0.5 hover:bg-black/20"
                >
                  <X className="size-3" />
                </button>
              </span>
            )
          })}

          {selectedAreas.length > 1 && (
            <button
              type="button"
              onClick={() => onChangeAreas([], areaDisplayLabels)}
              className="ms-1 text-xs font-bold text-red-600 underline hover:text-red-700"
            >
              {uT.clearBtn}
            </button>
          )}
        </div>
      )}
    </div>
  )
}