'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { MapPin, Star } from 'lucide-react'
import { getPublicOpportunitiesListAction } from '@/actions/public-opportunities-actions'
import {
  getLocalizedUnitTypes,
  toEnglishDigits,
} from '@/components/features/seller/seller-shared'
import {
  mapDbRowToProperty,
  OpportunitiesBottomSections,
  OpportunityCard,
  type MappedProperty,
} from '@/components/features/opportunities/opportunities-shared'
import { type SearchFiltersState } from '@/components/features/opportunities/search-filter-popovers'
import { Search3DMapView } from '@/components/features/opportunities/search-3d-map-view'
import {
  getQuickCategoryChips,
  InlineAdSlotCard,
  localizePropertyTypeLabel,
  OpportunitiesFilterSection,
  OpportunitiesPagination,
} from '@/components/features/opportunities/opportunities-page-parts'
import { getLocalizedGeorgiaAreaName } from '@/components/shared/georgia-areas'
import { evaluateGeorgiaAreaProximity } from '@/lib/properties/matcher'
import { useTranslation, type LocaleCode } from '@/lib/i18n/provider'

// الصفحة الأولى 8 وحدات + كارت الإعلان = 9 كروت (3 صفوف متوازنة)، وباقي الصفحات 9 وحدات
const FIRST_PAGE_SIZE = 8
const PAGE_SIZE = 9
const FAVORITES_STORAGE_KEY = 'darak_favorites'
const SAVED_SEARCHES_KEY = 'dualdealz_saved_searches'

