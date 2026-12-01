'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  Search,
  X,
} from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import GeorgiaCityCombobox, {
  type GeorgiaCityItem,
} from '@/components/shared/georgia-city-combobox'
import {
  googleFetchNearbyPlacesAction,
  googlePlaceDetailsAction,
  googlePlacesAutocompleteAction,
  googleReverseGeocodeAction,
  type GoogleAutocompleteSuggestion,
  type GoogleResolvedLocation,
} from '@/actions/google-places-actions'
import { mapDetectedAddressToGeorgiaAreaId } from '@/lib/georgia-uber-search'
import { useTranslation, type LocaleCode } from '@/lib/i18n'
import { getSellerFormTranslations } from './seller-i18n'
import { RequiredLabel } from './seller-shared'

export { mapDetectedAddressToGeorgiaAreaId }

const GEORGIA_MAX_BOUNDS: [[number, number], [number, number]] = [
  [39.8, 40.9],
  [46.9, 43.7],
]

function isPointInsideGeorgia(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 40.9 &&
    lat <= 43.7 &&
    lng >= 39.8 &&
    lng <= 46.9
  )
}

function loadSellerMapLibre(): Promise<any> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') return reject('SSR')
    if ((window as any).maplibregl) return resolve((window as any).maplibregl)

    if (!document.getElementById('maplibre-gl-css')) {
      const link = document.createElement('link')
      link.id = 'maplibre-gl-css'
      link.rel = 'stylesheet'
      link.href = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css'
      document.head.appendChild(link)
    }

    const existingScript = document.getElementById('maplibre-gl-js')
    if (existingScript) {
      if ((window as any).maplibregl) return resolve((window as any).maplibregl)
      existingScript.addEventListener('load', () =>
        resolve((window as any).maplibregl)
      )
      return
    }

    const script = document.createElement('script')
    script.id = 'maplibre-gl-js'
    script.src = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js'
    script.async = true
    script.onload = () => resolve((window as any).maplibregl)
    script.onerror = (err) => reject(err)
    document.head.appendChild(script)
  })
}

