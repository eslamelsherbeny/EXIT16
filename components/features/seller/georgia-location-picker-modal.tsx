'use client'

import React, { useEffect, useRef, useState } from 'react'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  Check,
  Loader2,
  MapPin,
  Navigation,
  Search,
  X,
} from 'lucide-react'
import {
  googleFetchNearbyPlacesAction,
  googlePlaceDetailsAction,
  googlePlacesAutocompleteAction,
  googleReverseGeocodeAction,
  type GoogleAutocompleteSuggestion,
  type GoogleNearbyPoi,
  type GoogleResolvedLocation,
} from '@/actions/google-places-actions'

export type ConfirmedLocationPayload = GoogleResolvedLocation & {
  nearbyPlaces: GoogleNearbyPoi[]
}

interface GeorgiaLocationPickerModalProps {
  open: boolean
  onClose: () => void
  onConfirm: (payload: ConfirmedLocationPayload) => void
  locale?: string
  initialCity?: {
    nameEn: string
    lat: number
    lng: number
  } | null
  initialLocation?: {
    lat: number
    lng: number
    street?: string
    houseNumber?: string
    district?: string
    city?: string
    areaId?: string
    displayLabel?: string
    formattedAddress?: string
  } | null
}

type LocaleKey = 'ar' | 'en' | 'ru' | 'ka'

const COPY: Record<
  LocaleKey,
  {
    title: string
    searchPlaceholder: string
    confirmBtn: string
    confirmingBtn: string
    searching: string
    noResults: string
    dragHint: string
    selectedAddress: string
    locating: string
  }
> = {
  ar: {
    title: 'حدد موقع الوحدة بدقة',
    searchPlaceholder: 'اكتب اسم الشارع أو رقم العمارة أو الصق عنوان من Google Maps...',
    confirmBtn: 'تأكيد الموقع',
    confirmingBtn: 'جاري حفظ الموقع والمرافق القريبة...',
    searching: 'جاري البحث...',
    noResults: 'لا توجد نتائج مطابقة',
    dragHint: 'يمكنك سحب الدبوس أو الضغط على الخريطة لضبط مكان العمارة بالضبط',
    selectedAddress: 'العنوان المحدد',
    locating: 'جاري تحديد العنوان...',
  },
  en: {
    title: 'Pin Exact Property Location',
    searchPlaceholder: 'Type street name, building number, or paste Google Maps address...',
    confirmBtn: 'Confirm Location',
    confirmingBtn: 'Saving location & nearby amenities...',
    searching: 'Searching...',
    noResults: 'No matching addresses found',
    dragHint: 'Drag the pin or tap anywhere on the map to adjust the exact building',
    selectedAddress: 'Selected Address',
    locating: 'Resolving address...',
  },
  ru: {
    title: 'Укажите точное расположение',
    searchPlaceholder: 'Введите улицу, номер дома или вставьте адрес из Google Maps...',
    confirmBtn: 'Подтвердить адрес',
    confirmingBtn: 'Сохранение адреса и инфраструктуры...',
    searching: 'Поиск...',
    noResults: 'Ничего не найдено',
    dragHint: 'Перетащите маркер или нажмите на карту для точной настройки',
    selectedAddress: 'Выбранный адрес',
    locating: 'Определение адреса...',
  },
  ka: {
    title: 'მიუთითეთ ზუსტი მდებარეობა',
    searchPlaceholder: 'ჩაწერეთ ქუჩა, ნომერი ან ჩასვით Google Maps მისამართი...',
    confirmBtn: 'მდებარეობის დადასტურება',
    confirmingBtn: 'მდებარეობის და ობიექტების შენახვა...',
    searching: 'ძებნა...',
    noResults: 'შედეგები ვერ მოიძებნა',
    dragHint: 'გადაადგილეთ ნიშნული ან დააჭირეთ რუკაზე ზუსტი ადგილისთვის',
    selectedAddress: 'არჩეული მისამართი',
    locating: 'მისამართის განსაზღვრა...',
  },
}

function normalizeLocale(locale?: string): LocaleKey {
  const code = String(locale || 'en').toLowerCase().slice(0, 2)
  if (code === 'ar' || code === 'ru' || code === 'ka') return code
  return 'en'
}

