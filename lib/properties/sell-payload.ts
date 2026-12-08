import {
  ACTIVE_COUNTRY_CODE,
  ACTIVE_CURRENCY_CODE,
  list,
  parseDeliveryDateFromStatus,
  text,
} from '@/lib/utils/form-helpers'

export const REQUIRED_DOC_KEYS = [
  'contract',
  'receipts',
  'statement',
  'passport',
] as const

const ALLOWED_DOC_KEY_SET = new Set<string>(REQUIRED_DOC_KEYS)
const ALLOWED_LISTING_CATEGORIES = new Set<string>([
  'exit',
  'sale',
  'rent_monthly',
  'rent_daily',
  'pledge',
])
const SAFE_PRIVATE_DOC_PATH_REGEX =
  /^documents\/[a-zA-Z0-9_-]{4,64}\/[a-zA-Z0-9._-]{4,120}$/

const ALLOWED_NEARBY_STRING_KEYS = [
  'id',
  'name',
  'nameEn',
  'nameAr',
  'nameRu',
  'nameKa',
  'category',
  'type',
  'address',
] as const

const ALLOWED_NEARBY_NUM_KEYS = [
  'lat',
  'lng',
  'distance',
  'distanceM',
  'distanceMeters',
  'walkMin',
  'walkMinutes',
  'driveMin',
  'rating',
] as const

export type DocOwnershipContext = {
  isStaff?: boolean
  allowedDocFolders?: Set<string>
}

function sanitizePrivateDocumentProxyUrl(
  rawUrl: unknown,
  opts?: {
    prevUrl?: string
    ownership?: DocOwnershipContext
  }
): string | null {
  const clean = String(rawUrl || '').trim()
  if (!clean.startsWith('/api/storage/document?')) return null

  try {
    const parsed = new URL(clean, 'https://dualdealz.com')
    if (parsed.pathname !== '/api/storage/document') return null
    const docPath = String(parsed.searchParams.get('path') || '').trim()
    if (
      !docPath ||
      docPath.includes('..') ||
      docPath.includes('\\') ||
      !SAFE_PRIVATE_DOC_PATH_REGEX.test(docPath)
    ) {
      return null
    }

    const normalizedUrl = `/api/storage/document?path=${encodeURIComponent(docPath)}`

    // التحقق من ملكية مجلد المستند لمنع ربط مستندات مستخدم آخر
    if (opts?.ownership && !opts.ownership.isStaff) {
      const isSameAsPrev =
        Boolean(opts.prevUrl) &&
        (opts.prevUrl === normalizedUrl || opts.prevUrl === clean)

      if (!isSameAsPrev) {
        const folderId = docPath.split('/')[1]
        if (!opts.ownership.allowedDocFolders?.has(folderId)) {
          return null
        }
      }
    }

    return normalizedUrl
  } catch {
    return null
  }
}

function sanitizeSafeHttpUrl(
  rawUrl: unknown,
  opts?: { requireSupabaseStorage?: boolean }
): string | null {
  const clean = String(rawUrl || '').trim()
  if (!clean || clean.length > 2000) return null

  try {
    const parsed = new URL(clean)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null
    }
    if (
      process.env.NODE_ENV === 'production' &&
      parsed.protocol !== 'https:'
    ) {
      return null
    }

    if (opts?.requireSupabaseStorage) {
      const supabaseOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
      if (!supabaseOrigin) return null
      const expectedOrigin = new URL(supabaseOrigin).origin
      if (
        parsed.origin !== expectedOrigin ||
        !parsed.pathname.includes('/storage/v1/object/')
      ) {
        return null
      }
    }

    return parsed.toString()
  } catch {
    return null
  }
}