function makeSessionToken() {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

const MODAL_COPY: Record<
  LocaleCode,
  {
    cityLabel: string
    pickOnMapPlaceholder: string
    changeLocationBtn: string
    modalTitle: string
    searchPlaceholder: string
    confirmBtn: string
    confirmingBtn: string
    searching: string
    noResults: string
    dragHint: string
    selectedAddress: string
    locating: string
    amenitiesSavedBadge: string
    autoDetectedBadge: string
  }
> = {
  ar: {
    cityLabel: 'المدينة',
    pickOnMapPlaceholder: 'اضغط للبحث عن الشارع وتحديد الموقع على الخريطة...',
    changeLocationBtn: 'تغيير الموقع على الخريطة',
    modalTitle: 'حدد موقع الوحدة بدقة',
    searchPlaceholder: 'اكتب اسم الشارع أو رقم العمارة أو الصق عنوان Google Maps...',
    confirmBtn: 'تأكيد الموقع',
    confirmingBtn: 'جاري حفظ الموقع والمرافق القريبة...',
    searching: 'جاري البحث...',
    noResults: 'لا توجد نتائج مطابقة',
    dragHint: 'اسحب الدبوس أو اضغط على الخريطة لضبط مكان العمارة بالضبط',
    selectedAddress: 'العنوان المحدد',
    locating: 'جاري تحديد العنوان...',
    amenitiesSavedBadge: 'مرفق قريب محفوظ',
    autoDetectedBadge: 'الحي',
  },
  en: {
    cityLabel: 'City',
    pickOnMapPlaceholder: 'Tap to search street & pin exact location on map...',
    changeLocationBtn: 'Change location on map',
    modalTitle: 'Pin Exact Property Location',
    searchPlaceholder: 'Type street name, building number, or paste Google Maps address...',
    confirmBtn: 'Confirm Location',
    confirmingBtn: 'Saving location & nearby amenities...',
    searching: 'Searching...',
    noResults: 'No matching addresses found',
    dragHint: 'Drag the pin or tap anywhere on the map to adjust the exact building',
    selectedAddress: 'Selected Address',
    locating: 'Resolving address...',
    amenitiesSavedBadge: 'nearby places saved',
    autoDetectedBadge: 'District',
  },
  ru: {
    cityLabel: 'Город',
    pickOnMapPlaceholder: 'Нажмите, чтобы найти улицу и указать точку на карте...',
    changeLocationBtn: 'Изменить на карте',
    modalTitle: 'Укажите точное расположение',
    searchPlaceholder: 'Введите улицу, номер дома или вставьте адрес из Google Maps...',
    confirmBtn: 'Подтвердить адрес',
    confirmingBtn: 'Сохранение адреса и инфраструктуры...',
    searching: 'Поиск...',
    noResults: 'Ничего не найдено',
    dragHint: 'Перетащите маркер или нажмите на карту для точной настройки',
    selectedAddress: 'Выбранный адрес',
    locating: 'Определение адреса...',
    amenitiesSavedBadge: 'объектов рядом сохранено',
    autoDetectedBadge: 'Район',
  },
  ka: {
    cityLabel: 'ქალაქი',
    pickOnMapPlaceholder: 'დააჭირეთ ქუჩის მოსაძებნად და რუკაზე მოსანიშნად...',
    changeLocationBtn: 'შეცვლა რუკაზე',
    modalTitle: 'მიუთითეთ ზუსტი მდებარეობა',
    searchPlaceholder: 'ჩაწერეთ ქუჩა, ნომერი ან ჩასვით Google Maps მისამართი...',
    confirmBtn: 'მდებარეობის დადასტურება',
    confirmingBtn: 'მდებარეობის და ობიექტების შენახვა...',
    searching: 'ძებნა...',
    noResults: 'შედეგები ვერ მოიძებნა',
    dragHint: 'გადაადგილეთ ნიშნული ან დააჭირეთ რუკაზე ზუსტი ადგილისთვის',
    selectedAddress: 'არჩეული მისამართი',
    locating: 'მისამართის განსაზღვრა...',
    amenitiesSavedBadge: 'ობიექტი შენახულია',
    autoDetectedBadge: 'უბანი',
  },
}

export function LocationSection({
  sectionRef,
  onHover,
  form,
  update,
  isExitDeal,
  isDirectSale,
  isRentDeal,
  fieldErrors = {},
}: {
  sectionRef: React.RefObject<HTMLElement | null>
  onHover: () => void
  form: Record<string, string>
  update: (k: string, v: string) => void
  isExitDeal: boolean
  isDirectSale: boolean
  isRentDeal: boolean
  fieldErrors?: Record<string, string>
}) {
  const { t: dict, locale, dir } = useTranslation()
  const activeLocale = (locale as LocaleCode) || 'ar'
  const fT = getSellerFormTranslations(activeLocale, dict)
  const locT = fT.locationSection
  const mapUiT = dict.sell.mapUi
  const ui = MODAL_COPY[activeLocale] || MODAL_COPY.en

  const [cities, setCities] = useState<GeorgiaCityItem[]>([])
  const [selectedCitySlug, setSelectedCitySlug] = useState<string>('')
  const [modalOpen, setModalOpen] = useState(false)

  // حالات النافذة المنبثقة (Uber-style)
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<GoogleAutocompleteSuggestion[]>([])
  const [showDropdown, setShowDropdown] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [isResolvingPin, setIsResolvingPin] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)
  const [savedNearbyCount, setSavedNearbyCount] = useState<number>(() => {
    try {
      const parsed = JSON.parse(form.nearbyPlacesJson || '[]')
      return Array.isArray(parsed) ? parsed.length : 0
    } catch {
      return 0
    }
  })

  const [draftLoc, setDraftLoc] = useState<GoogleResolvedLocation>({
    lat: Number(form.lat) || 41.7151,
    lng: Number(form.lng) || 44.8271,
    street: form.exactStreet || '',
    houseNumber: form.houseNumber || '',
    district: '',
    city: 'Tbilisi',
    areaId: form.location || 'Tbilisi - Saburtalo',
    displayLabel: form.locationDisplay || 'Tbilisi',
    formattedAddress: '',
  })

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<any>(null)
  const markerRef = useRef<any>(null)
  const sessionTokenRef = useRef<string>(makeSessionToken())
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    fetch('/data/georgia/cities.json')
      .then((res) => (res.ok ? res.json() : { cities: [] }))
      .then((data) => {
        if (Array.isArray(data?.cities)) setCities(data.cities)
      })
      .catch(() => {})
  }, [])

  // مزامنة المدينة المختارة مع بيانات الفورم
  useEffect(() => {
    if (!cities.length || selectedCitySlug) return
    const locText = `${form.locationDisplay || ''} ${form.location || ''}`.toLowerCase()
    if (!locText.trim()) return
    const found = cities.find(
      (c) =>
        locText.includes(c.nameEn.toLowerCase()) ||
        locText.includes(c.slug.toLowerCase())
    )
    if (found) setSelectedCitySlug(found.slug)
  }, [cities, form.location, form.locationDisplay, selectedCitySlug])

  const selectedCityObj = useMemo(
    () => cities.find((c) => c.slug === selectedCitySlug) || null,
    [cities, selectedCitySlug]
  )

  const handleSelectCity = (city: GeorgiaCityItem | null) => {
    if (!city) {
      setSelectedCitySlug('')
      update('location', '')
      update('locationDisplay', '')
      update('exactStreet', '')
      update('houseNumber', '')
      update('lat', '')
      update('lng', '')
      return
    }
    setSelectedCitySlug(city.slug)
    update('location', city.defaultAreaId)
    update('locationDisplay', city.nameEn)
    update('lat', String(city.lat.toFixed(6)))
    update('lng', String(city.lng.toFixed(6)))
  }

  const openLocationModal = useCallback(() => {
    sessionTokenRef.current = makeSessionToken()
    const savedLat = Number(form.lat)
    const savedLng = Number(form.lng)
    const hasSavedCoords = isPointInsideGeorgia(savedLat, savedLng)

    const startLat = hasSavedCoords
      ? savedLat
      : (selectedCityObj?.lat ?? 41.7151)
    const startLng = hasSavedCoords
      ? savedLng
      : (selectedCityObj?.lng ?? 44.8271)

    setDraftLoc({
      lat: startLat,
      lng: startLng,
      street: form.exactStreet || '',
      houseNumber: form.houseNumber || '',
      district: form.locationDisplay?.includes(',')
        ? form.locationDisplay.split(',')[0].trim()
        : '',
      city: selectedCityObj?.nameEn || 'Tbilisi',
      areaId: form.location || selectedCityObj?.defaultAreaId || 'Tbilisi - Saburtalo',
      displayLabel: form.locationDisplay || selectedCityObj?.nameEn || 'Tbilisi',
      formattedAddress: '',
    })

    setQuery(
      form.exactStreet
        ? `${form.exactStreet}${form.houseNumber ? ` ${form.houseNumber}` : ''}`
        : ''
    )
    setSuggestions([])
    setShowDropdown(false)
    setModalOpen(true)
  }, [form, selectedCityObj])

  // منع سكرول الصفحة الخلفية أثناء فتح النافذة
  useEffect(() => {
    if (!modalOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [modalOpen])

  // تشغيل خريطة MapLibre داخل النافذة
  useEffect(() => {
    if (!modalOpen) return
    let mounted = true
    let map: any = null
    let marker: any = null

    const startLat = draftLoc.lat
    const startLng = draftLoc.lng
    const startZoom = form.exactStreet ? 16.5 : 13

    loadSellerMapLibre()
      .then((maplibregl) => {
        if (!mounted || !mapContainerRef.current || !maplibregl) return

        map = new maplibregl.Map({
          container: mapContainerRef.current,
          style: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
          center: [startLng, startLat],
          zoom: startZoom,
          maxBounds: GEORGIA_MAX_BOUNDS,
          attributionControl: false,
        })

        map.addControl(
          new maplibregl.NavigationControl({ showCompass: false }),
          'bottom-right'
        )

        marker = new maplibregl.Marker({
          color: '#ea580c',
          draggable: true,
        })
          .setLngLat([startLng, startLat])
          .addTo(map)

        const resolvePin = async (lat: number, lng: number) => {
          if (!isPointInsideGeorgia(lat, lng)) return
          setIsResolvingPin(true)
          const res = await googleReverseGeocodeAction({ lat, lng })
          setIsResolvingPin(false)
          if (res.location) {
            setDraftLoc(res.location)
            const label = res.location.street
              ? `${res.location.street}${res.location.houseNumber ? ` ${res.location.houseNumber}` : ''}`
              : res.location.formattedAddress
            if (label) setQuery(label)
          } else {
            setDraftLoc((prev) => ({ ...prev, lat, lng }))
          }
        }

        marker.on('dragend', () => {
          const pos = marker.getLngLat()
          void resolvePin(pos.lat, pos.lng)
        })

        map.on('click', (e: any) => {
          const lat = Number(e?.lngLat?.lat)
          const lng = Number(e?.lngLat?.lng)
          if (isPointInsideGeorgia(lat, lng)) {
            marker.setLngLat([lng, lat])
            void resolvePin(lat, lng)
          }
        })

        mapRef.current = map
        markerRef.current = marker
        setTimeout(() => map?.resize(), 150)
      })
      .catch(() => {})

    return () => {
      mounted = false
      if (marker) marker.remove()
      if (map) map.remove()
      mapRef.current = null
      markerRef.current = null
    }
  }, [modalOpen])

  // البحث الفوري عبر Google Places
  const handleQueryChange = (val: string) => {
    setQuery(val)
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current)

    const trimmed = val.trim()
    if (trimmed.length < 2) {
      setSuggestions([])
      setShowDropdown(false)
      return
    }

    setShowDropdown(true)
    setIsSearching(true)

    searchTimerRef.current = setTimeout(async () => {
      const res = await googlePlacesAutocompleteAction({
        input: trimmed,
        cityLat: selectedCityObj?.lat ?? draftLoc.lat,
        cityLng: selectedCityObj?.lng ?? draftLoc.lng,
        locale: activeLocale,
        sessionToken: sessionTokenRef.current,
      })
      setIsSearching(false)
      setSuggestions(res.suggestions || [])
    }, 280)
  }

  const handleSelectSuggestion = async (item: GoogleAutocompleteSuggestion) => {
    setShowDropdown(false)
    setQuery(item.mainText)
    setIsResolvingPin(true)

    const res = await googlePlaceDetailsAction({
      placeId: item.placeId,
      locale: activeLocale,
      sessionToken: sessionTokenRef.current,
    })

    sessionTokenRef.current = makeSessionToken()
    setIsResolvingPin(false)

    if (res.location) {
      setDraftLoc(res.location)
      const fullStreet = res.location.street
        ? `${res.location.street}${res.location.houseNumber ? ` ${res.location.houseNumber}` : ''}`
        : item.mainText
      setQuery(fullStreet)

      if (markerRef.current && mapRef.current) {
        markerRef.current.setLngLat([res.location.lng, res.location.lat])
        mapRef.current.flyTo({
          center: [res.location.lng, res.location.lat],
          zoom: 17,
          duration: 650,
        })
      }
    }
  }

  const handleConfirmLocation = async () => {
    setIsConfirming(true)
    try {
      const nearbyRes = await googleFetchNearbyPlacesAction({
        lat: draftLoc.lat,
        lng: draftLoc.lng,
        radiusMeters: 1500,
      })

      const places = nearbyRes.places || []
      setSavedNearbyCount(places.length)

      update('lat', String(draftLoc.lat.toFixed(6)))
      update('lng', String(draftLoc.lng.toFixed(6)))
      update('exactStreet', draftLoc.street || query.trim())
      if (draftLoc.houseNumber) update('houseNumber', draftLoc.houseNumber)
      if (draftLoc.areaId) update('location', draftLoc.areaId)
      if (draftLoc.displayLabel) update('locationDisplay', draftLoc.displayLabel)
      update('nearbyPlacesJson', JSON.stringify(places))

      // تحديث المدينة المختارة تلقائياً لو جوجل رجّع مدينة مختلفة
      if (draftLoc.city && cities.length) {
        const matchedCity = cities.find(
          (c) => c.nameEn.toLowerCase() === draftLoc.city.toLowerCase()
        )
        if (matchedCity) setSelectedCitySlug(matchedCity.slug)
      }

      setModalOpen(false)
    } finally {
      setIsConfirming(false)
    }
  }

  const hasValidCadastral = Boolean(
    form.cadastralCode && form.cadastralCode.trim().length >= 8
  )
  const hideCadastralOnSite = form.hideCadastral === 'true'

  const subtleInputClass =
    'h-12 rounded-xl text-xs font-semibold text-[#0a1122] sm:text-sm placeholder:text-[11px] placeholder:font-normal placeholder:text-slate-300'

  return (
    <section
      ref={sectionRef}
      onClick={onHover}
      onMouseEnter={onHover}
      className="scroll-mt-32 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-2xs sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-black text-[#0a1122]">{locT.title}</h2>
          <p className="mt-1 text-xs text-slate-500">
            {isRentDeal ? locT.subtitleRent : locT.subtitleSale}
          </p>
        </div>

        <span className="rounded-full bg-red-50 px-3 py-1 text-[11px] font-extrabold text-red-600">
          {fT.requiredBadge}
        </span>
      </div>

      <div className="mt-5 space-y-4">
        {/* 1. اختيار المدينة */}
        <div id="field-wrap-location" className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <Label className="text-start text-xs font-extrabold text-[#0a1122]">
              <RequiredLabel>{ui.cityLabel}</RequiredLabel>
            </Label>
            {form.locationDisplay && form.locationDisplay.includes(',') && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-[#007a5a]">
                <Check className="size-3" />
                <span>
                  {ui.autoDetectedBadge}:{' '}
                  {form.locationDisplay.split(',')[0].trim()}
                </span>
              </span>
            )}
          </div>

          <GeorgiaCityCombobox
            value={selectedCitySlug}
            onChange={handleSelectCity}
            locale={activeLocale}
          />

          {fieldErrors.location && (
            <p className="mt-1 text-start text-xs font-extrabold text-red-600">
              {fieldErrors.location}
            </p>
          )}
        </div>

        {/* 2. الشارع (يفتح نافذة البحث والخريطة زي أوبر) + رقم المبنى */}
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-3">
          <div
            id="field-wrap-exactStreet"
            className="flex flex-col gap-2 sm:col-span-2"
          >
            <Label className="text-start text-xs font-extrabold text-[#0a1122]">
              <RequiredLabel>{locT.streetLabel}</RequiredLabel>
            </Label>

            <button
              type="button"
              onClick={openLocationModal}
              className={`flex h-12 w-full items-center justify-between gap-2 rounded-xl border px-3.5 text-start text-xs font-semibold transition sm:text-sm ${
                fieldErrors.exactStreet
                  ? 'border-2 border-red-500 bg-red-50/20'
                  : 'border-slate-200 bg-white hover:border-[#2563eb]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Search className="size-4 shrink-0 text-[#2563eb]" />
                <span
                  className={`truncate ${
                    form.exactStreet
                      ? 'text-[#0a1122]'
                      : 'font-normal text-slate-400'
                  }`}
                >
                  {form.exactStreet || ui.pickOnMapPlaceholder}
                </span>
              </span>
              <MapPin className="size-4 shrink-0 text-[#ea580c]" />
            </button>

            {fieldErrors.exactStreet && (
              <p className="mt-1 text-start text-xs font-extrabold text-red-600">
                {fieldErrors.exactStreet}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label
              htmlFor="houseNumber"
              className="text-start text-xs font-extrabold text-[#0a1122]"
            >
              {locT.houseNoLabel}
            </Label>
            <Input
              id="houseNumber"
              name="houseNumber"
              type="text"
              dir="ltr"
              placeholder={mapUiT.shortHousePlaceholder}
              value={form.houseNumber ?? ''}
              onChange={(e) => update('houseNumber', e.target.value)}
              className={`${subtleInputClass} border-slate-200 bg-white`}
            />
          </div>
        </div>

        {/* بطاقة معاينة الموقع المؤكد */}
        {form.exactStreet && form.lat && form.lng && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-[#007a5a]">
                <MapPin className="size-4" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-extrabold text-[#0a1122] sm:text-sm">
                  {form.exactStreet}
                  {form.houseNumber ? ` ${form.houseNumber}` : ''}
                </p>
                <p className="truncate text-[11px] font-medium text-slate-500">
                  {form.locationDisplay || 'Georgia'}
                  {savedNearbyCount > 0 &&
                    ` · ${savedNearbyCount} ${ui.amenitiesSavedBadge}`}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={openLocationModal}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-[#2563eb] shadow-2xs transition hover:bg-blue-50"
            >
              {ui.changeLocationBtn}
            </button>
          </div>
        )}

        {/* 3. المشروع والمطور */}
        {(isExitDeal || isDirectSale) && (
          <div className="grid grid-cols-1 items-start gap-4 rounded-2xl border border-slate-100 bg-slate-50/50 p-4 sm:grid-cols-2">
            <div id="field-wrap-project" className="flex flex-col gap-2">
              <Label
                htmlFor="project"
                className="text-start text-xs font-extrabold text-[#0a1122]"
              >
                <RequiredLabel>{locT.projectLabel}</RequiredLabel>
              </Label>
              <Input
                id="project"
                name="project"
                type="text"
                dir={dir}
                placeholder={mapUiT.shortProjectPlaceholder}
                value={form.project ?? ''}
                onChange={(e) => update('project', e.target.value)}
                className={`${subtleInputClass} ${
                  fieldErrors.project
                    ? 'border-2 border-red-500 bg-red-50/20'
                    : 'border-slate-200 bg-white'
                }`}
              />
              {fieldErrors.project && (
                <p className="text-start text-xs font-extrabold text-red-600">
                  {fieldErrors.project}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label
                htmlFor="developer"
                className="text-start text-xs font-extrabold text-[#0a1122]"
              >
                {locT.developerLabel}
              </Label>
              <Input
                id="developer"
                name="developer"
                type="text"
                dir={dir}
                placeholder={mapUiT.shortDeveloperPlaceholder}
                value={form.developer ?? ''}
                onChange={(e) => update('developer', e.target.value)}
                className={`${subtleInputClass} border-slate-200 bg-white`}
              />
            </div>
          </div>
        )}

        {/* 4. الكود العقاري (Cadastral Code) */}
        <div className="space-y-2.5">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label
                htmlFor="cadastralCode"
                className="text-start text-xs font-extrabold text-[#0a1122]"
              >
                {locT.cadastralLabel}
              </Label>

              {hideCadastralOnSite && hasValidCadastral && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#007a5a]">
                  <Lock className="size-3" />
                  <span>{mapUiT.hiddenFromPublicBadge}</span>
                </span>
              )}
            </div>

            <Input
              id="cadastralCode"
              name="cadastralCode"
              type="text"
              dir="ltr"
              placeholder={mapUiT.shortCadastralPlaceholder}
              value={form.cadastralCode ?? ''}
              onChange={(e) => update('cadastralCode', e.target.value)}
              className={`${subtleInputClass} font-mono transition ${
                hideCadastralOnSite && hasValidCadastral
                  ? 'border-emerald-200 bg-emerald-50/30 text-slate-500'
                  : 'border-slate-200 bg-white'
              }`}
            />
          </div>

          {hasValidCadastral ? (
            <div className="flex flex-col justify-between gap-3 pt-0.5 sm:flex-row sm:items-center">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#2563eb]">
                <CheckCircle2 className="size-4 shrink-0 text-[#2563eb]" />
                <span>{mapUiT.parcelFoundText}</span>
              </div>

              <button
                type="button"
                onClick={() =>
                  update('hideCadastral', !hideCadastralOnSite ? 'true' : 'false')
                }
                className={`inline-flex h-10 items-center justify-center gap-2 rounded-xl border px-4 text-xs font-bold transition ${
                  hideCadastralOnSite
                    ? 'border-[#2563eb] bg-[#2563eb] text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>{mapUiT.hideCadastralBtn}</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
              <CheckCircle2 className="size-4 shrink-0 text-[#2563eb]" />
              <span>{mapUiT.optionalNaprHint}</span>
            </div>
          )}
        </div>
      </div>

      {/* نافذة البحث والخريطة (Uber-style Modal) */}
      {modalOpen && (
        <div className="fixed inset-0 z-[10000] flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4">
          <div className="flex h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:h-[85vh] sm:max-w-3xl sm:rounded-3xl">
            {/* الهيدر */}
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2">
                <div className="flex size-8 items-center justify-center rounded-xl bg-blue-50 text-[#2563eb]">
                  <MapPin className="size-4" />
                </div>
                <h3 className="text-sm font-extrabold text-[#0a1122] sm:text-base">
                  {ui.modalTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={isConfirming}
                className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="size-5" />
              </button>
            </div>

            {/* شريط البحث العلوي (Google Places) */}
            <div className="relative z-20 border-b border-slate-100 bg-white p-3 sm:px-5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 start-3.5 size-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => handleQueryChange(e.target.value)}
                  onFocus={() => {
                    if (suggestions.length > 0) setShowDropdown(true)
                  }}
                  placeholder={ui.searchPlaceholder}
                  className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50/70 ps-10 pe-10 text-start text-sm font-semibold text-[#0a1122] transition placeholder:font-normal placeholder:text-slate-400 focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('')
                      setSuggestions([])
                      setShowDropdown(false)
                    }}
                    className="absolute top-1/2 end-3 -translate-y-1/2 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>

              {showDropdown && (
                <div className="absolute inset-x-3 top-[66px] z-30 max-h-64 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl sm:inset-x-5">
                  {isSearching ? (
                    <div className="flex items-center justify-center gap-2 py-5 text-xs font-semibold text-slate-500">
                      <Loader2 className="size-4 animate-spin text-[#2563eb]" />
                      <span>{ui.searching}</span>
                    </div>
                  ) : suggestions.length > 0 ? (
                    suggestions.map((item) => (
                      <button
                        key={item.placeId}
                        type="button"
                        onClick={() => handleSelectSuggestion(item)}
                        className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-start transition hover:bg-blue-50/70"
                      >
                        <MapPin className="mt-0.5 size-4 shrink-0 text-[#2563eb]" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-bold text-[#0a1122]">
                            {item.mainText}
                          </div>
                          {item.secondaryText && (
                            <div className="truncate text-xs font-medium text-slate-500">
                              {item.secondaryText}
                            </div>
                          )}
                        </div>
                      </button>
                    ))
                  ) : (
                    <div className="py-5 text-center text-xs font-medium text-slate-400">
                      {ui.noResults}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* الخريطة التفاعلية */}
            <div className="relative flex-1 bg-slate-100">
              <div ref={mapContainerRef} className="h-full w-full" />
              <div className="pointer-events-none absolute top-3 inset-x-3 flex justify-center">
                <div className="flex items-center gap-1.5 rounded-full bg-white/95 px-3.5 py-1.5 text-[11px] font-bold text-slate-700 shadow-md backdrop-blur">
                  <Navigation className="size-3.5 text-[#2563eb]" />
                  <span>{ui.dragHint}</span>
                </div>
              </div>
            </div>

            {/* الفوتر: العنوان + زر التأكيد */}
            <div className="border-t border-slate-100 bg-white p-4 sm:px-5">
              <div className="mb-3 flex items-start justify-between gap-3 rounded-xl bg-slate-50 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-bold text-slate-400">
                    {ui.selectedAddress}
                  </div>
                  <div className="truncate text-sm font-extrabold text-[#0a1122]">
                    {isResolvingPin
                      ? ui.locating
                      : draftLoc.street
                        ? `${draftLoc.street}${draftLoc.houseNumber ? ` ${draftLoc.houseNumber}` : ''}`
                        : draftLoc.formattedAddress || draftLoc.displayLabel}
                  </div>
                  <div className="truncate text-xs font-medium text-slate-500">
                    {draftLoc.displayLabel}
                  </div>
                </div>
                {isResolvingPin && (
                  <Loader2 className="mt-1 size-4 shrink-0 animate-spin text-[#2563eb]" />
                )}
              </div>

              <button
                type="button"
                disabled={isConfirming || isResolvingPin}
                onClick={handleConfirmLocation}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#2563eb] px-5 text-sm font-extrabold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-65"
              >
                {isConfirming ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    <span>{ui.confirmingBtn}</span>
                  </>
                ) : (
                  <>
                    <Check className="size-4" />
                    <span>{ui.confirmBtn}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
