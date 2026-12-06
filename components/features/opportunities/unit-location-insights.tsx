'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  CloudSun,
  Compass,
  Footprints,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Plane,
  Plus,
  TrainFront,
} from 'lucide-react'
import type {
  NearbyPlaceCategory,
  RealNearbyPlaceItem,
} from '@/actions/georgia-geocode-action'
import { getCoordinatesForArea } from '@/lib/geo/data/coordinates'
import {
  getInstantGeorgiaNearbyPlaces,
  haversineMetersClient,
  OFFICIAL_METRO_POIS,
} from '@/lib/geo/nearby-places'
import {
  apply3DBuildingsToMap,
  geocodeExactBuildingInGeorgia,
  getReliableGeorgiaMapStyle,
  highlight3DBuildingAtCoordinates,
  type GeorgiaMapThemeMode,
} from '@/lib/geo/map-and-search'
import { getLocalizedGeorgiaAreaName } from '@/components/shared/georgia-areas'
import { useTranslation, type LocaleCode } from '@/lib/i18n/provider'
import {
  calculateSivrceMobilityBreakdown,
  CATEGORY_ICONS,
  createExactUnitPinElement,
  formatTravelEstimate,
  getLocalizedPlaceName,
  loadMapLibreFromCDN,
  MAP_STYLE_OPTIONS,
  SunAndDaylightInteractiveCard,
  type NearbyCategoryKey,
} from './unit-sun-daylight-card'

/**
 * إخفاء طبقات أرقام المباني من خريطة تفاصيل الوحدة
 */
function hideMapHouseNumberLayers(map: any) {
  try {
    const layers = map?.getStyle?.()?.layers || []
    for (const layer of layers) {
      const id = String(layer.id || '').toLowerCase()
      const sourceLayer = String(
        (layer as any)['source-layer'] || ''
      ).toLowerCase()
      const textField = JSON.stringify(
        layer.layout?.['text-field'] || ''
      ).toLowerCase()

      if (
        id.includes('housenumber') ||
        id.includes('house_number') ||
        id.includes('house-number') ||
        id.includes('housenum') ||
        (id.includes('building') && id.includes('num')) ||
        sourceLayer.includes('housenumber') ||
        sourceLayer.includes('house_number') ||
        textField.includes('housenumber')
      ) {
        try {
          if (map.getLayoutProperty(layer.id, 'visibility') !== 'none') {
            map.setLayoutProperty(layer.id, 'visibility', 'none')
          }
        } catch {}
      }
    }
  } catch {}
}

function mapGoogleCategoryToUi(
  rawCat: string,
  placeName: string
): NearbyPlaceCategory {
  const c = String(rawCat || '').trim().toLowerCase()
  const n = String(placeName || '').toLowerCase()

  if (c === 'metro' || c === 'subway_station') return 'metro'
  if (c === 'university') return 'university'
  if (c === 'kindergarten' || c === 'preschool') return 'kindergarten'
  if (c === 'bus' || c === 'bus_station' || c === 'bus_stop') return 'bus'
  if (
    c === 'clinic' ||
    c === 'hospital' ||
    c === 'doctor' ||
    c === 'dental_clinic'
  ) {
    return 'clinic'
  }
  if (
    c === 'market' ||
    c === 'supermarket' ||
    c === 'grocery_store' ||
    c === 'convenience_store'
  ) {
    return 'market'
  }
  if (c === 'restaurants' || c === 'restaurant' || c === 'cafe') {
    return 'restaurants'
  }
  if (c === 'pharmacy' || c === 'drugstore') return 'pharmacy'
  if (c === 'gym' || c === 'fitness_center') return 'gym'
  if (c === 'bank' || c === 'atm') return 'bank'
  if (c === 'park') return 'park'
  if (c === 'landmark') return 'landmark'

  // دعم التنسيقات القديمة المحفوظة مسبقاً قبل فصل الفئات
  if (c === 'transit') {
    if (
      n.includes('metro') ||
      n.includes('subway') ||
      n.includes('მეტრო') ||
      n.includes('m/s')
    ) {
      return 'metro'
    }
    return 'bus'
  }
  if (c === 'school') {
    if (
      n.includes('university') ||
      n.includes('college') ||
      n.includes('academy') ||
      n.includes('უნივერსიტეტი')
    ) {
      return 'university'
    }
    if (
      n.includes('kindergarten') ||
      n.includes('preschool') ||
      n.includes('ბაღი')
    ) {
      return 'kindergarten'
    }
    return 'school'
  }

  return 'landmark'
}