function sanitizeSafeDocumentUrl(
  rawUrl: unknown,
  opts?: {
    prevUrl?: string
    ownership?: DocOwnershipContext
  }
): string | null {
  const proxyUrl = sanitizePrivateDocumentProxyUrl(rawUrl, opts)
  if (proxyUrl) return proxyUrl

  const storageUrl = sanitizeSafeHttpUrl(rawUrl, {
    requireSupabaseStorage: true,
  })
  if (!storageUrl) return null

  // منع المستخدمين العاديين من حقن روابط Supabase مباشرة تخص مستخدمين آخرين
  if (opts?.ownership && !opts.ownership.isStaff) {
    const cleanRaw = String(rawUrl || '').trim()
    const isSameAsPrev =
      Boolean(opts.prevUrl) &&
      (opts.prevUrl === storageUrl || opts.prevUrl === cleanRaw)
    if (!isSameAsPrev) return null
  }

  return storageUrl
}

function sanitizeNearbyPlacesJson(rawJson: string): any[] | null {
  if (!rawJson || rawJson.length > 120_000) return null
  try {
    const parsed = JSON.parse(rawJson)
    if (!Array.isArray(parsed) || parsed.length < 5) return null

    const cleaned: Record<string, any>[] = []
    for (const item of parsed.slice(0, 150)) {
      if (!item || typeof item !== 'object') continue
      const lat = Number((item as any).lat)
      const lng = Number((item as any).lng)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue

      const safeItem: Record<string, any> = {}
      for (const k of ALLOWED_NEARBY_STRING_KEYS) {
        const val = (item as any)[k]
        if (typeof val === 'string' && val.trim()) {
          safeItem[k] = val.replace(/[<>]/g, '').trim().slice(0, 140)
        }
      }
      for (const k of ALLOWED_NEARBY_NUM_KEYS) {
        const val = (item as any)[k]
        if (val !== null && val !== undefined && val !== '') {
          const num = Number(val)
          if (Number.isFinite(num)) {
            safeItem[k] =
              k === 'lat' || k === 'lng' ? Number(num.toFixed(6)) : num
          }
        }
      }

      if (safeItem.name && safeItem.category) {
        cleaned.push(safeItem)
      }
    }

    return cleaned.length >= 5 ? cleaned : null
  } catch {
    return null
  }
}

export function generateOfficialUnitCode(): string {
  const randomFiveDigits = Math.floor(10000 + Math.random() * 90000)
  return `U-${randomFiveDigits}`
}

export function safeInt(val: unknown): number | null {
  if (val === null || val === undefined || String(val).trim() === '')
    return null
  const parsed = parseInt(String(val).replace(/[^0-9-]/g, ''), 10)
  return Number.isFinite(parsed) ? parsed : null
}

function safeNonNegativeInt(val: unknown): number | null {
  const n = safeInt(val)
  return n !== null ? Math.max(0, n) : null
}

export function safeNum(
  val: unknown,
  fallback: number | null = 0
): number | null {
  if (val === null || val === undefined || String(val).trim() === '') {
    return fallback
  }
  const parsed = parseFloat(
    String(val)
      .replace(/,/g, '')
      .replace(/[^0-9.-]/g, '')
  )
  return Number.isFinite(parsed) ? parsed : fallback
}

function safeNonNegativeNum(
  val: unknown,
  fallback: number | null = 0
): number | null {
  const n = safeNum(val, fallback)
  return n !== null ? Math.max(0, n) : fallback
}

export function extractCanonicalCityAndDistrict(
  areaRaw: string | null,
  locationDisplayRaw: string | null
): {
  cityKey: string
  districtKey: string
  locationDisplay: string
} {
  const area = (areaRaw || '').trim()
  const display = (locationDisplayRaw || '').trim()

  let cityKey = 'Tbilisi'
  let districtKey = ''

  if (display.includes(',')) {
    const parts = display
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length >= 2) {
      districtKey = parts[0].replace(/\s*\(.*?\)\s*/g, '').trim()
      cityKey = parts[parts.length - 1].replace(/\s*\(.*?\)\s*/g, '').trim()
    }
  } else if (area.includes(' - ')) {
    const [cPart, dPart] = area.split(' - ').map((s) => s.trim())
    if (cPart) cityKey = cPart
    if (dPart) districtKey = dPart
  } else if (area) {
    cityKey = area
  }

  if (cityKey.toLowerCase().includes('kakheti')) {
    cityKey = 'Telavi'
  }

  return {
    cityKey: cityKey || 'Tbilisi',
    districtKey: districtKey || cityKey || 'Saburtalo',
    locationDisplay:
      display || (districtKey ? `${districtKey}, ${cityKey}` : cityKey),
  }
}