function makeSessionToken() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export default function GeorgiaLocationPickerModal({
  open,
  onClose,
  onConfirm,
  locale = 'en',
  initialCity,
  initialLocation,
}: GeorgiaLocationPickerModalProps) {
  const activeLocale = normalizeLocale(locale)
  const copy = COPY[activeLocale]

  const defaultLat = initialLocation?.lat ?? initialCity?.lat ?? 41.7151
  const defaultLng = initialLocation?.lng ?? initialCity?.lng ?? 44.8271

  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<GoogleAutocompleteSuggestion[]>([])
  const [showDropdown, setShowDropdown] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [isResolvingPin, setIsResolvingPin] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)

  const [resolved, setResolved] = useState<GoogleResolvedLocation>({
    lat: defaultLat,
    lng: defaultLng,
    street: initialLocation?.street || '',
    houseNumber: initialLocation?.houseNumber || '',
    district: initialLocation?.district || '',
    city: initialLocation?.city || initialCity?.nameEn || 'Tbilisi',
    areaId: initialLocation?.areaId || '',
    displayLabel:
      initialLocation?.displayLabel || initialCity?.nameEn || 'Tbilisi',
    formattedAddress: initialLocation?.formattedAddress || '',
  })

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const markerRef = useRef<maplibregl.Marker | null>(null)
  const sessionTokenRef = useRef<string>(makeSessionToken())
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // منع سكرول الصفحة الخلفية أثناء فتح النافذة
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  // مزامنة الإحداثيات الأولية عند كل فتحة للنافذة
  useEffect(() => {
    if (!open) return
    sessionTokenRef.current = makeSessionToken()
    const lat = initialLocation?.lat ?? initialCity?.lat ?? 41.7151
    const lng = initialLocation?.lng ?? initialCity?.lng ?? 44.8271
    setResolved({
      lat,
      lng,
      street: initialLocation?.street || '',
      houseNumber: initialLocation?.houseNumber || '',
      district: initialLocation?.district || '',
      city: initialLocation?.city || initialCity?.nameEn || 'Tbilisi',
      areaId: initialLocation?.areaId || '',
      displayLabel:
        initialLocation?.displayLabel || initialCity?.nameEn || 'Tbilisi',
      formattedAddress: initialLocation?.formattedAddress || '',
    })
    setQuery(
      initialLocation?.street
        ? `${initialLocation.street}${initialLocation.houseNumber ? ` ${initialLocation.houseNumber}` : ''}`
        : ''
    )
    setSuggestions([])
    setShowDropdown(false)
  }, [open, initialCity, initialLocation])

  // تشغيل خريطة MapLibre
  useEffect(() => {
    if (!open || !mapContainerRef.current) return

    const startLat = initialLocation?.lat ?? initialCity?.lat ?? 41.7151
    const startLng = initialLocation?.lng ?? initialCity?.lng ?? 44.8271
    const startZoom = initialLocation?.lat ? 16 : 13

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
      center: [startLng, startLat],
      zoom: startZoom,
      attributionControl: false,
    })

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')

    const marker = new maplibregl.Marker({
      color: '#2563eb',
      draggable: true,
    })
      .setLngLat([startLng, startLat])
      .addTo(map)

    const resolveCoordinates = async (lat: number, lng: number) => {
      setIsResolvingPin(true)
      const res = await googleReverseGeocodeAction({ lat, lng })
      setIsResolvingPin(false)
      if (res.location) {
        setResolved(res.location)
        const label = res.location.street
          ? `${res.location.street}${res.location.houseNumber ? ` ${res.location.houseNumber}` : ''}`
          : res.location.formattedAddress
        if (label) setQuery(label)
      } else {
        setResolved((prev) => ({ ...prev, lat, lng }))
      }
    }

    marker.on('dragend', () => {
      const pos = marker.getLngLat()
      resolveCoordinates(pos.lat, pos.lng)
    })

    map.on('click', (e) => {
      marker.setLngLat([e.lngLat.lng, e.lngLat.lat])
      resolveCoordinates(e.lngLat.lat, e.lngLat.lng)
    })

    mapRef.current = map
    markerRef.current = marker

    return () => {
      marker.remove()
      map.remove()
      mapRef.current = null
      markerRef.current = null
    }
  }, [open])

  // البحث الفوري مع Debounce 280ms لتوفير الطلبات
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
        cityLat: initialCity?.lat ?? resolved.lat,
        cityLng: initialCity?.lng ?? resolved.lng,
        locale: activeLocale,
        sessionToken: sessionTokenRef.current,
      })
      setIsSearching(false)
      setSuggestions(res.suggestions || [])
    }, 280)
  }

  // عند اختيار اقتراح من قائمة جوجل
  const handleSelectSuggestion = async (item: GoogleAutocompleteSuggestion) => {
    setShowDropdown(false)
    setQuery(item.mainText)
    setIsResolvingPin(true)

    const res = await googlePlaceDetailsAction({
      placeId: item.placeId,
      locale: activeLocale,
      sessionToken: sessionTokenRef.current,
    })

    // تجديد الـ Session Token لعملية البحث القادمة
    sessionTokenRef.current = makeSessionToken()
    setIsResolvingPin(false)

    if (res.location) {
      setResolved(res.location)
      const fullStreet = res.location.street
        ? `${res.location.street}${res.location.houseNumber ? ` ${res.location.houseNumber}` : ''}`
        : item.mainText
      setQuery(fullStreet)

      if (markerRef.current && mapRef.current) {
        markerRef.current.setLngLat([res.location.lng, res.location.lat])
        mapRef.current.flyTo({
          center: [res.location.lng, res.location.lat],
          zoom: 17,
          duration: 700,
        })
      }
    }
  }

  // زر التأكيد النهائي: يجيب المرافق القريبة مرة واحدة ويرجع النتيجة
  const handleConfirmClick = async () => {
    setIsConfirming(true)
    try {
      const nearbyRes = await googleFetchNearbyPlacesAction({
        lat: resolved.lat,
        lng: resolved.lng,
        radiusMeters: 1500,
      })

      onConfirm({
        ...resolved,
        nearbyPlaces: nearbyRes.places || [],
      })
      onClose()
    } finally {
      setIsConfirming(false)
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[10000] flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div className="flex h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:h-[85vh] sm:max-w-3xl sm:rounded-3xl">
        {/* الهيدر */}
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2">
            <div className="flex size-8 items-center justify-center rounded-xl bg-blue-50 text-[#2563eb]">
              <MapPin className="size-4" />
            </div>
            <h3 className="text-sm font-extrabold text-[#0a1122] sm:text-base">
              {copy.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isConfirming}
            className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* شريط البحث العلوي زي أوبر */}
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
              placeholder={copy.searchPlaceholder}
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

          {/* قائمة اقتراحات جوجل (الشارع وتحته الحي والمدينة) */}
          {showDropdown && (
            <div className="absolute inset-x-3 top-[66px] z-30 max-h-64 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl sm:inset-x-5">
              {isSearching ? (
                <div className="flex items-center justify-center gap-2 py-5 text-xs font-semibold text-slate-500">
                  <Loader2 className="size-4 animate-spin text-[#2563eb]" />
                  <span>{copy.searching}</span>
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
                  {copy.noResults}
                </div>
              )}
            </div>
          )}
        </div>

        {/* الخريطة التفاعلية */}
        <div className="relative flex-1 bg-slate-100">
          <div ref={mapContainerRef} className="h-full w-full" />

          {/* شريط إرشادي خفيف أعلى الخريطة */}
          <div className="pointer-events-none absolute top-3 inset-x-3 flex justify-center">
            <div className="flex items-center gap-1.5 rounded-full bg-white/95 px-3.5 py-1.5 text-[11px] font-bold text-slate-700 shadow-md backdrop-blur">
              <Navigation className="size-3.5 text-[#2563eb]" />
              <span>{copy.dragHint}</span>
            </div>
          </div>
        </div>

        {/* الفوتر: عرض العنوان المؤكد + زر التأكيد */}
        <div className="border-t border-slate-100 bg-white p-4 sm:px-5">
          <div className="mb-3 flex items-start justify-between gap-3 rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-bold text-slate-400">
                {copy.selectedAddress}
              </div>
              <div className="truncate text-sm font-extrabold text-[#0a1122]">
                {isResolvingPin
                  ? copy.locating
                  : resolved.street
                    ? `${resolved.street}${resolved.houseNumber ? ` ${resolved.houseNumber}` : ''}`
                    : resolved.formattedAddress || resolved.displayLabel}
              </div>
              <div className="truncate text-xs font-medium text-slate-500">
                {resolved.displayLabel}
              </div>
            </div>
            {isResolvingPin && (
              <Loader2 className="mt-1 size-4 shrink-0 animate-spin text-[#2563eb]" />
            )}
          </div>

          <button
            type="button"
            disabled={isConfirming || isResolvingPin}
            onClick={handleConfirmClick}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#2563eb] px-5 text-sm font-extrabold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-65"
          >
            {isConfirming ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                <span>{copy.confirmingBtn}</span>
              </>
            ) : (
              <>
                <Check className="size-4" />
                <span>{copy.confirmBtn}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