function normalizeAndEnrichCachedPlaces(
  rawList: any[],
  unitLat: number,
  unitLng: number,
  locale: LocaleCode
): RealNearbyPlaceItem[] {
  const activeLang: 'ar' | 'en' | 'ru' | 'ka' = [
    'ar',
    'en',
    'ru',
    'ka',
  ].includes(locale)
    ? (locale as 'ar' | 'en' | 'ru' | 'ka')
    : 'en'

  const normalized: RealNearbyPlaceItem[] = []
  const seenKeys = new Set<string>()

  for (let idx = 0; idx < rawList.length; idx++) {
    const p = rawList[idx]
    if (!p || typeof p !== 'object' || !p.name) continue

    const pLat = Number(p.lat)
    const pLng = Number(p.lng)
    const hasCoords =
      Number.isFinite(pLat) &&
      Number.isFinite(pLng) &&
      pLat >= 40.9 &&
      pLat <= 43.7 &&
      pLng >= 39.8 &&
      pLng <= 46.9

    const computedDist = hasCoords
      ? haversineMetersClient(unitLat, unitLng, pLat, pLng)
      : Math.max(10, Math.round(Number(p.distanceMeters) || 100))

    if (computedDist > 3150) continue

    const category = mapGoogleCategoryToUi(p.category, p.name)
    const dedupKey = `${category}:${String(p.name).trim().toLowerCase()}`
    if (seenKeys.has(dedupKey)) continue
    seenKeys.add(dedupKey)

    normalized.push({
      id: String(p.id || `gpoi-${idx}`),
      name: String(p.name),
      ...(p.names && typeof p.names === 'object' ? { names: p.names } : {}),
      category,
      lat: hasCoords ? pLat : 0,
      lng: hasCoords ? pLng : 0,
      distanceMeters: Math.max(10, computedDist),
    })
  }

  // ضمان ظهور محطات مترو تبليسي الرسمية ضمن نطاق 3 كم (حتى للوحدات القديمة)
  const existingMetros = normalized.filter((p) => p.category === 'metro')
  for (const m of OFFICIAL_METRO_POIS) {
    const dist = haversineMetersClient(unitLat, unitLng, m.lat, m.lng)
    if (dist > 3000) continue
    const alreadyPresent = existingMetros.some(
      (em) =>
        em.lat > 0 &&
        em.lng > 0 &&
        haversineMetersClient(em.lat, em.lng, m.lat, m.lng) <= 350
    )
    if (!alreadyPresent) {
      normalized.push({
        id: m.id,
        name: m.names[activeLang] || m.names.en,
        names: m.names,
        category: 'metro',
        lat: m.lat,
        lng: m.lng,
        distanceMeters: dist,
      })
    }
  }

  // دعم الجامعات ضمن 3 كم للوحدات المحفوظة قبل فصل فئة الجامعات
  const hasUniversities = normalized.some((p) => p.category === 'university')
  if (!hasUniversities) {
    const instantFallback = getInstantGeorgiaNearbyPlaces(
      unitLat,
      unitLng,
      locale
    )
    const fallbackUnis = instantFallback.filter(
      (p) => p.category === 'university' && p.distanceMeters <= 3000
    )
    for (const u of fallbackUnis) {
      const k = `university:${u.name.trim().toLowerCase()}`
      if (!seenKeys.has(k)) {
        seenKeys.add(k)
        normalized.push(u)
      }
    }
  }

  return normalized.sort((a, b) => a.distanceMeters - b.distanceMeters)
}