export function checkUnitHasCompleteMediaAndDetails(
  payload: Record<string, any>
): {
  hasCoreDetails: boolean
  hasPhotos: boolean
  hasAllDocs: boolean
  isFullyCompleteForAdmin: boolean
} {
  const meta = payload.documents?.__unit_meta || {}
  const areaVal = payload.area || meta.area
  const streetVal = payload.exact_street || meta.exact_street
  const projectVal = payload.project_name
  const typeVal = payload.unit_type || meta.unit_type
  const isLand = String(typeVal || '').toLowerCase() === 'land'
  const sizeVal = Number(payload.size ?? meta.size) || 0
  const roomsVal = Number(payload.rooms ?? meta.rooms) || 0
  const contractVal = Number(payload.contract_price) || 0
  const paidVal = Number(payload.paid_amount) || 0

  const hasCoreDetails = Boolean(
    areaVal &&
      streetVal &&
      projectVal &&
      typeVal &&
      sizeVal > 0 &&
      contractVal > 0 &&
      paidVal > 0 &&
      (isLand || roomsVal > 0)
  )

  const imgs = Array.isArray(payload.images) ? payload.images : []
  const hasPhotos =
    imgs.filter((img: any) => Boolean(img && String(img).trim())).length > 0

  const docsObj =
    payload.documents && typeof payload.documents === 'object'
      ? payload.documents
      : {}
  const normalizedDocs: Record<string, any> = { ...docsObj }
  if (normalizedDocs.national_id && !normalizedDocs.passport) {
    normalizedDocs.passport = normalizedDocs.national_id
  }

  const uploadedDocsCount = REQUIRED_DOC_KEYS.filter((k) =>
    Boolean(normalizedDocs[k]?.url)
  ).length
  const hasAllDocs =
    uploadedDocsCount === REQUIRED_DOC_KEYS.length ||
    Boolean(meta.whatsapp_docs_verified)

  return {
    hasCoreDetails,
    hasPhotos,
    hasAllDocs,
    isFullyCompleteForAdmin: Boolean(
      hasCoreDetails && hasPhotos && hasAllDocs
    ),
  }
}

