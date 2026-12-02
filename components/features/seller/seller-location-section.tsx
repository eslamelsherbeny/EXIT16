'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  Circle,
  Contrast,
  Layers,
  Loader2,
  LocateFixed,
  Lock,
  Map as MapIcon,
  MapPin,
  Mountain,
  Navigation,
  Search,
  Sparkles,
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
import {
  apply3DBuildingsToMap,
  getReliableGeorgiaMapStyle,
  highlight3DBuildingAtCoordinates,
  mapDetectedAddressToGeorgiaAreaId,
  type GeorgiaMapThemeMode,
} from '@/lib/georgia-uber-search'
import { useTranslation, type LocaleCode } from '@/lib/i18n'
import { getSellerFormTranslations } from './seller-i18n'
import { RequiredLabel } from './seller-shared'

export { mapDetectedAddressToGeorgiaAreaId }

const GEORGIA_MAX_BOUNDS: [[number, number], [number, number]] = [
  [39.8, 40.9],
  [46.9, 43.7],
]

const MAP_STYLE_ITEMS: Array<{
  id: GeorgiaMapThemeMode
  styleKey:
    | 'streets'
    | 'realistic'
    | 'photoreal'
    | 'hybrid'
    | 'minimal'
    | 'contrast'
  icon: any
}> = [
  { id: 'streets', styleKey: 'streets', icon: MapIcon },
  { id: 'realistic', styleKey: 'realistic', icon: Mountain },
  { id: 'photoreal', styleKey: 'photoreal', icon: Camera },
  { id: 'hybrid', styleKey: 'hybrid', icon: Sparkles },
  { id: 'minimal', styleKey: 'minimal', icon: Circle },
  { id: 'contrast', styleKey: 'contrast', icon: Contrast },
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

function normalizeCityName(name: string): string {
  return String(name || '')
    .replace(/['’`]/g, '')
    .trim()
    .toLowerCase()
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
    streetSearchPlaceholder: string
    openMapBtnTitle: string
    pickOnMapInlineBtn: string
    changeLocationBtn: string
    modalTitle: string
    searchPlaceholder: string
    confirmBtn: string
    confirmingBtn: string
    searching: string
    noResults: string
    dragHint: string
    locating: string
    autoDetectedBadge: string
    locateMeTitle: string
    outsideGeorgiaGpsError: string
    gpsPermissionError: string
    cadastralOptionalHint: string
  }
> = {
  ar: {
    cityLabel: 'المدينة',
    streetSearchPlaceholder: 'اكتب اسم الشارع أو الصقه هنا...',
    openMapBtnTitle: 'تحديد على الخريطة',
    pickOnMapInlineBtn: 'أو حدد الموقع مباشرة على الخريطة',
    changeLocationBtn: 'تعديل على الخريطة',
    modalTitle: 'حدد موقع الوحدة بدقة',
    searchPlaceholder: 'ابحث باسم الشارع أو رقم العمارة...',
    confirmBtn: 'تأكيد الموقع',
    confirmingBtn: 'جاري تأكيد الموقع...',
    searching: 'جاري البحث...',
    noResults: 'لا توجد نتائج مطابقة',
    dragHint: 'قرّب الخريطة واسحب الدبوس على العمارة',
    locating: 'جاري تحديد العنوان...',
    autoDetectedBadge: 'الحي',
    locateMeTitle: 'تحديد موقعي الحالي (GPS)',
    outsideGeorgiaGpsError:
      'موقعك الحالي خارج جورجيا — ابحث عن العنوان أو حرّك الدبوس يدوياً',
    gpsPermissionError:
      'تعذّر الوصول لموقعك — يرجى تفعيل الـ GPS أو البحث يدوياً',
    cadastralOptionalHint:
      'اختياري — يساعد في توثيق الملكية وزيادة ثقة المشترين',
  },
  en: {
    cityLabel: 'City',
    streetSearchPlaceholder: 'Type or paste street name...',
    openMapBtnTitle: 'Pin on map',
    pickOnMapInlineBtn: 'Or pin location directly on the map',
    changeLocationBtn: 'Adjust on map',
    modalTitle: 'Pin Exact Property Location',
    searchPlaceholder: 'Search street name or building number...',
    confirmBtn: 'Confirm Location',
    confirmingBtn: 'Confirming location...',
    searching: 'Searching...',
    noResults: 'No matching addresses found',
    dragHint: 'Zoom in and drag the pin onto the building',
    locating: 'Resolving address...',
    autoDetectedBadge: 'District',
    locateMeTitle: 'Use my current location (GPS)',
    outsideGeorgiaGpsError:
      'Your current location is outside Georgia — search or move the pin manually',
    gpsPermissionError:
      'Unable to access GPS — please allow location access or search manually',
    cadastralOptionalHint:
      'Optional — helps verify ownership & increase buyer trust',
  },
  ru: {
    cityLabel: 'Город',
    streetSearchPlaceholder: 'Введите или вставьте улицу...',
    openMapBtnTitle: 'Указать на карте',
    pickOnMapInlineBtn: 'Или укажите точку прямо на карте',
    changeLocationBtn: 'Изменить на карте',
    modalTitle: 'Укажите точное расположение',
    searchPlaceholder: 'Поиск улицы или номера дома...',
    confirmBtn: 'Подтвердить адрес',
    confirmingBtn: 'Подтверждение адреса...',
    searching: 'Поиск...',
    noResults: 'Ничего не найдено',
    dragHint: 'Приблизьте карту и перетащите маркер на здание',
    locating: 'Определение адреса...',
    autoDetectedBadge: 'Район',
    locateMeTitle: 'Моё текущее местоположение (GPS)',
    outsideGeorgiaGpsError:
      'Вы находитесь за пределами Грузии — найдите адрес вручную',
    gpsPermissionError:
      'Не удалось определить GPS — разрешите доступ или введите адрес',
    cadastralOptionalHint:
      'Необязательно — помогает подтвердить право собственности',
  },
  ka: {
    cityLabel: 'ქალაქი',
    streetSearchPlaceholder: 'ჩაწერეთ ან ჩასვით ქუჩის სახელი...',
    openMapBtnTitle: 'რუკაზე მონიშვნა',
    pickOnMapInlineBtn: 'ან მონიშნეთ მდებარეობა პირდაპირ რუკაზე',
    changeLocationBtn: 'შეცვლა რუკაზე',
    modalTitle: 'მიუთითეთ ზუსტი მდებარეობა',
    searchPlaceholder: 'მოძებნეთ ქუჩა ან შენობის ნომერი...',
    confirmBtn: 'მდებარეობის დადასტურება',
    confirmingBtn: 'მდებარეობის დადასტურება...',
    searching: 'ძებნა...',
    noResults: 'შედეგები ვერ მოიძებნა',
    dragHint: 'მიუახლოვეთ რუკა და დასვით ნიშნული შენობაზე',
    locating: 'მისამართის განსაზღვრა...',
    autoDetectedBadge: 'უბანი',
    locateMeTitle: 'ჩემი მიმდინარე მდებარეობა (GPS)',
    outsideGeorgiaGpsError:
      'თქვენი მდებარეობა საქართველოს ფარგლებს გარეთაა — მოძებნეთ ხელით',
    gpsPermissionError: 'GPS მიუწვდომელია — გთხოვთ მოძებნოთ მისამართი ხელით',
    cadastralOptionalHint:
      'არასავალდებულო — ზრდის მყიდველების ნდობას და ადასტურებს საკუთრებას',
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

  // بحث الشارع المباشر من بره
  const [inlineSuggestions, setInlineSuggestions] = useState<
    GoogleAutocompleteSuggestion[]
  >([])
  const [inlineDropdownOpen, setInlineDropdownOpen] = useState(false)
  const [inlineSearching, setInlineSearching] = useState(false)
  const [houseGeocoding, setHouseGeocoding] = useState(false)
  const inlineStreetWrapRef = useRef<HTMLDivElement | null>(null)
  const inlineSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const houseGeocodeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inlineSessionTokenRef = useRef<string>(makeSessionToken())

  // حالات النافذة المنبثقة
  const [mapStyleMode, setMapStyleMode] =
    useState<GeorgiaMapThemeMode>('realistic')
  const [styleMenuOpen, setStyleMenuOpen] = useState(false)
  const [is3dPitch, setIs3dPitch] = useState(true)
  const is3dPitchRef = useRef(true)
  is3dPitchRef.current = is3dPitch
  const mapStyleModeRef = useRef<GeorgiaMapThemeMode>('realistic')
  mapStyleModeRef.current = mapStyleMode

  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<GoogleAutocompleteSuggestion[]>([])
  const [showDropdown, setShowDropdown] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [isResolvingPin, setIsResolvingPin] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)
  const [gpsLoading, setGpsLoading] = useState(false)
  const [gpsError, setGpsError] = useState('')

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
  const draftLocRef = useRef<GoogleResolvedLocation>(draftLoc)
  draftLocRef.current = draftLoc

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<any>(null)
  const markerRef = useRef<any>(null)
  const styleMenuRef = useRef<HTMLDivElement | null>(null)

  const miniMapContainerRef = useRef<HTMLDivElement | null>(null)
  const miniMapRef = useRef<any>(null)
  const miniMarkerRef = useRef<any>(null)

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

  useEffect(() => {
    if (!inlineDropdownOpen) return
    const handleOutside = (e: MouseEvent) => {
      if (
        inlineStreetWrapRef.current &&
        !inlineStreetWrapRef.current.contains(e.target as Node)
      ) {
        setInlineDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [inlineDropdownOpen])

  useEffect(() => {
    if (!styleMenuOpen) return
    const handleOutside = (e: MouseEvent) => {
      if (
        styleMenuRef.current &&
        !styleMenuRef.current.contains(e.target as Node)
      ) {
        setStyleMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [styleMenuOpen])

  useEffect(() => {
    if (!cities.length || selectedCitySlug) return
    const locText = normalizeCityName(
      `${form.locationDisplay || ''} ${form.location || ''}`
    )
    if (!locText) return
    const found = cities.find(
      (c) =>
        locText.includes(normalizeCityName(c.nameEn)) ||
        locText.includes(c.slug.toLowerCase())
    )
    if (found) setSelectedCitySlug(found.slug)
  }, [cities, form.location, form.locationDisplay, selectedCitySlug])

  const selectedCityObj = useMemo(
    () => cities.find((c) => c.slug === selectedCitySlug) || null,
    [cities, selectedCitySlug]
  )

  const matchAndSelectCity = useCallback(
    (cityName?: string, displayLabel?: string) => {
      if (!cities.length) return
      const cleanCity = normalizeCityName(cityName || displayLabel || '')
      if (!cleanCity) return
      const matched = cities.find(
        (c) =>
          normalizeCityName(c.nameEn) === cleanCity ||
          cleanCity.includes(normalizeCityName(c.nameEn)) ||
          cleanCity.includes(c.slug.toLowerCase())
      )
      if (matched) setSelectedCitySlug(matched.slug)
    },
    [cities]
  )

  const handleSelectCity = (city: GeorgiaCityItem | null) => {
    setInlineDropdownOpen(false)
    setInlineSuggestions([])
    if (!city) {
      setSelectedCitySlug('')
      update('location', '')
      update('locationDisplay', '')
      update('exactStreet', '')
      update('houseNumber', '')
      update('lat', '')
      update('lng', '')
      update('nearbyPlacesJson', '')
      return
    }
    setSelectedCitySlug(city.slug)
    update('location', city.defaultAreaId)
    update('locationDisplay', city.nameEn)
    update('exactStreet', '')
    update('houseNumber', '')
    update('nearbyPlacesJson', '')
    update('lat', String(city.lat.toFixed(6)))
    update('lng', String(city.lng.toFixed(6)))
  }

  const handleClearStreetLocation = () => {
    setInlineDropdownOpen(false)
    setInlineSuggestions([])
    update('exactStreet', '')
    update('houseNumber', '')
    update('nearbyPlacesJson', '')
    if (selectedCityObj) {
      update('location', selectedCityObj.defaultAreaId)
      update('locationDisplay', selectedCityObj.nameEn)
      update('lat', String(selectedCityObj.lat.toFixed(6)))
      update('lng', String(selectedCityObj.lng.toFixed(6)))
    } else {
      update('location', '')
      update('locationDisplay', '')
      update('lat', '')
      update('lng', '')
    }
  }

  // البحث المباشر من أول حرف واحد
  const handleInlineStreetChange = (val: string) => {
    update('exactStreet', val)
    if (inlineSearchTimerRef.current) clearTimeout(inlineSearchTimerRef.current)

    const trimmed = val.trim()
    if (trimmed.length < 1) {
      setInlineSuggestions([])
      setInlineDropdownOpen(false)
      return
    }

    setInlineDropdownOpen(true)
    setInlineSearching(true)

    inlineSearchTimerRef.current = setTimeout(async () => {
      const res = await googlePlacesAutocompleteAction({
        input: trimmed,
        cityLat: selectedCityObj?.lat ?? (Number(form.lat) || 41.7151),
        cityLng: selectedCityObj?.lng ?? (Number(form.lng) || 44.8271),
        locale: activeLocale,
        sessionToken: inlineSessionTokenRef.current,
      })
      setInlineSearching(false)
      setInlineSuggestions(res.suggestions || [])
    }, 260)
  }

  const handleSelectInlineSuggestion = async (
    item: GoogleAutocompleteSuggestion
  ) => {
    setInlineDropdownOpen(false)
    const res = await googlePlaceDetailsAction({
      placeId: item.placeId,
      locale: activeLocale,
      sessionToken: inlineSessionTokenRef.current,
    })
    inlineSessionTokenRef.current = makeSessionToken()

    if (res.location) {
      const loc = res.location
      update('lat', String(loc.lat.toFixed(6)))
      update('lng', String(loc.lng.toFixed(6)))
      update('exactStreet', loc.street || item.mainText)
      if (loc.houseNumber) update('houseNumber', loc.houseNumber)
      if (loc.areaId) update('location', loc.areaId)
      if (loc.displayLabel) update('locationDisplay', loc.displayLabel)
      matchAndSelectCity(loc.city, loc.displayLabel)

      googleFetchNearbyPlacesAction({
        lat: loc.lat,
        lng: loc.lng,
        radiusMeters: 2000,
      })
        .then((nearbyRes) => {
          if (Array.isArray(nearbyRes.places) && nearbyRes.places.length > 0) {
            update('nearbyPlacesJson', JSON.stringify(nearbyRes.places))
          }
        })
        .catch(() => {})
    }
  }

  const handleHouseNumberChange = (val: string) => {
    update('houseNumber', val)
    if (houseGeocodeTimerRef.current) clearTimeout(houseGeocodeTimerRef.current)

    const streetClean = (form.exactStreet || '').trim()
    const houseClean = val.trim()
    if (streetClean.length < 2) return

    houseGeocodeTimerRef.current = setTimeout(async () => {
      setHouseGeocoding(true)
      try {
        const cityCtx = selectedCityObj?.nameEn || 'Tbilisi'
        const searchStr = houseClean
          ? `${streetClean} ${houseClean}, ${cityCtx}`
          : `${streetClean}, ${cityCtx}`

        const token = makeSessionToken()
        const autoRes = await googlePlacesAutocompleteAction({
          input: searchStr,
          cityLat: selectedCityObj?.lat ?? (Number(form.lat) || 41.7151),
          cityLng: selectedCityObj?.lng ?? (Number(form.lng) || 44.8271),
          locale: activeLocale,
          sessionToken: token,
        })

        const firstMatch = autoRes.suggestions?.[0]
        if (firstMatch?.placeId) {
          const detRes = await googlePlaceDetailsAction({
            placeId: firstMatch.placeId,
            locale: activeLocale,
            sessionToken: token,
          })
          if (
            detRes.location &&
            isPointInsideGeorgia(detRes.location.lat, detRes.location.lng)
          ) {
            update('lat', String(detRes.location.lat.toFixed(6)))
            update('lng', String(detRes.location.lng.toFixed(6)))
            if (detRes.location.areaId) update('location', detRes.location.areaId)
            if (detRes.location.displayLabel) {
              update('locationDisplay', detRes.location.displayLabel)
            }
          }
        }
      } finally {
        setHouseGeocoding(false)
      }
    }, 550)
  }

  const openLocationModal = useCallback(() => {
    setInlineDropdownOpen(false)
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
      areaId:
        form.location || selectedCityObj?.defaultAreaId || 'Tbilisi - Saburtalo',
      displayLabel:
        form.locationDisplay || selectedCityObj?.nameEn || 'Tbilisi',
      formattedAddress: '',
    })

    setQuery(
      form.exactStreet
        ? `${form.exactStreet}${form.houseNumber ? ` ${form.houseNumber}` : ''}`
        : ''
    )
    setSuggestions([])
    setShowDropdown(false)
    setStyleMenuOpen(false)
    setGpsError('')
    setModalOpen(true)
  }, [form, selectedCityObj])

  useEffect(() => {
    if (!modalOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [modalOpen])

  const resolveCoordinatesOnMap = useCallback(async (lat: number, lng: number) => {
    if (!isPointInsideGeorgia(lat, lng)) return
    setGpsError('')
    const map = mapRef.current
    if (map) {
      highlight3DBuildingAtCoordinates(map, lng, lat)
      if (map.getZoom() < 17.5) {
        map.easeTo({ center: [lng, lat], zoom: 18.0, duration: 400 })
      }
    }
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
  }, [])

  useEffect(() => {
    if (!modalOpen) return
    let mounted = true
    let map: any = null
    let marker: any = null

    const startLat = draftLocRef.current.lat
    const startLng = draftLocRef.current.lng
    const startZoom = form.exactStreet ? 18.0 : 13.5
    const initialMode = mapStyleModeRef.current

    loadSellerMapLibre()
      .then((maplibregl) => {
        if (!mounted || !mapContainerRef.current || !maplibregl) return

        map = new maplibregl.Map({
          container: mapContainerRef.current,
          style: getReliableGeorgiaMapStyle(initialMode),
          center: [startLng, startLat],
          zoom: startZoom,
          pitch: is3dPitchRef.current ? 45 : 0,
          bearing: is3dPitchRef.current ? -10 : 0,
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

        map.on('load', () => {
          apply3DBuildingsToMap(
            map,
            activeLocale,
            initialMode,
            is3dPitchRef.current
          )
          highlight3DBuildingAtCoordinates(map, startLng, startLat)
          setTimeout(() => map?.resize(), 120)
        })

        marker.on('dragend', () => {
          const pos = marker.getLngLat()
          void resolveCoordinatesOnMap(pos.lat, pos.lng)
        })

        map.on('click', (e: any) => {
          const lat = Number(e?.lngLat?.lat)
          const lng = Number(e?.lngLat?.lng)
          if (isPointInsideGeorgia(lat, lng)) {
            marker.setLngLat([lng, lat])
            void resolveCoordinatesOnMap(lat, lng)
          }
        })

        mapRef.current = map
        markerRef.current = marker
      })
      .catch(() => {})

    return () => {
      mounted = false
      if (marker) marker.remove()
      if (map) map.remove()
      mapRef.current = null
      markerRef.current = null
    }
  }, [modalOpen, resolveCoordinatesOnMap])

  const handleDetectMyGps = () => {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      setGpsError(ui.gpsPermissionError)
      return
    }
    setGpsLoading(true)
    setGpsError('')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLoading(false)
        const lat = pos.coords.latitude
        const lng = pos.coords.longitude
        if (!isPointInsideGeorgia(lat, lng)) {
          setGpsError(ui.outsideGeorgiaGpsError)
          return
        }
        if (markerRef.current && mapRef.current) {
          markerRef.current.setLngLat([lng, lat])
          mapRef.current.flyTo({
            center: [lng, lat],
            zoom: 18.2,
            pitch: is3dPitchRef.current ? 45 : 0,
            duration: 650,
          })
        }
        void resolveCoordinatesOnMap(lat, lng)
      },
      () => {
        setGpsLoading(false)
        setGpsError(ui.gpsPermissionError)
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  const handleSelectMapStyle = (nextMode: GeorgiaMapThemeMode) => {
    const prevBase = getReliableGeorgiaMapStyle(mapStyleModeRef.current)
    const nextBase = getReliableGeorgiaMapStyle(nextMode)

    setMapStyleMode(nextMode)
    setStyleMenuOpen(false)
    const map = mapRef.current
    if (!map) return

    if (prevBase !== nextBase) {
      map.setStyle(nextBase)
      map.once('style.load', () => {
        apply3DBuildingsToMap(map, activeLocale, nextMode, is3dPitchRef.current)
        highlight3DBuildingAtCoordinates(
          map,
          draftLocRef.current.lng,
          draftLocRef.current.lat
        )
      })
    } else if (map.isStyleLoaded?.()) {
      apply3DBuildingsToMap(map, activeLocale, nextMode, is3dPitchRef.current)
      highlight3DBuildingAtCoordinates(
        map,
        draftLocRef.current.lng,
        draftLocRef.current.lat
      )
    }
  }

  const handleToggle3d = () => {
    const next = !is3dPitch
    setIs3dPitch(next)
    const map = mapRef.current
    if (!map) return
    map.easeTo({
      pitch: next ? 45 : 0,
      bearing: next ? -10 : 0,
      duration: 380,
    })
    if (map.isStyleLoaded?.()) {
      apply3DBuildingsToMap(map, activeLocale, mapStyleModeRef.current, next)
    }
  }

  const confirmedLat = Number(form.lat)
  const confirmedLng = Number(form.lng)
  const hasValidCoords = isPointInsideGeorgia(confirmedLat, confirmedLng)
  const hasStreetSelected = Boolean(form.exactStreet?.trim())
  const showInlineMap = Boolean(
    hasValidCoords && (hasStreetSelected || selectedCitySlug)
  )

  useEffect(() => {
    if (!showInlineMap) return
    let mounted = true
    let miniMap: any = null
    let miniMarker: any = null

    const initLat = isPointInsideGeorgia(Number(form.lat), Number(form.lng))
      ? Number(form.lat)
      : 41.7151
    const initLng = isPointInsideGeorgia(Number(form.lat), Number(form.lng))
      ? Number(form.lng)
      : 44.8271

    loadSellerMapLibre()
      .then((maplibregl) => {
        if (!mounted || !miniMapContainerRef.current || !maplibregl) return

        miniMap = new maplibregl.Map({
          container: miniMapContainerRef.current,
          style: getReliableGeorgiaMapStyle('realistic'),
          center: [initLng, initLat],
          zoom: form.exactStreet ? 16.5 : 12.5,
          pitch: form.exactStreet ? 42 : 0,
          bearing: form.exactStreet ? -10 : 0,
          cooperativeGestures: true,
          attributionControl: false,
          locale: {
            'ScrollZoomBlocker.CtrlMessage': mapUiT.windowsHelpText,
            'ScrollZoomBlocker.CmdMessage': mapUiT.macHelpText,
            'TouchPanBlocker.Message': mapUiT.mobileHelpText,
          },
        })

        miniMarker = new maplibregl.Marker({ color: '#ea580c' })
          .setLngLat([initLng, initLat])
          .addTo(miniMap)

        miniMap.on('load', () => {
          apply3DBuildingsToMap(miniMap, activeLocale, 'realistic', true)
          if (form.exactStreet) {
            highlight3DBuildingAtCoordinates(miniMap, initLng, initLat)
          }
        })

        miniMapRef.current = miniMap
        miniMarkerRef.current = miniMarker
      })
      .catch(() => {})

    return () => {
      mounted = false
      if (miniMarker) miniMarker.remove()
      if (miniMap) miniMap.remove()
      miniMapRef.current = null
      miniMarkerRef.current = null
    }
  }, [showInlineMap, activeLocale])

  useEffect(() => {
    const map = miniMapRef.current
    const marker = miniMarkerRef.current
    if (!map || !marker || !hasValidCoords) return

    marker.setLngLat([confirmedLng, confirmedLat])
    map.flyTo({
      center: [confirmedLng, confirmedLat],
      zoom: hasStreetSelected ? 16.5 : 12.5,
      pitch: hasStreetSelected ? 42 : 0,
      bearing: hasStreetSelected ? -10 : 0,
      duration: 600,
    })
    if (hasStreetSelected) {
      setTimeout(() => {
        if (miniMapRef.current) {
          highlight3DBuildingAtCoordinates(
            miniMapRef.current,
            confirmedLng,
            confirmedLat
          )
        }
      }, 650)
    }
  }, [confirmedLat, confirmedLng, hasValidCoords, hasStreetSelected])

  // البحث داخل النافذة المنبثقة من أول حرف واحد
  const handleQueryChange = (val: string) => {
    setQuery(val)
    setGpsError('')
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current)

    const trimmed = val.trim()
    if (trimmed.length < 1) {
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
    }, 260)
  }

  const handleSelectSuggestion = async (item: GoogleAutocompleteSuggestion) => {
    setShowDropdown(false)
    setGpsError('')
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
          zoom: 18.2,
          pitch: is3dPitchRef.current ? 45 : 0,
          duration: 650,
        })
        highlight3DBuildingAtCoordinates(
          mapRef.current,
          res.location.lng,
          res.location.lat
        )
      }
    }
  }

  const handleConfirmLocation = async () => {
    setIsConfirming(true)
    try {
      const nearbyRes = await googleFetchNearbyPlacesAction({
        lat: draftLoc.lat,
        lng: draftLoc.lng,
        radiusMeters: 2000,
      })

      const places = nearbyRes.places || []

      update('lat', String(draftLoc.lat.toFixed(6)))
      update('lng', String(draftLoc.lng.toFixed(6)))
      update('exactStreet', draftLoc.street || query.trim())
      update('houseNumber', draftLoc.houseNumber || '')
      if (draftLoc.areaId) update('location', draftLoc.areaId)
      if (draftLoc.displayLabel) update('locationDisplay', draftLoc.displayLabel)
      update('nearbyPlacesJson', JSON.stringify(places))

      matchAndSelectCity(draftLoc.city, draftLoc.displayLabel)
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
        <div
          id="field-wrap-location"
          className="relative z-40 flex flex-col gap-2"
        >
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

        {/* 2. الشارع (بحث من أول حرف + زرار واضح للتحديد على الخريطة) + رقم المبنى */}
        <div className="relative z-30 grid grid-cols-1 items-start gap-4 sm:grid-cols-3">
          <div
            id="field-wrap-exactStreet"
            ref={inlineStreetWrapRef}
            className="relative flex flex-col gap-2 sm:col-span-2"
          >
            <Label
              htmlFor="exactStreet"
              className="text-start text-xs font-extrabold text-[#0a1122]"
            >
              <RequiredLabel>{locT.streetLabel}</RequiredLabel>
            </Label>

            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute top-1/2 start-3.5 size-4 -translate-y-1/2 text-[#2563eb]" />
              <Input
                id="exactStreet"
                name="exactStreet"
                type="text"
                dir={dir}
                autoComplete="off"
                placeholder={ui.streetSearchPlaceholder}
                value={form.exactStreet ?? ''}
                onFocus={() => {
                  if (inlineSuggestions.length > 0) setInlineDropdownOpen(true)
                }}
                onChange={(e) => handleInlineStreetChange(e.target.value)}
                className={`${subtleInputClass} ps-10 pe-16 ${
                  fieldErrors.exactStreet
                    ? 'border-2 border-red-500 bg-red-50/20'
                    : 'border-slate-200 bg-white'
                }`}
              />

              <div className="absolute top-1/2 end-2 flex -translate-y-1/2 items-center gap-1">
                {form.exactStreet && (
                  <button
                    type="button"
                    onClick={handleClearStreetLocation}
                    className="rounded-full p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="size-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={openLocationModal}
                  title={ui.openMapBtnTitle}
                  className="flex size-8 items-center justify-center rounded-lg bg-orange-50 text-[#ea580c] transition hover:bg-orange-100"
                >
                  <MapPin className="size-4" />
                </button>
              </div>
            </div>

            {/* زرار واضح تحت حقل الشارع مباشرة لفتح الخريطة بدون سكرول */}
            <button
              type="button"
              onClick={openLocationModal}
              className="inline-flex w-fit items-center gap-1.5 text-xs font-extrabold text-[#2563eb] transition hover:text-blue-700 hover:underline"
            >
              <MapPin className="size-3.5 shrink-0 text-[#ea580c]" />
              <span>{ui.pickOnMapInlineBtn}</span>
            </button>

            {inlineDropdownOpen && (
              <div className="absolute top-[78px] start-0 z-50 max-h-64 w-full overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xl">
                {inlineSearching ? (
                  <div className="flex items-center justify-center gap-2 py-5 text-xs font-semibold text-slate-500">
                    <Loader2 className="size-4 animate-spin text-[#2563eb]" />
                    <span>{ui.searching}</span>
                  </div>
                ) : inlineSuggestions.length > 0 ? (
                  inlineSuggestions.map((item) => (
                    <button
                      key={item.placeId}
                      type="button"
                      onClick={() => handleSelectInlineSuggestion(item)}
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

            {fieldErrors.exactStreet && (
              <p className="mt-1 text-start text-xs font-extrabold text-red-600">
                {fieldErrors.exactStreet}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label
              htmlFor="houseNumber"
              className="flex items-center justify-between text-start text-xs font-extrabold text-[#0a1122]"
            >
              <span>{locT.houseNoLabel}</span>
              {houseGeocoding && (
                <Loader2 className="size-3 animate-spin text-[#2563eb]" />
              )}
            </Label>
            <Input
              id="houseNumber"
              name="houseNumber"
              type="text"
              dir="ltr"
              placeholder={mapUiT.shortHousePlaceholder}
              value={form.houseNumber ?? ''}
              onChange={(e) => handleHouseNumberChange(e.target.value)}
              className={`${subtleInputClass} border-slate-200 bg-white`}
            />
          </div>
        </div>

        {/* خريطة المعاينة الخارجية */}
        {showInlineMap && (
          <div className="relative z-10 isolate overflow-hidden rounded-2xl border border-emerald-200 bg-emerald-50/35 shadow-2xs">
            <div
              dir="ltr"
              className="relative h-[280px] w-full overflow-hidden bg-slate-100 sm:h-[340px]"
            >
              <div ref={miniMapContainerRef} className="h-full w-full" />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="truncate text-xs font-extrabold text-[#0a1122] sm:text-sm">
                  {form.exactStreet
                    ? `${form.exactStreet}${form.houseNumber ? ` ${form.houseNumber}` : ''}`
                    : form.locationDisplay || selectedCityObj?.nameEn || 'Georgia'}
                </p>
                {form.exactStreet && (
                  <p className="truncate text-[11px] font-medium text-slate-500">
                    {form.locationDisplay || 'Georgia'}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={openLocationModal}
                className="shrink-0 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-[#2563eb] shadow-2xs transition hover:bg-blue-50"
              >
                {ui.changeLocationBtn}
              </button>
            </div>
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

        {/* 4. الكود العقاري (اختياري) */}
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
              <span>{ui.cadastralOptionalHint}</span>
            </div>
          )}
        </div>
      </div>

      {/* نافذة البحث والخريطة (Full-Screen Uber Style) */}
      {modalOpen && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/55 sm:p-4 sm:backdrop-blur-[2px]">
          <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-white shadow-2xl sm:h-[88vh] sm:max-w-3xl sm:rounded-3xl">
            <div className="relative z-20 border-b border-slate-100 bg-white px-3 py-2.5 sm:px-5 sm:py-3">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MapPin className="size-4 text-[#2563eb]" />
                  <h3 className="text-sm font-extrabold text-[#0a1122]">
                    {ui.modalTitle}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={isConfirming}
                  className="rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="size-5" />
                </button>
              </div>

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
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/80 ps-10 pe-9 text-start text-sm font-semibold text-[#0a1122] transition placeholder:font-normal placeholder:text-slate-400 focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15 sm:h-11"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('')
                      setSuggestions([])
                      setShowDropdown(false)
                    }}
                    className="absolute top-1/2 end-2.5 -translate-y-1/2 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>

              {showDropdown && (
                <div className="absolute inset-x-3 top-[92px] z-30 max-h-64 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl sm:inset-x-5 sm:top-[98px]">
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

            <div dir="ltr" className="relative flex-1 bg-slate-100">
              <div ref={mapContainerRef} className="h-full w-full" />

              <div
                dir={dir}
                className="pointer-events-none absolute top-2.5 inset-x-3 z-10 flex justify-center"
              >
                {gpsError ? (
                  <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50/95 px-3.5 py-2 text-[11px] font-bold text-amber-900 shadow-md backdrop-blur">
                    <AlertCircle className="size-4 shrink-0 text-amber-600" />
                    <span>{gpsError}</span>
                    <button
                      type="button"
                      onClick={() => setGpsError('')}
                      className="ms-1 rounded-full p-0.5 text-amber-700 hover:bg-amber-100"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1 text-[11px] font-bold text-slate-700 shadow-md backdrop-blur">
                    <Navigation className="size-3 shrink-0 text-[#2563eb]" />
                    <span className="truncate">{ui.dragHint}</span>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={gpsLoading}
                onClick={handleDetectMyGps}
                title={ui.locateMeTitle}
                className="absolute bottom-36 right-2.5 z-10 flex size-11 items-center justify-center rounded-2xl border border-blue-100 bg-white text-[#2563eb] shadow-lg transition hover:bg-blue-50 active:scale-95 disabled:opacity-60"
              >
                {gpsLoading ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <LocateFixed className="size-5" />
                )}
              </button>

              <div
                ref={styleMenuRef}
                className="absolute bottom-24 right-2.5 z-10 flex items-center"
              >
                {styleMenuOpen && (
                  <div
                    dir={dir}
                    className="absolute bottom-12 right-0 z-30 grid w-[240px] grid-cols-2 gap-1.5 rounded-2xl border border-slate-200/90 bg-white/95 p-2 shadow-xl backdrop-blur-md"
                  >
                    {MAP_STYLE_ITEMS.map((opt) => {
                      const active = mapStyleMode === opt.id
                      const IconComp = opt.icon
                      const labelText =
                        mapUiT.styles?.[opt.styleKey] || opt.styleKey
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSelectMapStyle(opt.id)}
                          className={`flex items-center gap-2 rounded-xl px-2.5 py-2 text-start text-xs font-extrabold transition ${
                            active
                              ? 'bg-[#2563eb] text-white shadow-2xs'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <IconComp
                            className={`size-3.5 shrink-0 ${
                              active ? 'text-white' : 'text-slate-500'
                            }`}
                          />
                          <span className="truncate">{labelText}</span>
                        </button>
                      )
                    })}
                  </div>
                )}

                <div className="flex items-center overflow-hidden rounded-xl border border-slate-200/90 bg-white/95 shadow-md backdrop-blur-md">
                  <button
                    type="button"
                    onClick={handleToggle3d}
                    className={`flex h-9 min-w-[40px] items-center justify-center px-2.5 text-xs font-black transition ${
                      is3dPitch
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-transparent text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    3D
                  </button>
                  <button
                    type="button"
                    onClick={() => setStyleMenuOpen((p) => !p)}
                    title={mapUiT.mapStylesTitle}
                    className={`flex size-9 items-center justify-center border-l border-slate-200/80 transition ${
                      styleMenuOpen
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-transparent text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Layers className="size-4" />
                  </button>
                </div>
              </div>
            </div>

            <div className="border-t border-slate-100 bg-white px-3.5 py-3 sm:px-5 sm:py-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-extrabold text-[#0a1122] sm:text-sm">
                    {isResolvingPin
                      ? ui.locating
                      : draftLoc.street
                        ? `${draftLoc.street}${draftLoc.houseNumber ? ` ${draftLoc.houseNumber}` : ''}`
                        : draftLoc.formattedAddress || draftLoc.displayLabel}
                  </div>
                  <div className="truncate text-[11px] font-medium text-slate-500">
                    {draftLoc.displayLabel}
                  </div>
                </div>
                {isResolvingPin && (
                  <Loader2 className="size-4 shrink-0 animate-spin text-[#2563eb]" />
                )}
              </div>

              <button
                type="button"
                disabled={isConfirming || isResolvingPin}
                onClick={handleConfirmLocation}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#2563eb] px-5 text-sm font-extrabold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-65 sm:h-12"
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