export function UnitLocationInsights({
  areaId,
  locationDisplay,
  exactStreet,
  houseNumber,
  savedLat,
  savedLng,
  cachedPlaces,
  locale = 'ar',
}: {
  unitId?: string
  areaId: string | null
  locationDisplay?: string
  exactStreet?: string
  houseNumber?: string
  savedLat?: number | null
  savedLng?: number | null
  cachedPlaces?: RealNearbyPlaceItem[] | null
  t?: any
  locale?: string
}) {
  const { t: dict } = useTranslation()
  const activeLocale = (locale as LocaleCode) || 'ar'
  const iT = dict.unitDetailsPage.locationInsights

  const defaultCoords = getCoordinatesForArea(areaId)
  const hasSavedExactCoords = Boolean(
    savedLat &&
      savedLng &&
      Number.isFinite(Number(savedLat)) &&
      Number.isFinite(Number(savedLng)) &&
      Number(savedLat) >= 40.9 &&
      Number(savedLat) <= 43.7 &&
      Number(savedLng) >= 39.8 &&
      Number(savedLng) <= 46.9
  )

  const [coords, setCoords] = useState<{ lat: number; lng: number }>(() => ({
    lat: hasSavedExactCoords ? Number(savedLat) : defaultCoords.lat,
    lng: hasSavedExactCoords ? Number(savedLng) : defaultCoords.lng,
  }))

  const localizedArea =
    locationDisplay || getLocalizedGeorgiaAreaName(areaId, activeLocale)

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapInstanceRef = useRef<any>(null)
  const markerInstanceRef = useRef<any>(null)
  const styleMenuRef = useRef<HTMLDivElement | null>(null)

  const [isLocationSectionOpen, setIsLocationSectionOpen] = useState(true)
  const [mapStyleMode, setMapStyleMode] =
    useState<GeorgiaMapThemeMode>('realistic')
  const [styleMenuOpen, setStyleMenuOpen] = useState(false)
  const [is3D, setIs3D] = useState(true)
  const is3DRef = useRef(true)
  is3DRef.current = is3D
  const mapStyleModeRef = useRef<GeorgiaMapThemeMode>('realistic')
  mapStyleModeRef.current = mapStyleMode

  const [isFullscreenMap, setIsFullscreenMap] = useState(false)
  const [activeCategory, setActiveCategory] =
    useState<NearbyCategoryKey>('all')
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>(
    {}
  )

  const [weatherInfo, setWeatherInfo] = useState<{
    temp: number
    aqi: number
  }>({ temp: 18, aqi: 22 })

  const places = useMemo(() => {
    if (Array.isArray(cachedPlaces) && cachedPlaces.length >= 3) {
      return normalizeAndEnrichCachedPlaces(
        cachedPlaces,
        coords.lat,
        coords.lng,
        activeLocale
      )
    }
    return getInstantGeorgiaNearbyPlaces(coords.lat, coords.lng, activeLocale)
  }, [cachedPlaces, coords.lat, coords.lng, activeLocale])

  const mobilityBreakdown = useMemo(
    () =>
      calculateSivrceMobilityBreakdown(
        places,
        coords.lat,
        coords.lng,
        activeLocale
      ),
    [places, coords.lat, coords.lng, activeLocale]
  )

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (
        styleMenuRef.current &&
        !styleMenuRef.current.contains(e.target as Node)
      ) {
        setStyleMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [])

  useEffect(() => {
    if (!isFullscreenMap) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [isFullscreenMap])

  useEffect(() => {
    if (hasSavedExactCoords) {
      setCoords({ lat: Number(savedLat), lng: Number(savedLng) })
      return
    }

    const street = String(exactStreet || '').trim()
    const house = String(houseNumber || '').trim()
    if (street.length < 3) {
      setCoords({ lat: defaultCoords.lat, lng: defaultCoords.lng })
      return
    }

    const rawLoc = String(locationDisplay || areaId || 'Tbilisi').trim()
    const cityPart = rawLoc.includes(',')
      ? rawLoc.split(',').pop()!.trim()
      : rawLoc.split(/[-—]/)[0].trim()
    const distPart = rawLoc.includes(',') ? rawLoc.split(',')[0].trim() : ''

    let cancelled = false
    geocodeExactBuildingInGeorgia({
      street,
      houseNumber: house,
      district: distPart,
      city: cityPart || 'Tbilisi',
    })
      .then((res) => {
        if (
          !cancelled &&
          res &&
          Number.isFinite(res.lat) &&
          Number.isFinite(res.lng)
        ) {
          setCoords({ lat: res.lat, lng: res.lng })
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [
    hasSavedExactCoords,
    savedLat,
    savedLng,
    exactStreet,
    houseNumber,
    areaId,
    locationDisplay,
    defaultCoords.lat,
    defaultCoords.lng,
  ])

  useEffect(() => {
    let cancelled = false
    const rLat = coords.lat.toFixed(3)
    const rLng = coords.lng.toFixed(3)

    Promise.all([
      fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${rLat}&longitude=${rLng}&current_weather=true`
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${rLat}&longitude=${rLng}&current=european_aqi`
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([wData, aData]) => {
      if (cancelled) return
      const temp =
        wData?.current_weather?.temperature !== undefined
          ? Math.round(Number(wData.current_weather.temperature))
          : 18
      const aqi =
        aData?.current?.european_aqi !== undefined
          ? Math.round(Number(aData.current.european_aqi))
          : 22
      setWeatherInfo({ temp, aqi })
    })

    return () => {
      cancelled = true
    }
  }, [coords.lat, coords.lng])

  useEffect(() => {
    if (!isLocationSectionOpen) return
    let isMounted = true
    let map: any = null
    let marker: any = null

    const initialMode = mapStyleModeRef.current

    loadMapLibreFromCDN()
      .then((maplibregl) => {
        if (!isMounted || !mapContainerRef.current || !maplibregl) return

        map = new maplibregl.Map({
          container: mapContainerRef.current,
          style: getReliableGeorgiaMapStyle(initialMode),
          center: [coords.lng, coords.lat],
          zoom: 17.5,
          pitch: is3DRef.current ? 52 : 0,
          bearing: is3DRef.current ? -14 : 0,
          attributionControl: false,
          cooperativeGestures: true,
          locale: {
            'ScrollZoomBlocker.CtrlMessage': iT.windowsHelpText,
            'ScrollZoomBlocker.CmdMessage': iT.macHelpText,
            'TouchPanBlocker.Message': iT.mobileHelpText,
          },
        })

        mapInstanceRef.current = map

        const pinEl = createExactUnitPinElement()
        marker = new maplibregl.Marker({
          element: pinEl,
          anchor: 'bottom',
        })
          .setLngLat([coords.lng, coords.lat])
          .addTo(map)

        markerInstanceRef.current = marker

        map.on('load', () => {
          apply3DBuildingsToMap(
            map,
            activeLocale,
            mapStyleModeRef.current,
            is3DRef.current
          )
          hideMapHouseNumberLayers(map)
          highlight3DBuildingAtCoordinates(map, coords.lng, coords.lat)
          setTimeout(() => map?.resize(), 120)
        })

        map.on('idle', () => {
          highlight3DBuildingAtCoordinates(map, coords.lng, coords.lat)
        })
      })
      .catch(() => {})

    return () => {
      isMounted = false
      if (marker) {
        marker.remove()
        markerInstanceRef.current = null
      }
      if (map) {
        map.remove()
        mapInstanceRef.current = null
      }
    }
  }, [
    coords.lat,
    coords.lng,
    isLocationSectionOpen,
    activeLocale,
    iT.windowsHelpText,
    iT.macHelpText,
    iT.mobileHelpText,
  ])

  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map) return

    if (isFullscreenMap) {
      map.cooperativeGestures?.disable?.()
    } else {
      map.cooperativeGestures?.enable?.()
    }

    setTimeout(() => {
      map.resize()
      if (map.isStyleLoaded?.()) {
        apply3DBuildingsToMap(map, activeLocale, mapStyleMode, is3D)
        hideMapHouseNumberLayers(map)
        highlight3DBuildingAtCoordinates(map, coords.lng, coords.lat)
      }
    }, 120)
  }, [is3D, isFullscreenMap, activeLocale, mapStyleMode, coords.lng, coords.lat])

  const handleSelectMapStyle = (nextMode: GeorgiaMapThemeMode) => {
    const prevBase = getReliableGeorgiaMapStyle(mapStyleModeRef.current)
    const nextBase = getReliableGeorgiaMapStyle(nextMode)

    setMapStyleMode(nextMode)
    setStyleMenuOpen(false)
    const map = mapInstanceRef.current
    if (!map) return

    if (prevBase !== nextBase) {
      map.setStyle(nextBase)
      map.once('style.load', () => {
        apply3DBuildingsToMap(map, activeLocale, nextMode, is3DRef.current)
        hideMapHouseNumberLayers(map)
        highlight3DBuildingAtCoordinates(map, coords.lng, coords.lat)
      })
    } else if (map.isStyleLoaded?.()) {
      apply3DBuildingsToMap(map, activeLocale, nextMode, is3DRef.current)
      hideMapHouseNumberLayers(map)
      highlight3DBuildingAtCoordinates(map, coords.lng, coords.lat)
    }
  }

  const handleZoomAroundUnit = useCallback(
    (delta: number) => {
      const map = mapInstanceRef.current
      if (!map) return
      const nextZoom = Math.min(
        19.5,
        Math.max(9, (map.getZoom() || 17) + delta)
      )
      map.easeTo({
        center: [coords.lng, coords.lat],
        zoom: nextZoom,
        duration: 250,
      })
    },
    [coords.lat, coords.lng]
  )

  const toggle3DPitch = () => {
    const next3D = !is3D
    setIs3D(next3D)
    const map = mapInstanceRef.current
    if (!map) return
    map.easeTo({
      center: [coords.lng, coords.lat],
      pitch: next3D ? 52 : 0,
      bearing: next3D ? -14 : 0,
      duration: 420,
    })
    if (map.isStyleLoaded?.()) {
      apply3DBuildingsToMap(map, activeLocale, mapStyleModeRef.current, next3D)
      hideMapHouseNumberLayers(map)
    }
  }

  const visibleCategories =
    activeCategory === 'all'
      ? CATEGORY_ICONS.filter((c) => places.some((p) => p.category === c.key))
      : CATEGORY_ICONS.filter((c) => c.key === activeCategory)

  const fullAddressLabel = exactStreet
    ? `${localizedArea} · ${exactStreet}${houseNumber ? ' ' + houseNumber : ''}`
    : localizedArea

  return (
    <>
      <section className="mt-4 rounded-[20px] border border-gray-200/85 bg-white p-5 text-start shadow-2xs sm:p-6">
        <h3 className="text-sm font-black text-[#0a1122] sm:text-base">
          {iT.neighborhoodTitle}
        </h3>
        <p className="mt-0.5 text-xs font-semibold text-gray-500">
          {iT.neighborhoodSubPrefix}
          {places.length} {iT.neighborhoodSubSuffix}
        </p>

        <div className="mt-4 space-y-4 text-xs">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-bold text-gray-700">
                <Footprints className="size-3.5 text-[#2563eb]" />
                <span>{iT.walkScoreLabel}</span>
              </span>
              <strong className="font-black text-[#0a1122]">
                {mobilityBreakdown.walkScore}
              </strong>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
              <div
                className="h-full rounded-full bg-[#2563eb] transition-all duration-500"
                style={{ width: `${mobilityBreakdown.walkScore}%` }}
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-bold text-gray-700">
                <TrainFront className="size-3.5 text-[#2563eb]" />
                <span>{iT.mobilityScoreLabel}</span>
              </span>
              <strong className="font-black text-[#0a1122]">
                {mobilityBreakdown.mobilityScore}
              </strong>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
              <div
                className="h-full rounded-full bg-[#2563eb] transition-all duration-500"
                style={{ width: `${mobilityBreakdown.mobilityScore}%` }}
              />
            </div>
          </div>

          <div className="mt-4 space-y-3 border-t border-gray-100 pt-3.5 text-[11.5px]">
            {mobilityBreakdown.metro.hasMetro && (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-[#0a1122]">
                    {iT.metroRowLabel}{' '}
                    <span className="font-medium text-gray-500">
                      — {mobilityBreakdown.metro.name} ·{' '}
                      <span dir="ltr">{mobilityBreakdown.metro.distStr}</span>
                    </span>
                  </span>
                  <span
                    dir="ltr"
                    className="font-mono text-[11px] font-bold text-gray-500"
                  >
                    {mobilityBreakdown.metro.points}/30
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500">
                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 font-bold text-[#2563eb]">
                    🚗 ~{mobilityBreakdown.metro.driveMin} {iT.minWord} ·{' '}
                    {iT.bestBadge}
                  </span>
                  <span>
                    🚌 ~{mobilityBreakdown.metro.transitMin} {iT.minWord}
                  </span>
                  <span>
                    🚶 ~{mobilityBreakdown.metro.walkMin} {iT.minWord}
                  </span>
                </div>
              </div>
            )}

            <div
              className={`flex flex-col gap-1 ${
                mobilityBreakdown.metro.hasMetro
                  ? 'border-t border-gray-50 pt-2.5'
                  : ''
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-[#0a1122]">
                  {iT.busRowLabel}{' '}
                  <span className="font-medium text-gray-500">
                    — {iT.busLinesWithin500m}: {mobilityBreakdown.bus.linesCount}{' '}
                    · <span dir="ltr">{mobilityBreakdown.bus.distStr}</span>
                  </span>
                </span>
                <span
                  dir="ltr"
                  className="font-mono text-[11px] font-bold text-gray-500"
                >
                  {mobilityBreakdown.bus.points}/40
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-gray-500">
                <span>
                  🚶 ~{mobilityBreakdown.bus.walkMin} {iT.minWord}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1 border-t border-gray-50 pt-2.5">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-[#0a1122]">
                  {iT.railRowLabel}{' '}
                  <span className="font-medium text-gray-500">
                    — {mobilityBreakdown.rail.name} ·{' '}
                    <span dir="ltr">{mobilityBreakdown.rail.distStr}</span>
                  </span>
                </span>
                <span
                  dir="ltr"
                  className="font-mono text-[11px] font-bold text-gray-500"
                >
                  {mobilityBreakdown.rail.points}/15
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500">
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 font-bold text-[#2563eb]">
                  🚗 ~{mobilityBreakdown.rail.driveMin} {iT.minWord} ·{' '}
                  {iT.bestBadge}
                </span>
                <span>
                  🚌 ~{mobilityBreakdown.rail.transitMin} {iT.minWord}
                </span>
                <span>
                  🚶 ~{mobilityBreakdown.rail.walkMin} {iT.minWord}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1 border-t border-gray-50 pt-2.5">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-[#0a1122]">
                  {iT.airportRowLabel}{' '}
                  <span className="font-medium text-gray-500">
                    — {mobilityBreakdown.airport.code} ·{' '}
                    <span dir="ltr">{mobilityBreakdown.airport.distStr}</span>
                  </span>
                </span>
                <span
                  dir="ltr"
                  className="font-mono text-[11px] font-bold text-gray-500"
                >
                  {mobilityBreakdown.airport.points}/15
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500">
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 font-bold text-[#2563eb]">
                  <Plane className="size-3" /> ~
                  {mobilityBreakdown.airport.driveMin} {iT.minWord} ·{' '}
                  {iT.bestBadge}
                </span>
                <span>
                  🚌 ~{mobilityBreakdown.airport.transitMin} {iT.minWord}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mt-5 overflow-hidden rounded-[22px] border border-gray-200/85 bg-white p-4 shadow-2xs sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-[#0a1122] sm:text-lg">
              {iT.locationTitle}
            </h3>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-xs font-extrabold text-[#0a1122]">
                📍 {fullAddressLabel}
              </span>
              <span className="rounded-full border border-emerald-200 bg-[#eaf8f2] px-3 py-1 text-[11px] font-bold text-[#007a5a]">
                {hasSavedExactCoords || exactStreet
                  ? iT.exactBuildingBadge
                  : iT.approxCenterBadge}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden items-center gap-2 sm:flex">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-extrabold text-gray-700 shadow-2xs">
                <CloudSun className="size-3.5 text-sky-500" />
                <span dir="ltr">
                  {weatherInfo.temp}° {iT.cloudyWord}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/70 px-3 py-1 text-xs font-extrabold text-emerald-800">
                <span className="size-2 rounded-full bg-emerald-500" />
                <span dir="ltr">
                  AQI {weatherInfo.aqi} {iT.airQualityWord}
                </span>
              </span>
            </div>

            <div className="hidden h-5 w-[1px] bg-gray-200 sm:block" />

            <button
              type="button"
              onClick={() => setIsLocationSectionOpen((prev) => !prev)}
              title={
                isLocationSectionOpen
                  ? iT.collapseTooltip
                  : iT.expandTooltip
              }
              className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-gray-200/90 bg-gray-50/90 text-[#0a1122] shadow-2xs transition hover:border-[#2563eb] hover:bg-blue-50/50 hover:text-[#2563eb]"
            >
              {isLocationSectionOpen ? (
                <ChevronUp className="size-4 stroke-[2.4]" />
              ) : (
                <ChevronDown className="size-4 stroke-[2.4]" />
              )}
            </button>
          </div>
        </div>

        {isLocationSectionOpen && (
          <>
            <div
              dir="ltr"
              className={
                isFullscreenMap
                  ? 'fixed inset-0 z-[9999] h-[100dvh] w-screen bg-[#edeae4]'
                  : 'relative mt-4 h-[320px] w-full overflow-hidden rounded-[18px] border border-gray-200 bg-[#edeae4] sm:h-[440px]'
              }
            >
              <div
                ref={mapContainerRef}
                style={{ width: '100%', height: '100%' }}
                className="absolute inset-0"
              />

              <div className="absolute top-3 right-3 z-20 flex flex-col items-end gap-2">
                <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white/95 shadow-md backdrop-blur-md">
                  <button
                    type="button"
                    onClick={() => handleZoomAroundUnit(1)}
                    className="flex size-9 items-center justify-center border-b border-slate-100 text-slate-700 transition hover:bg-slate-100"
                    title={iT.zoomInTitle}
                  >
                    <Plus className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleZoomAroundUnit(-1)}
                    className="flex size-9 items-center justify-center border-b border-slate-100 text-slate-700 transition hover:bg-slate-100"
                    title={iT.zoomOutTitle}
                  >
                    <Minus className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      mapInstanceRef.current?.flyTo({
                        center: [coords.lng, coords.lat],
                        zoom: 17.5,
                        pitch: is3D ? 52 : 0,
                        bearing: is3D ? -14 : 0,
                        duration: 550,
                      })
                    }
                    className="flex size-9 items-center justify-center border-b border-slate-100 text-slate-700 transition hover:bg-slate-100"
                    title={iT.centerBuildingTitle}
                  >
                    <Compass className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsFullscreenMap((p) => !p)}
                    className="flex size-9 items-center justify-center text-slate-700 transition hover:bg-slate-100"
                    title={iT.fullscreenTitle}
                  >
                    {isFullscreenMap ? (
                      <Minimize2 className="size-4" />
                    ) : (
                      <Maximize2 className="size-4" />
                    )}
                  </button>
                </div>

                <div ref={styleMenuRef} className="relative flex items-center">
                  {styleMenuOpen && (
                    <div className="absolute top-0 right-22 z-30 grid w-[240px] grid-cols-2 gap-1.5 rounded-2xl border border-slate-200/90 bg-white/95 p-2 shadow-xl backdrop-blur-md">
                      {MAP_STYLE_OPTIONS.map((opt) => {
                        const active = mapStyleMode === opt.id
                        const IconComp = opt.icon
                        const styleLabel =
                          iT.styles?.[opt.id as keyof typeof iT.styles] ||
                          opt.id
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
                            <span className="truncate">{styleLabel}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}

                  <div className="flex items-center overflow-hidden rounded-xl border border-slate-200/90 bg-white/95 shadow-md backdrop-blur-md">
                    <button
                      type="button"
                      onClick={toggle3DPitch}
                      className={`flex h-9 min-w-[40px] items-center justify-center px-2.5 text-xs font-black transition ${
                        is3D
                          ? 'bg-[#2563eb] text-white'
                          : 'bg-transparent text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      3D
                    </button>
                    <button
                      type="button"
                      onClick={() => setStyleMenuOpen((p) => !p)}
                      title={iT.mapStylesTitle}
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

              {isFullscreenMap && (
                <div className="absolute bottom-5 inset-x-4 z-20 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setIsFullscreenMap(false)}
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0a1122] px-6 text-xs font-extrabold text-white shadow-xl"
                  >
                    <Minimize2 className="size-4" />
                    <span>{iT.closeFullscreenBtn}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lng}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-extrabold whitespace-nowrap text-[#0a1122] transition hover:bg-slate-100"
              >
                <Navigation className="size-3.5 shrink-0 text-[#2563eb]" />
                <span className="truncate">{iT.directionsBtn}</span>
              </a>

              <button
                type="button"
                onClick={() => setIsFullscreenMap(true)}
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#ea580c] px-3 text-xs font-extrabold whitespace-nowrap text-white shadow-xs transition hover:bg-[#c2410c]"
              >
                <Maximize2 className="size-3.5 shrink-0" />
                <span className="truncate">{iT.open3dMapBtn}</span>
              </button>
            </div>

            <div className="mt-6">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-black text-[#0a1122] sm:text-base">
                    {iT.whatsNearbyTitle}
                  </h4>
                  <p className="mt-0.5 text-[11px] text-gray-400">
                    {iT.whatsNearbySub}
                  </p>
                </div>
              </div>

              <div className="mt-3.5 flex flex-nowrap gap-1.5 overflow-x-auto pb-1 no-scrollbar sm:flex-wrap sm:overflow-visible sm:pb-0">
                <button
                  type="button"
                  onClick={() => setActiveCategory('all')}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-extrabold transition ${
                    activeCategory === 'all'
                      ? 'border-[#0a1122] bg-[#0a1122] text-white'
                      : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <span>{iT.allCat}</span>
                  <span className="rounded-full bg-white/20 px-1.5 py-0.2 text-[10px]">
                    {places.length}
                  </span>
                </button>

                {CATEGORY_ICONS.map((cat) => {
                  const count = places.filter(
                    (p) => p.category === cat.key
                  ).length
                  if (count === 0) return null
                  const CatIcon = cat.icon
                  const active = activeCategory === cat.key
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setActiveCategory(cat.key)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-extrabold transition ${
                        active
                          ? 'border-[#0a1122] bg-[#0a1122] text-white'
                          : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      <CatIcon className="size-3.5 text-amber-600" />
                      <span>{iT.categories[cat.key]}</span>
                      <span className="text-[10px] text-gray-400">{count}</span>
                    </button>
                  )
                })}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {visibleCategories.map((cat) => {
                  const catPlaces = places
                    .filter((p) => p.category === cat.key)
                    .sort((a, b) => a.distanceMeters - b.distanceMeters)
                  const isExpanded = Boolean(expandedCards[cat.key])
                  const shownPlaces = isExpanded
                    ? catPlaces
                    : catPlaces.slice(0, 3)
                  const extraCount = Math.max(0, catPlaces.length - 3)
                  const CatIcon = cat.icon

                  return (
                    <div
                      key={cat.key}
                      className="flex flex-col justify-between rounded-2xl border border-gray-200/85 bg-white p-4 shadow-2xs"
                    >
                      <div>
                        <div className="flex items-center justify-between border-b border-gray-100 pb-2.5">
                          <div className="flex items-center gap-1.5 text-xs font-extrabold text-gray-600">
                            <CatIcon className="size-3.5 text-amber-600" />
                            <span>{iT.categories[cat.key]}</span>
                          </div>
                          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-black text-gray-600">
                            {catPlaces.length}
                          </span>
                        </div>

                        <div className="mt-3 space-y-3">
                          {shownPlaces.map((pl) => (
                            <div
                              key={pl.id}
                              onClick={() => {
                                if (pl.lat && pl.lng) {
                                  mapInstanceRef.current?.flyTo({
                                    center: [pl.lng, pl.lat],
                                    zoom: 17.5,
                                    duration: 600,
                                  })
                                }
                              }}
                              className="cursor-pointer rounded-lg p-1 text-xs transition hover:bg-slate-50"
                            >
                              <div className="flex items-baseline justify-between gap-2">
                                <strong className="truncate font-extrabold text-[#0a1122]">
                                  {getLocalizedPlaceName(pl, activeLocale)}
                                </strong>
                                <span
                                  dir="ltr"
                                  className="shrink-0 font-mono text-[11px] font-bold text-[#007a5a]"
                                >
                                  {pl.distanceMeters < 1000
                                    ? `${pl.distanceMeters} m`
                                    : `${(pl.distanceMeters / 1000).toFixed(1)} km`}
                                </span>
                              </div>
                              <p className="mt-0.5 text-start text-[10.5px] font-semibold text-gray-400">
                                {formatTravelEstimate(pl.distanceMeters, iT)}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>

                      {extraCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCards((prev) => ({
                              ...prev,
                              [cat.key]: !prev[cat.key],
                            }))
                          }
                          className="mt-3 flex min-h-8 w-full items-center justify-center gap-1 rounded-xl bg-gray-50 text-[11px] font-extrabold text-gray-600 transition hover:bg-gray-100 hover:text-[#0a1122]"
                        >
                          {isExpanded
                            ? iT.showLessBtn
                            : `+${extraCount} ${iT.showMoreSuffix}`}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </>
        )}
      </section>

      <SunAndDaylightInteractiveCard
        lat={coords.lat}
        lng={coords.lng}
        iT={iT}
      />
    </>
  )
}