export function buildUnitPayloadWithMetaBackup(
  formData: FormData,
  existingDocuments?: Record<string, any> | null,
  existingCode?: string | null,
  docOwnership?: DocOwnershipContext
) {
  const existingMeta =
    existingDocuments &&
    typeof existingDocuments === 'object' &&
    existingDocuments.__unit_meta &&
    typeof existingDocuments.__unit_meta === 'object'
      ? { ...existingDocuments.__unit_meta }
      : {}

  const parsedDocuments: Record<string, any> = {}
  if (existingDocuments && typeof existingDocuments === 'object') {
    for (const k of REQUIRED_DOC_KEYS) {
      if (existingDocuments[k]) {
        parsedDocuments[k] = existingDocuments[k]
      }
    }
    if (existingDocuments.national_id && !parsedDocuments.passport) {
      parsedDocuments.passport = existingDocuments.national_id
    }
  }

  // قراءة المستندات الـ 4 المسموح بها فقط ومنع حقن __unit_meta أو مسارات تخص مستخدمين آخرين
  const rawDocsJson = text(formData, 'documents_json')
  if (rawDocsJson && rawDocsJson.length <= 40_000) {
    try {
      const parsed = JSON.parse(rawDocsJson)
      if (parsed && typeof parsed === 'object') {
        for (const [rawKey, entry] of Object.entries(parsed)) {
          const normalizedKey =
            rawKey === 'national_id' ? 'passport' : rawKey
          if (!ALLOWED_DOC_KEY_SET.has(normalizedKey)) continue
          if (!entry || typeof entry !== 'object') continue

          const prevEntry = parsedDocuments[normalizedKey]
          const safeDocUrl = sanitizeSafeDocumentUrl((entry as any).url, {
            prevUrl:
              prevEntry && typeof prevEntry === 'object'
                ? String(prevEntry.url || '')
                : undefined,
            ownership: docOwnership,
          })
          if (!safeDocUrl) continue

          const isUnchangedUrl =
            prevEntry &&
            typeof prevEntry === 'object' &&
            prevEntry.url === safeDocUrl

          parsedDocuments[normalizedKey] = {
            url: safeDocUrl,
            name: String((entry as any).name || normalizedKey)
              .replace(/[<>]/g, '')
              .trim()
              .slice(0, 180),
            uploaded_at: isUnchangedUrl
              ? prevEntry.uploaded_at || new Date().toLocaleDateString('en-GB')
              : new Date().toLocaleDateString('en-GB'),
            status:
              isUnchangedUrl && prevEntry.status === 'verified'
                ? 'verified'
                : 'pending_review',
          }
        }
      }
    } catch {}
  }

  const rawNearbyJson =
    text(formData, 'nearby_places_json') || text(formData, 'nearbyPlacesJson')
  const preFetchedNearbyPlaces = sanitizeNearbyPlacesJson(rawNearbyJson)

  const officialCode =
    existingCode || existingMeta.code || generateOfficialUnitCode()

  const rawCategory = (
    text(formData, 'listing_category') ||
    existingMeta.listing_category ||
    'exit'
  )
    .trim()
    .toLowerCase()
  const listingCategoryVal = ALLOWED_LISTING_CATEGORIES.has(rawCategory)
    ? rawCategory
    : 'exit'
  const isRent =
    listingCategoryVal === 'rent_monthly' || listingCategoryVal === 'rent_daily'
  const isDirectSale =
    listingCategoryVal === 'sale' || listingCategoryVal === 'pledge'

  const deliveryStatusRaw = text(formData, 'delivery_status').slice(0, 80)
  const parsedDel = parseDeliveryDateFromStatus(deliveryStatusRaw)

  const sizeVal = safeNonNegativeNum(formData.get('size'), 0) || 0
  const kitchenAreaVal = safeNonNegativeNum(formData.get('kitchen_area'), null)
  const balconyAreaVal = safeNonNegativeNum(formData.get('balcony_area'), null)
  const loggiaAreaVal = safeNonNegativeNum(formData.get('loggia_area'), 0) ?? 0
  const terraceAreaVal =
    safeNonNegativeNum(formData.get('terrace_area'), 0) ?? 0
  const gardenVal = safeNonNegativeNum(formData.get('garden_size'), null)

  const rawRooms = safeNonNegativeInt(formData.get('rooms'))
  const rawBedrooms = safeNonNegativeInt(formData.get('bedrooms'))

  const roomsVal =
    rawRooms !== null && rawRooms > 0
      ? rawBedrooms !== null && rawBedrooms > rawRooms
        ? rawBedrooms
        : rawRooms
      : rawBedrooms !== null && rawBedrooms > 0
        ? rawBedrooms
        : null

  const bedroomsVal =
    rawBedrooms !== null && rawBedrooms > 0
      ? roomsVal !== null && rawBedrooms > roomsVal
        ? roomsVal
        : rawBedrooms
      : roomsVal !== null && roomsVal > 0
        ? Math.max(1, roomsVal - 1)
        : null

  const bathsVal = safeNonNegativeInt(formData.get('bathrooms'))
  const rawFloor = safeInt(formData.get('floor_number'))
  const floorVal =
    rawFloor !== null ? Math.max(-3, Math.min(120, rawFloor)) : null
  const rawTotalFloors = safeNonNegativeInt(formData.get('total_floors'))
  const totalFloorsVal =
    rawTotalFloors !== null && floorVal !== null && rawTotalFloors < floorVal
      ? floorVal
      : rawTotalFloors
  const maxGuestsVal = safeNonNegativeInt(formData.get('max_guests'))

  const finishingVal = text(formData, 'finishing').slice(0, 80) || null
  const buildingStatusVal =
    text(formData, 'building_status').slice(0, 80) || null
  const buildingSeriesVal =
    text(formData, 'building_series').slice(0, 80) || null
  const floorTypeVal = text(formData, 'floor_type').slice(0, 80) || null
  const heatingTypeVal = text(formData, 'heating_type').slice(0, 80) || null
  const buildingMaterialVal =
    text(formData, 'building_material').slice(0, 80) || null
  const yearBuiltVal = safeNonNegativeInt(formData.get('year_built'))

  const areaVal =
    (
      text(formData, 'area') ||
      text(formData, 'location') ||
      existingMeta.area ||
      ''
    ).slice(0, 140) || null
  const locationDisplayVal =
    (
      text(formData, 'location_display') ||
      text(formData, 'locationDisplay') ||
      existingMeta.location_display ||
      ''
    ).slice(0, 180) || null

  const { cityKey, districtKey, locationDisplay } =
    extractCanonicalCityAndDistrict(areaVal, locationDisplayVal)

  const exactStreetVal =
    (
      text(formData, 'exact_street') ||
      text(formData, 'exactStreet') ||
      ''
    ).slice(0, 180) || null
  const houseNumberVal =
    (
      text(formData, 'house_number') ||
      text(formData, 'houseNumber') ||
      ''
    ).slice(0, 40) || null
  const cadastralCodeVal =
    (
      text(formData, 'cadastral_code') ||
      text(formData, 'cadastralCode') ||
      ''
    ).slice(0, 80) || null
  const hideCadastralVal =
    formData.get('hide_cadastral') === 'on' ||
    formData.get('hide_cadastral') === 'true' ||
    formData.get('hide_cadastral') === '1' ||
    formData.get('hideCadastral') === 'true'

  const latVal =
    safeNum(formData.get('lat'), null) ?? existingMeta.lat ?? null
  const lngVal =
    safeNum(formData.get('lng'), null) ?? existingMeta.lng ?? null

  const rawDeveloper =
    text(formData, 'developer_name') || text(formData, 'developer')
  const invalidDevNames = [
    'newly built',
    'under construction',
    'old built',
    'completed',
  ]
  const developerNameVal =
    rawDeveloper && !invalidDevNames.includes(rawDeveloper.trim().toLowerCase())
      ? rawDeveloper.trim().slice(0, 140)
      : null

  // فحص الروابط لمنع حقن javascript: XSS
  const videoUrlVal = sanitizeSafeHttpUrl(text(formData, 'video_url'))
  const tour3dUrlVal = sanitizeSafeHttpUrl(text(formData, 'tour_3d_url'))
  const allowOnlineViewingVal =
    formData.get('allow_online_viewing') === 'on' ||
    formData.get('allow_online_viewing') === 'true'
  const installmentSalePossibleVal =
    formData.get('installment_sale_possible') === 'on' ||
    formData.get('installment_sale_possible') === 'true'
  const exchangePossibleVal =
    formData.get('exchange_possible') === 'on' ||
    formData.get('exchange_possible') === 'true'
  const isExclusiveVal = false

  const unitTypeVal = text(formData, 'unit_type').slice(0, 80) || null
  const contractMonthVal = text(formData, 'contract_month').slice(0, 10) || null
  const contractYearVal = safeNonNegativeInt(formData.get('contract_year'))
  const yearsLeftVal = safeNonNegativeInt(formData.get('years_left')) ?? 0
  const instAmountVal =
    safeNonNegativeNum(formData.get('installment_amount'), 0) ?? 0
  const instFreqVal =
    text(formData, 'installment_frequency').slice(0, 40) || null
  const featuresList = list(formData, 'feature').slice(0, 60)
  const messengersList = list(formData, 'contact_messenger').slice(0, 5)

  const rentPriceVal = safeNonNegativeNum(formData.get('rent_price'), 0) ?? 0
  const rentPeriodVal =
    text(formData, 'rent_period').slice(0, 20) ||
    (listingCategoryVal === 'rent_daily' ? 'daily' : 'monthly')

  const rawContractPrice =
    safeNonNegativeNum(formData.get('contract_price'), 0) ?? 0
  const rawPaidAmount = safeNonNegativeNum(formData.get('paid_amount'), 0) ?? 0

  const effectiveContractPrice = isRent
    ? rentPriceVal || rawPaidAmount || rawContractPrice
    : Math.max(rawContractPrice, rawPaidAmount)
  const effectivePaidAmount = isRent
    ? rentPriceVal || rawPaidAmount || rawContractPrice
    : isDirectSale
      ? rawPaidAmount || rawContractPrice
      : Math.min(rawPaidAmount, effectiveContractPrice)

  const rawMarketPrice = safeNonNegativeNum(formData.get('market_price'), 0) ?? 0
  const effectiveMarketPrice =
    rawMarketPrice > 0 ? rawMarketPrice : effectiveContractPrice

  const willingToDiscountVal =
    formData.get('willing_to_discount') === 'on' ||
    formData.get('willing_to_discount') === 'true'
  const rawDiscountAmount =
    safeNonNegativeNum(formData.get('discount_amount'), 0) ?? 0
  const effectiveDiscountAmount = willingToDiscountVal
    ? Math.min(effectivePaidAmount, rawDiscountAmount)
    : 0

  const pricePerSqmVal =
    sizeVal > 0 && effectiveContractPrice > 0
      ? Math.round(effectiveContractPrice / sizeVal)
      : (safeNonNegativeNum(formData.get('price_per_sqm'), 0) ?? 0)

  const deliveryMonthResolved =
    text(formData, 'delivery_month').slice(0, 10) ||
    parsedDel.deliveryMonth ||
    null
  const deliveryYearResolved =
    safeNonNegativeInt(formData.get('delivery_year')) ||
    parsedDel.deliveryYear ||
    null

  const imagesList = list(formData, 'image')
    .map((img) => sanitizeSafeHttpUrl(img))
    .filter((u): u is string => Boolean(u))
    .slice(0, 25)

  const finalCachedPlaces =
    preFetchedNearbyPlaces || existingMeta.cached_nearby_places_v5 || null

  parsedDocuments.__unit_meta = {
    ...existingMeta,
    code: officialCode,
    listing_category: listingCategoryVal,
    rent_price: isRent ? effectivePaidAmount : rentPriceVal,
    rent_period: rentPeriodVal,
    price_per_sqm: pricePerSqmVal,
    developer_name: developerNameVal,
    city_key: cityKey,
    district_key: districtKey,
    location_display: locationDisplay,
    exact_street: exactStreetVal,
    house_number: houseNumberVal,
    cadastral_code: cadastralCodeVal,
    hide_cadastral: hideCadastralVal,
    lat: latVal,
    lng: lngVal,
    ...(finalCachedPlaces
      ? {
          cached_nearby_places_v5: finalCachedPlaces,
          cached_nearby_coords:
            latVal && lngVal
              ? `${Number(latVal).toFixed(4)}_${Number(lngVal).toFixed(4)}`
              : existingMeta.cached_nearby_coords,
        }
      : {}),
    building_status: buildingStatusVal,
    building_series: buildingSeriesVal,
    floor_type: floorTypeVal,
    heating_type: heatingTypeVal,
    building_material: buildingMaterialVal,
    year_built: yearBuiltVal,
    total_floors: totalFloorsVal,
    bedrooms: bedroomsVal,
    max_guests: maxGuestsVal,
    kitchen_area: kitchenAreaVal,
    balcony_area: balconyAreaVal,
    loggia_area: loggiaAreaVal,
    terrace_area: terraceAreaVal,
    video_url: videoUrlVal,
    tour_3d_url: tour3dUrlVal,
    allow_online_viewing: allowOnlineViewingVal,
    installment_sale_possible: installmentSalePossibleVal,
    exchange_possible: exchangePossibleVal,
    is_exclusive: isExclusiveVal,
    contact_messengers:
      messengersList.length > 0 ? messengersList : ['whatsapp'],
    area: areaVal,
    unit_type: unitTypeVal,
    size: sizeVal,
    rooms: roomsVal,
    bathrooms: bathsVal,
    floor_number: floorVal,
    garden_size: gardenVal,
    finishing: finishingVal,
    delivery_status: deliveryStatusRaw || null,
    delivery_month: deliveryMonthResolved,
    delivery_year: deliveryYearResolved,
    contract_month: contractMonthVal,
    contract_year: contractYearVal,
    years_left: yearsLeftVal,
    installment_amount: instAmountVal,
    installment_frequency: instFreqVal,
    features: featuresList,
    images: imagesList,
  }

  const payload: Record<string, any> = {
    code: officialCode,
    country: ACTIVE_COUNTRY_CODE,
    country_code: ACTIVE_COUNTRY_CODE,
    currency_code: ACTIVE_CURRENCY_CODE,
    listing_category: listingCategoryVal,
    rent_price: isRent ? effectivePaidAmount : rentPriceVal,
    rent_period: rentPeriodVal,
    price_per_sqm: pricePerSqmVal,
    exact_street: exactStreetVal,
    house_number: houseNumberVal,
    cadastral_code: cadastralCodeVal,
    building_status: buildingStatusVal,
    building_series: buildingSeriesVal,
    floor_type: floorTypeVal,
    heating_type: heatingTypeVal,
    building_material: buildingMaterialVal,
    year_built: yearBuiltVal,
    total_floors: totalFloorsVal,
    bedrooms: bedroomsVal,
    max_guests: maxGuestsVal,
    kitchen_area: kitchenAreaVal,
    balcony_area: balconyAreaVal,
    loggia_area: loggiaAreaVal,
    terrace_area: terraceAreaVal,
    video_url: videoUrlVal,
    tour_3d_url: tour3dUrlVal,
    allow_online_viewing: allowOnlineViewingVal,
    installment_sale_possible: installmentSalePossibleVal,
    exchange_possible: exchangePossibleVal,
    is_exclusive: isExclusiveVal,
    contact_messengers:
      messengersList.length > 0 ? messengersList : ['whatsapp'],
    developer_name: developerNameVal,
    project_name:
      (text(formData, 'project_name') || text(formData, 'project')).slice(
        0,
        180
      ) || null,
    area: areaVal,
    unit_type: unitTypeVal,
    size: sizeVal,
    rooms: roomsVal,
    bathrooms: bathsVal,
    floor_number: floorVal,
    garden_size: gardenVal,
    finishing: finishingVal,
    delivery_status: deliveryStatusRaw || null,
    delivery_month: deliveryMonthResolved,
    delivery_year: deliveryYearResolved,
    features: featuresList,
    description: text(formData, 'description').slice(0, 5000) || null,
    contract_price: effectiveContractPrice,
    paid_amount: effectivePaidAmount,
    market_price: effectiveMarketPrice,
    installment_amount: isRent ? 0 : instAmountVal,
    installment_frequency: isRent ? null : instFreqVal,
    contract_month: contractMonthVal,
    contract_year: contractYearVal,
    years_left: isRent ? 0 : yearsLeftVal,
    has_annual_installment:
      !isRent && formData.get('has_annual_installment') === 'on',
    annual_installment_amount:
      safeNonNegativeNum(formData.get('annual_installment_amount'), 0) ?? 0,
    willing_to_discount: willingToDiscountVal,
    discount_amount: effectiveDiscountAmount,
    has_overdue_installments:
      !isRent && formData.get('has_overdue_installments') === 'on',
    overdue_installments:
      safeNonNegativeNum(formData.get('overdue_installments'), 0) ?? 0,
    overdue_total_amount:
      safeNonNegativeNum(formData.get('overdue_total_amount'), 0) ?? 0,
    images: imagesList,
    documents: parsedDocuments,
  }

  return payload
}