export default function OpportunitiesPage() {
  const { t: dict, locale, dir, siteSettings } = useTranslation()
  const activeLocale = (locale as LocaleCode) || 'ar'
  const isAr = activeLocale === 'ar'
  const t = dict.opportunitiesPage
  const uT = t.ui

  // نسبة العمولة الافتراضية موحّدة (3%) مع دعم القيمة 0% بشكل صحيح
  const rawCommVal = siteSettings?.buyerCommission
  const parsedCommPct = Number(rawCommVal)
  const commissionRate =
    rawCommVal !== undefined &&
    rawCommVal !== null &&
    String(rawCommVal).trim() !== '' &&
    Number.isFinite(parsedCommPct) &&
    parsedCommPct >= 0
      ? parsedCommPct / 100
      : 0.03

  const localizedTypes = useMemo(
    () => getLocalizedUnitTypes(dict, activeLocale),
    [dict, activeLocale]
  )

  const [rawDbRows, setRawDbRows] = useState<any[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [favoriteIds, setFavoriteIds] = useState<string[]>([])
  const [currentPage, setCurrentPage] = useState<number>(1)

  const [viewMode, setViewMode] = useState<'list' | 'map2d' | 'map3d'>('list')
  const [openPanel, setOpenPanel] = useState<
    null | 'type' | 'price' | 'rooms' | 'area' | 'more'
  >(null)
  const [savedSearchToast, setSavedSearchToast] = useState(false)

  const [negotiable, setNegotiable] = useState(false)
  const [sortIdx, setSortIdx] = useState<number>(1)
  const [strictDateSort, setStrictDateSort] = useState<boolean>(false)
  const [search, setSearch] = useState('')
  const [areaQuery, setAreaQuery] = useState('')
  const [maxCash, setMaxCash] = useState('')
  const [maxInstallment, setMaxInstallment] = useState('')
  const [maxContractPrice, setMaxContractPrice] = useState('')
  const [selectedTypes, setSelectedTypes] = useState<string[]>([])
  const [selectedFeature, setSelectedFeature] = useState<string>('')
  const [activeCategoryLabel, setActiveCategoryLabel] = useState<string>('')
  const [deliveryStatusIdx, setDeliveryStatusIdx] = useState<number>(0)
  const [deliveryYearIdx, setDeliveryYearIdx] = useState<number>(0)
  const [contractYearIdx, setContractYearIdx] = useState<number>(0)
  const [minRoomsIdx, setMinRoomsIdx] = useState<number>(0)

  const [sivrceFilters, setSivrceFilters] = useState<SearchFiltersState>({
    q: '',
    propertyType: '',
    location: '',
    locationDisplay: '',
    minPrice: '',
    maxPrice: '',
    rooms: '',
    minArea: '',
    maxArea: '',
    vipTier: '',
    bathrooms: '',
    minFloor: '',
    maxFloor: '',
    condition: '',
    buildingStatus: '',
    buildingSeries: '',
    floorType: '',
    heating: '',
    quickTag: '',
  })

  const gridTopRef = useRef<HTMLDivElement>(null)

  const updateSivrceFilter = <K extends keyof SearchFiltersState>(
    key: K,
    val: SearchFiltersState[K]
  ) => {
    setSivrceFilters((prev) => ({ ...prev, [key]: val }))
  }

  useEffect(() => {
    try {
      const stored = localStorage.getItem(FAVORITES_STORAGE_KEY)
      if (stored) {
        const parsed = JSON.parse(stored)
        if (Array.isArray(parsed)) setFavoriteIds(parsed.map(String))
      }
    } catch {}

    try {
      const urlParams = new URLSearchParams(window.location.search)
      const qParam = urlParams.get('q')
      const areaParam = urlParams.get('area')
      const typeParam = urlParams.get('type')
      const featureParam = urlParams.get('feature')
      const labelParam = urlParams.get('label')
      const roomsParam = urlParams.get('rooms')
      const minPriceParam = urlParams.get('minPrice')
      const maxPriceParam = urlParams.get('maxPrice')
      const maxContractParam = urlParams.get('maxContract')
      const minAreaParam = urlParams.get('minArea')
      const maxAreaParam = urlParams.get('maxArea')
      const viewParam = urlParams.get('view')
      const delivParam = urlParams.get('delivery')
      const tierParam = urlParams.get('tier')
      const sortParam = urlParams.get('sort')
      const pageParam = Number(urlParams.get('page'))

      if (pageParam && pageParam > 0) setCurrentPage(pageParam)
      if (labelParam) {
        const cleanLabel = labelParam
          .replace(/https?:\/\/\S+/gi, '')
          .replace(/[<>]/g, '')
          .trim()
          .slice(0, 50)
        if (cleanLabel) setActiveCategoryLabel(cleanLabel)
      }
      if (qParam) {
        const cleanQ = qParam.replace(/[<>]/g, '').trim().slice(0, 120)
        setSearch(cleanQ)
        updateSivrceFilter('q', cleanQ)
      }
      if (areaParam) {
        setAreaQuery(areaParam)
        updateSivrceFilter('location', areaParam)
        updateSivrceFilter(
          'locationDisplay',
          getLocalizedGeorgiaAreaName(areaParam, activeLocale)
        )
      }
      if (typeParam) {
        updateSivrceFilter('propertyType', typeParam)
        updateSivrceFilter('quickTag', typeParam)
      }
      if (tierParam) {
        const cleanTier = tierParam.trim().toLowerCase()
        if (
          cleanTier === 'super_vip' ||
          cleanTier === 'diamond' ||
          cleanTier === 'super'
        ) {
          updateSivrceFilter('vipTier', 'SUPER VIP')
        } else if (
          cleanTier === 'vip_plus' ||
          cleanTier === '+vip' ||
          cleanTier === 'vip'
        ) {
          updateSivrceFilter('vipTier', '+VIP')
        }
      }
      if (
        sortParam === 'newest' ||
        sortParam === 'recent' ||
        sortParam === 'date'
      ) {
        setSortIdx(1)
        setStrictDateSort(true)
        if (!labelParam) setActiveCategoryLabel(uT.newlyAddedHeading)
      }
      if (featureParam) {
        setSelectedFeature(featureParam)
        const fLower = featureParam.toLowerCase()
        if (fLower.includes('sea')) updateSivrceFilter('quickTag', 'sea')
        else if (fLower.includes('pool')) updateSivrceFilter('quickTag', 'pool')
        else if (fLower.includes('jacuzzi'))
          updateSivrceFilter('quickTag', 'jacuzzi')
        else if (fLower.includes('ski')) updateSivrceFilter('quickTag', 'ski')
        else if (fLower.includes('panoramic'))
          updateSivrceFilter('quickTag', 'luxury')
      }
      if (roomsParam) {
        const cleanRooms = toEnglishDigits(roomsParam).replace(/[^0-9]/g, '')
        if (cleanRooms) updateSivrceFilter('rooms', cleanRooms)
      }
      if (minPriceParam) {
        const cleanMin = toEnglishDigits(minPriceParam).replace(/[^0-9]/g, '')
        if (cleanMin) updateSivrceFilter('minPrice', cleanMin)
      }
      if (maxPriceParam) {
        const cleanMax = toEnglishDigits(maxPriceParam).replace(/[^0-9]/g, '')
        if (cleanMax) {
          updateSivrceFilter('maxPrice', cleanMax)
          setMaxCash(cleanMax)
        }
      }
      if (maxContractParam) {
        const cleanMaxContract = toEnglishDigits(maxContractParam).replace(
          /\D/g,
          ''
        )
        if (cleanMaxContract) setMaxContractPrice(cleanMaxContract)
      }
      if (minAreaParam) {
        const cleanMinArea = toEnglishDigits(minAreaParam).replace(
          /[^0-9]/g,
          ''
        )
        if (cleanMinArea) updateSivrceFilter('minArea', cleanMinArea)
      }
      if (maxAreaParam) {
        const cleanMaxArea = toEnglishDigits(maxAreaParam).replace(
          /[^0-9]/g,
          ''
        )
        if (cleanMaxArea) updateSivrceFilter('maxArea', cleanMaxArea)
      }
      if (delivParam === 'Under Construction') {
        setDeliveryStatusIdx(2)
        updateSivrceFilter('quickTag', 'under_const')
      } else if (delivParam === 'Ready to Move') {
        setDeliveryStatusIdx(1)
        updateSivrceFilter('quickTag', 'ready')
      }
      if (viewParam === 'map3d') setViewMode('map3d')
      else if (viewParam === 'map2d') setViewMode('map2d')
    } catch {}
  }, [activeLocale, uT.newlyAddedHeading])

  const handleToggleFavorite = (unitId: string) => {
    setFavoriteIds((prev) => {
      const idStr = String(unitId)
      const next = prev.includes(idStr)
        ? prev.filter((x) => x !== idStr)
        : [...prev, idStr]
      try {
        localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next))
        window.dispatchEvent(new Event('favorites-updated'))
      } catch {}
      return next
    })
  }

  const handleSaveSearch = () => {
    try {
      const params = new URLSearchParams()
      if (search.trim()) params.set('q', search.trim())
      if (areaQuery.trim()) params.set('area', areaQuery.trim())
      if (sivrceFilters.propertyType)
        params.set('type', sivrceFilters.propertyType)
      if (sivrceFilters.vipTier === 'SUPER VIP') params.set('tier', 'super_vip')
      else if (sivrceFilters.vipTier === '+VIP') params.set('tier', 'vip_plus')
      if (selectedFeature) params.set('feature', selectedFeature)
      if (sivrceFilters.rooms) params.set('rooms', sivrceFilters.rooms)
      if (sivrceFilters.minPrice) params.set('minPrice', sivrceFilters.minPrice)
      if (maxCash || sivrceFilters.maxPrice)
        params.set('maxPrice', maxCash || sivrceFilters.maxPrice)
      if (maxContractPrice) params.set('maxContract', maxContractPrice)
      if (sivrceFilters.minArea) params.set('minArea', sivrceFilters.minArea)
      if (sivrceFilters.maxArea) params.set('maxArea', sivrceFilters.maxArea)
      if (deliveryStatusIdx === 1) params.set('delivery', 'Ready to Move')
      else if (deliveryStatusIdx === 2)
        params.set('delivery', 'Under Construction')
      if (strictDateSort) params.set('sort', 'newest')

      const qs = params.toString()
      const relativeUrl = qs ? `/opportunities?${qs}` : '/opportunities'
      const fullUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}${relativeUrl}`
          : relativeUrl

      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', relativeUrl)
        const existingRaw = localStorage.getItem(SAVED_SEARCHES_KEY)
        const existing = existingRaw ? JSON.parse(existingRaw) : []
        const list = Array.isArray(existing) ? existing : []
        const updated = [
          {
            url: relativeUrl,
            savedAt: new Date().toISOString(),
          },
          ...list.filter((item: any) => item?.url !== relativeUrl),
        ].slice(0, 10)
        localStorage.setItem(SAVED_SEARCHES_KEY, JSON.stringify(updated))
        navigator.clipboard?.writeText(fullUrl).catch(() => {})
      }
    } catch {}

    setSavedSearchToast(true)
    setTimeout(() => setSavedSearchToast(false), 2500)
  }

  useEffect(() => {
    async function loadApprovedProperties() {
      setLoading(true)
      try {
        const res = await getPublicOpportunitiesListAction()
        setRawDbRows(res.rows || [])
      } catch (err) {
        console.error('Failed to load approved properties:', err)
      } finally {
        setLoading(false)
      }
    }

    loadApprovedProperties()
  }, [])

  const dbProperties: Array<
    MappedProperty & { rawFeatures: string[]; rawFinishing: string }
  > = useMemo(() => {
    return rawDbRows.map((row) => {
      const mapped = mapDbRowToProperty(
        row,
        activeLocale,
        dict.opportunitiesPage,
        commissionRate
      )
      const meta =
        row?.unit_meta && typeof row.unit_meta === 'object'
          ? row.unit_meta
          : row?.documents?.__unit_meta || {}
      const metaFeatures = meta?.features
      const rowFeatures = Array.isArray(row?.features)
        ? row.features
        : Array.isArray(metaFeatures)
          ? metaFeatures
          : []
      const rawFinishing = String(row?.finishing || meta?.finishing || '')
      const rawUnitType = String(
        row?.unit_type || meta?.unit_type || mapped.type
      )

      return {
        ...mapped,
        type: localizePropertyTypeLabel(rawUnitType, activeLocale),
        area: getLocalizedGeorgiaAreaName(
          row?.area || mapped.rawArea,
          activeLocale
        ),
        rawFeatures: rowFeatures.map((f: any) => String(f || '')),
        rawFinishing,
      }
    })
  }, [rawDbRows, activeLocale, dict.opportunitiesPage, commissionRate])

  useEffect(() => {
    setCurrentPage(1)
  }, [
    search,
    areaQuery,
    negotiable,
    selectedTypes,
    selectedFeature,
    deliveryStatusIdx,
    deliveryYearIdx,
    contractYearIdx,
    minRoomsIdx,
    maxCash,
    maxInstallment,
    maxContractPrice,
    sortIdx,
    sivrceFilters,
  ])

  const toggleType = (type: string) => {
    setSelectedTypes((prev) =>
      prev.includes(type)
        ? prev.filter((item) => item !== type)
        : [...prev, type]
    )
  }

  const clearAll = () => {
    setSearch('')
    setAreaQuery('')
    setMaxCash('')
    setMaxInstallment('')
    setMaxContractPrice('')
    setSelectedTypes([])
    setSelectedFeature('')
    setActiveCategoryLabel('')
    setDeliveryStatusIdx(0)
    setDeliveryYearIdx(0)
    setContractYearIdx(0)
    setMinRoomsIdx(0)
    setNegotiable(false)
    setStrictDateSort(false)
    setSivrceFilters({
      q: '',
      propertyType: '',
      location: '',
      locationDisplay: '',
      minPrice: '',
      maxPrice: '',
      rooms: '',
      minArea: '',
      maxArea: '',
      vipTier: '',
      bathrooms: '',
      minFloor: '',
      maxFloor: '',
      condition: '',
      buildingStatus: '',
      buildingSeries: '',
      floorType: '',
      heating: '',
      quickTag: '',
    })
    setOpenPanel(null)
    setCurrentPage(1)
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/opportunities')
    }
  }

  const activeFilterCount = useMemo(() => {
    let count = 0
    if (negotiable) count++
    if (areaQuery.trim()) count++
    if (selectedFeature.trim()) count++
    if (maxCash.trim() || sivrceFilters.maxPrice.trim()) count++
    if (sivrceFilters.minPrice.trim()) count++
    if (maxInstallment.trim()) count++
    if (maxContractPrice.trim()) count++
    if (selectedTypes.length > 0) count += selectedTypes.length
    else if (sivrceFilters.propertyType) count++
    if (deliveryStatusIdx !== 0) count++
    if (deliveryYearIdx !== 0) count++
    if (contractYearIdx !== 0) count++
    if (sivrceFilters.rooms || minRoomsIdx !== 0) count++
    if (sivrceFilters.minArea.trim()) count++
    if (sivrceFilters.maxArea.trim()) count++
    if (sivrceFilters.vipTier) count++
    if (sivrceFilters.condition) count++
    if (sivrceFilters.bathrooms) count++
    if (sivrceFilters.minFloor.trim()) count++
    if (sivrceFilters.maxFloor.trim()) count++
    return count
  }, [
    negotiable,
    areaQuery,
    selectedFeature,
    maxCash,
    maxInstallment,
    maxContractPrice,
    selectedTypes,
    deliveryStatusIdx,
    deliveryYearIdx,
    contractYearIdx,
    minRoomsIdx,
    sivrceFilters,
  ])

  const visibleProperties = useMemo(() => {
    const cleanMaxCash = Number(
      toEnglishDigits(maxCash || sivrceFilters.maxPrice).replace(/,/g, '')
    )
    const cleanMinCash = Number(
      toEnglishDigits(sivrceFilters.minPrice).replace(/,/g, '')
    )
    const cleanMaxInst = Number(
      toEnglishDigits(maxInstallment).replace(/,/g, '')
    )
    const cleanMaxContract = Number(
      toEnglishDigits(maxContractPrice).replace(/,/g, '')
    )
    const cleanMinArea = Number(toEnglishDigits(sivrceFilters.minArea))
    const cleanMaxArea = Number(toEnglishDigits(sivrceFilters.maxArea))
    const cleanMinFloor = Number(toEnglishDigits(sivrceFilters.minFloor))
    const cleanMaxFloor = Number(toEnglishDigits(sivrceFilters.maxFloor))

    const filtered = dbProperties.filter((item) => {
      const featuresJoined = (item.rawFeatures || []).join(' ').toLowerCase()
      const haystack =
        `${item.project} ${item.developer} ${item.area} ${item.rawArea} ${item.exactStreet || ''} ${item.code} ${item.type} ${featuresJoined}`.toLowerCase()

      if (search.trim() && !haystack.includes(search.trim().toLowerCase())) {
        return false
      }
      if (areaQuery.trim()) {
        const cleanAreaQ = areaQuery.trim()
        const textMatched =
          `${item.area} ${item.rawArea} ${item.developer} ${item.project}`
            .toLowerCase()
            .includes(cleanAreaQ.toLowerCase())
        const geoMatched =
          evaluateGeorgiaAreaProximity(item.rawArea, [cleanAreaQ]).relation ===
          'exact'
        if (!textMatched && !geoMatched) {
          return false
        }
      }
      if (negotiable && !item.negotiable) return false

      if (sivrceFilters.vipTier === 'SUPER VIP') {
        const itemTier =
          item.boostTier || (item.featured ? 'super_vip' : null)
        if (!item.featured || itemTier !== 'super_vip') return false
      } else if (sivrceFilters.vipTier === '+VIP') {
        const itemTier =
          item.boostTier || (item.featured ? 'super_vip' : null)
        if (!item.featured || itemTier !== 'vip_plus') return false
      }

      if (selectedFeature.trim()) {
        const targetFeat = selectedFeature.trim().toLowerCase()
        const hasFeatureMatch =
          featuresJoined.includes(targetFeat) ||
          haystack.includes(targetFeat) ||
          (targetFeat === 'sea view' &&
            (featuresJoined.includes('بحر') ||
              featuresJoined.includes('sea') ||
              item.rawArea.toLowerCase().includes('batumi'))) ||
          (targetFeat === 'pool' &&
            (featuresJoined.includes('سباحة') ||
              featuresJoined.includes('مسبح') ||
              featuresJoined.includes('pool'))) ||
          (targetFeat === 'jacuzzi' &&
            (featuresJoined.includes('جاكوزي') ||
              featuresJoined.includes('jacuzzi'))) ||
          (targetFeat === 'ski access' &&
            (featuresJoined.includes('تزلج') ||
              featuresJoined.includes('ski') ||
              item.rawArea.toLowerCase().includes('gudauri') ||
              item.rawArea.toLowerCase().includes('bakuriani')))

        if (!hasFeatureMatch) return false
      }

      if (
        selectedTypes.length > 0 &&
        !selectedTypes.some(
          (st) =>
            item.type.toLowerCase().includes(st.toLowerCase()) ||
            st.toLowerCase().includes(item.type.toLowerCase())
        )
      ) {
        return false
      }

      if (sivrceFilters.propertyType) {
        const pt = sivrceFilters.propertyType.toLowerCase()
        const itemTp = item.type.toLowerCase()
        if (
          pt === 'apartment' &&
          !itemTp.includes('apart') &&
          !item.type.includes('شقة') &&
          !item.type.includes('استوديو') &&
          !item.type.includes('ბინა') &&
          !item.type.includes('квартир') &&
          !item.type.includes('студия')
        ) {
          return false
        } else if (pt === 'private house') {
          if (
            !itemTp.includes('house') &&
            !itemTp.includes('villa') &&
            !item.type.includes('منزل') &&
            !item.type.includes('فيلا') &&
            !item.type.includes('تاون') &&
            !itemTp.includes('дом') &&
            !itemTp.includes('вилл') &&
            !item.type.includes('სახლი') &&
            !item.type.includes('ვილა')
          ) {
            return false
          }
        } else if (pt === 'cottage') {
          if (
            !itemTp.includes('cottage') &&
            !itemTp.includes('chalet') &&
            !item.type.includes('شاليه') &&
            !item.type.includes('كوخ') &&
            !itemTp.includes('коттедж') &&
            !item.type.includes('კოტეჯი')
          ) {
            return false
          }
        } else if (pt === 'hotel') {
          if (
            !itemTp.includes('hotel') &&
            !item.type.includes('فندق') &&
            !itemTp.includes('апарт') &&
            !item.type.includes('აპარტ')
          ) {
            return false
          }
        } else if (pt === 'commercial') {
          if (
            !itemTp.includes('commercial') &&
            !itemTp.includes('office') &&
            !itemTp.includes('shop') &&
            !item.type.includes('تجاري') &&
            !item.type.includes('مكتب') &&
            !item.type.includes('محل') &&
            !itemTp.includes('коммерч') &&
            !item.type.includes('კომერციული')
          ) {
            return false
          }
        } else if (pt === 'land') {
          if (
            !itemTp.includes('land') &&
            !item.type.includes('أرض') &&
            !itemTp.includes('участок') &&
            !item.type.includes('მიწა')
          ) {
            return false
          }
        }
      }

      if (deliveryStatusIdx === 1 && !item.isReady) return false
      if (deliveryStatusIdx === 2 && item.isReady) return false

      if (deliveryYearIdx > 0) {
        const yrStr = t.filters.deliveryYears[deliveryYearIdx] || ''
        const targetYear = Number(yrStr.replace(/[^0-9]/g, ''))
        const itemYr = Number(String(item.delivery).replace(/[^0-9]/g, ''))
        if (targetYear && itemYr > 2000 && itemYr > targetYear) return false
      }

      if (contractYearIdx > 0) {
        const yrStr = t.filters.contractYears[contractYearIdx] || ''
        const targetConYear = Number(yrStr.replace(/[^0-9]/g, ''))
        if (targetConYear && item.contractYear > targetConYear) return false
      }

      if (sivrceFilters.rooms) {
        const targetRm = Number(sivrceFilters.rooms)
        if (targetRm === 5 ? item.rooms < 5 : item.rooms !== targetRm) {
          return false
        }
      } else if (minRoomsIdx > 0) {
        const rmStr = t.filters.roomOptions[minRoomsIdx] || ''
        const targetRooms = Number(rmStr.replace('+', ''))
        if (item.rooms < targetRooms) return false
      }

      if (sivrceFilters.bathrooms) {
        const minBaths = Number(sivrceFilters.bathrooms) || 0
        if (minBaths > 0 && item.baths < minBaths) return false
      }

      if (cleanMinFloor > 0 && (item.floor ?? 0) < cleanMinFloor) return false
      if (cleanMaxFloor > 0 && (item.floor ?? 0) > cleanMaxFloor) return false

      if (sivrceFilters.condition) {
        const condLower = sivrceFilters.condition.toLowerCase()
        const unitCondLower = String(item.rawFinishing || '').toLowerCase()
        if (
          !unitCondLower.includes(condLower) &&
          !condLower.includes(unitCondLower)
        ) {
          return false
        }
      }

      const itemSizeNum = Number(String(item.size).replace(/[^0-9.]/g, '')) || 0
      if (cleanMinArea > 0 && itemSizeNum < cleanMinArea) return false
      if (cleanMaxArea > 0 && itemSizeNum > cleanMaxArea) return false

      if (cleanMinCash > 0 && item.cashNum < cleanMinCash) return false
      if (cleanMaxCash > 0 && item.cashNum > cleanMaxCash) return false
      if (
        cleanMaxInst > 0 &&
        item.monthlyInstallmentNum > cleanMaxInst &&
        item.installmentNum > cleanMaxInst
      ) {
        return false
      }
      if (cleanMaxContract > 0 && item.contractPriceNum > cleanMaxContract) {
        return false
      }

      return true
    })

    // SUPER VIP = 2, +VIP = 1, عادي = 0
    const getBoostRank = (item: MappedProperty) => {
      if (item.isUnderContract || !item.featured) return 0
      return item.boostTier === 'vip_plus' ? 1 : 2
    }

    return [...filtered].sort((a, b) => {
      // 1. الوحدات المتاحة فوراً تأتي دائماً أولاً، والوحدات قيد التعاقد في نهاية القائمة
      if (Boolean(a.isUnderContract) !== Boolean(b.isUnderContract)) {
        return a.isUnderContract ? 1 : -1
      }

      const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0
      const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0
      const boostDiff = getBoostRank(b) - getBoostRank(a)

      if (strictDateSort || sortIdx === 1) {
        if (!strictDateSort && boostDiff !== 0) return boostDiff
        return dateB - dateA
      }
      if (sortIdx === 3) return a.cashNum - b.cashNum
      if (sortIdx === 4)
        return a.monthlyInstallmentNum - b.monthlyInstallmentNum
      if (sortIdx === 5) return b.gainNum - a.gainNum
      if (sortIdx === 6) return a.isReady === b.isReady ? 0 : a.isReady ? -1 : 1
      if (sortIdx === 7) {
        if (a.isReady === b.isReady) return a.cashNum - b.cashNum
        return a.isReady ? -1 : 1
      }
      if (boostDiff !== 0) return boostDiff
      if (sortIdx === 2 || sortIdx === 0) {
        return b.gainNum - a.gainNum
      }
      return dateB - dateA
    })
  }, [
    dbProperties,
    search,
    areaQuery,
    negotiable,
    selectedTypes,
    selectedFeature,
    deliveryStatusIdx,
    deliveryYearIdx,
    contractYearIdx,
    minRoomsIdx,
    maxCash,
    maxInstallment,
    maxContractPrice,
    sortIdx,
    strictDateSort,
    sivrceFilters,
    t,
  ])

  const availableUnitsCount = visibleProperties.length
  const totalPages =
    availableUnitsCount <= FIRST_PAGE_SIZE
      ? 1
      : 1 + Math.ceil((availableUnitsCount - FIRST_PAGE_SIZE) / PAGE_SIZE)
  const safeCurrentPage = Math.min(currentPage, totalPages)
  const startIndex =
    safeCurrentPage === 1
      ? 0
      : FIRST_PAGE_SIZE + (safeCurrentPage - 2) * PAGE_SIZE
  const currentLimit = safeCurrentPage === 1 ? FIRST_PAGE_SIZE : PAGE_SIZE
  const endIndex = Math.min(startIndex + currentLimit, availableUnitsCount)

  const displayedProperties = useMemo(() => {
    return visibleProperties.slice(startIndex, endIndex)
  }, [visibleProperties, startIndex, endIndex])

  const handleGoToPage = (pageNumber: number) => {
    const next = Math.max(1, Math.min(totalPages, pageNumber))
    setCurrentPage(next)
    gridTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const pageNumbers = useMemo(() => {
    const pages: number[] = []
    const maxButtons = 5
    let start = Math.max(1, safeCurrentPage - 2)
    let end = Math.min(totalPages, start + maxButtons - 1)
    if (end - start + 1 < maxButtons) {
      start = Math.max(1, end - maxButtons + 1)
    }
    for (let i = start; i <= end; i++) {
      pages.push(i)
    }
    return pages
  }, [safeCurrentPage, totalPages])

  const quickCategoryChips = useMemo(() => getQuickCategoryChips(uT), [uT])

  const resolvedSearchHeading =
    activeCategoryLabel ||
    sivrceFilters.vipTier ||
    search.trim() ||
    selectedFeature ||
    (sivrceFilters.propertyType
      ? quickCategoryChips.find((c) => c.id === sivrceFilters.propertyType)
          ?.label || sivrceFilters.propertyType
      : '') ||
    (areaQuery ? getLocalizedGeorgiaAreaName(areaQuery, activeLocale) : '')

  if (viewMode === 'map2d' || viewMode === 'map3d') {
    return (
      <Search3DMapView
        properties={visibleProperties}
        is3DMode={viewMode === 'map3d'}
        setIs3DMode={(v) => setViewMode(v ? 'map3d' : 'map2d')}
        onBackToList={() => setViewMode('list')}
        searchQuery={search}
        setSearchQuery={setSearch}
        typeFilter={sivrceFilters.propertyType}
        setTypeFilter={(tp) => updateSivrceFilter('propertyType', tp)}
        onResetFilters={clearAll}
      />
    )
  }

  return (
    <main
      dir={dir}
      className="min-h-screen bg-[#f6f8fc] py-6 text-[#0f1d40] sm:py-12"
    >
      <div className="layout-container">
        <div className="text-start">
          <h1 className="text-xl font-extrabold tracking-tight text-[#0f1d40] sm:text-3xl md:text-[34px]">
            {resolvedSearchHeading
              ? `${uT.searchResultsPrefix} ${resolvedSearchHeading} (${availableUnitsCount})`
              : t.header.title}
          </h1>
          <p className="mt-1.5 flex items-center gap-1.5 text-xs leading-relaxed text-slate-500 sm:mt-2 sm:text-sm">
            <MapPin className="size-3.5 text-[#e06d10]" />
            <span>
              {areaQuery
                ? getLocalizedGeorgiaAreaName(areaQuery, activeLocale)
                : t.header.subtitle}
            </span>
          </p>
        </div>

        <OpportunitiesFilterSection
          t={t}
          uT={uT}
          activeLocale={activeLocale}
          dir={dir}
          isAr={isAr}
          search={search}
          setSearch={setSearch}
          areaQuery={areaQuery}
          setAreaQuery={setAreaQuery}
          negotiable={negotiable}
          setNegotiable={setNegotiable}
          sortIdx={sortIdx}
          setSortIdx={setSortIdx}
          strictDateSort={strictDateSort}
          setStrictDateSort={setStrictDateSort}
          maxCash={maxCash}
          setMaxCash={setMaxCash}
          maxInstallment={maxInstallment}
          setMaxInstallment={setMaxInstallment}
          maxContractPrice={maxContractPrice}
          setMaxContractPrice={setMaxContractPrice}
          selectedTypes={selectedTypes}
          toggleType={toggleType}
          localizedTypes={localizedTypes}
          selectedFeature={selectedFeature}
          setSelectedFeature={setSelectedFeature}
          activeCategoryLabel={activeCategoryLabel}
          setActiveCategoryLabel={setActiveCategoryLabel}
          deliveryStatusIdx={deliveryStatusIdx}
          setDeliveryStatusIdx={setDeliveryStatusIdx}
          deliveryYearIdx={deliveryYearIdx}
          setDeliveryYearIdx={setDeliveryYearIdx}
          contractYearIdx={contractYearIdx}
          setContractYearIdx={setContractYearIdx}
          minRoomsIdx={minRoomsIdx}
          setMinRoomsIdx={setMinRoomsIdx}
          sivrceFilters={sivrceFilters}
          updateSivrceFilter={updateSivrceFilter}
          openPanel={openPanel}
          setOpenPanel={setOpenPanel}
          activeFilterCount={activeFilterCount}
          availableUnitsCount={availableUnitsCount}
          savedSearchToast={savedSearchToast}
          onSaveSearch={handleSaveSearch}
          setViewMode={setViewMode}
          clearAll={clearAll}
        />

        <section ref={gridTopRef} className="mt-6 scroll-mt-24 sm:mt-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-start sm:mb-5">
            <div className="flex items-center gap-1.5">
              <Star className="size-4 fill-[#f2a516] text-[#f2a516]" />
              <h2 className="text-base font-extrabold text-[#0f1d40] sm:text-lg">
                {resolvedSearchHeading
                  ? `${resolvedSearchHeading} (${visibleProperties.length})`
                  : `${t.header.title} (${visibleProperties.length})`}
              </h2>
            </div>

            {visibleProperties.length > 0 && (
              <span className="text-xs font-semibold text-slate-500">
                {uT.showingRangePrefix} {startIndex + 1}–{endIndex}{' '}
                {uT.showingRangeOf} {visibleProperties.length}{' '}
                {t.stats.unitWord}
              </span>
            )}
          </div>

          {loading ? (
            <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="h-[340px] animate-pulse rounded-[16px] border border-slate-200 bg-white p-4 sm:h-[400px] sm:rounded-[22px]"
                >
                  <div className="h-[180px] w-full rounded-xl bg-slate-200" />
                  <div className="mt-4 h-4 w-2/3 rounded bg-slate-200" />
                  <div className="mt-2 h-3 w-1/2 rounded bg-slate-100" />
                  <div className="mt-6 h-6 w-1/3 rounded bg-slate-200" />
                </div>
              ))}
            </div>
          ) : displayedProperties.length > 0 ? (
            <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 lg:gap-6">
              {displayedProperties.map((property, idx) => (
                <React.Fragment key={property.id}>
                  <OpportunityCard
                    property={property}
                    liked={favoriteIds.includes(String(property.id))}
                    onToggleLike={handleToggleFavorite}
                  />
                  {idx === 0 && safeCurrentPage === 1 && (
                    <InlineAdSlotCard
                      uT={uT}
                      tierLabel={sivrceFilters.vipTier || undefined}
                    />
                  )}
                </React.Fragment>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              <InlineAdSlotCard
                uT={uT}
                tierLabel={sivrceFilters.vipTier || 'SUPER VIP'}
              />
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center sm:col-span-1 lg:col-span-2">
                <p className="text-sm font-bold text-slate-600">
                  {t.grid.emptyInCountryPrefix} {t.countries.GE}.
                </p>
                {(activeFilterCount > 0 || search) && (
                  <div className="mt-4 flex justify-center">
                    <button
                      type="button"
                      onClick={clearAll}
                      className="rounded-full border border-slate-200 bg-white px-5 py-2 text-xs font-extrabold text-[#0f1d40] transition hover:border-[#f2a516] hover:bg-amber-50/40"
                    >
                      {t.grid.resetFiltersBtn}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          <OpportunitiesPagination
            totalPages={totalPages}
            safeCurrentPage={safeCurrentPage}
            pageNumbers={pageNumbers}
            handleGoToPage={handleGoToPage}
            dir={dir}
            uT={uT}
          />
        </section>

        <OpportunitiesBottomSections />
      </div>
    </main>
  )
}