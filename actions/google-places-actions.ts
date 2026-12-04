'use server'

import { mapDetectedAddressToGeorgiaAreaId } from '@/lib/georgia-uber-search'

function getGoogleApiKey(): string {
  const key =
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
    ''
  return key.trim()
}

export type GoogleAutocompleteSuggestion = {
  placeId: string
  mainText: string
  secondaryText: string
  fullText: string
}

export type GoogleResolvedLocation = {
  lat: number
  lng: number
  street: string
  houseNumber: string
  district: string
  city: string
  areaId: string
  displayLabel: string
  formattedAddress: string
  locationType?: string
}

export type GoogleNearbyPoi = {
  id: string
  name: string
  category: string
  lat: number
  lng: number
  distanceMeters: number
  walkMinutes: number
  address?: string
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2)
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
}

function extractAddressParts(components: Array<any> = []) {
  let street = ''
  let houseNumber = ''
  let district = ''
  let city = ''

  for (const comp of components) {
    const types: string[] = comp.types || []
    const text = comp.longText || comp.long_name || ''
    if (!text) continue

    if (types.includes('street_number')) houseNumber = text
    else if (types.includes('route')) street = text
    else if (
      types.includes('sublocality_level_1') ||
      types.includes('sublocality') ||
      types.includes('neighborhood')
    ) {
      if (!district) district = text
    } else if (types.includes('locality')) {
      city = text
    } else if (!city && types.includes('administrative_area_level_2')) {
      city = text
    }
  }

  return { street, houseNumber, district, city }
}

/**
 * 1. البحث الفوري زي أوبر (Places API New - Autocomplete) من أول حرف
 */
export async function googlePlacesAutocompleteAction(params: {
  input: string
  cityLat?: number
  cityLng?: number
  locale?: string
  sessionToken?: string
}): Promise<{ suggestions: GoogleAutocompleteSuggestion[]; error?: string }> {
  const apiKey = getGoogleApiKey()
  const query = (params.input || '').trim()

  if (!apiKey) {
    return { suggestions: [], error: 'MISSING_API_KEY' }
  }
  if (query.length < 1) {
    return { suggestions: [] }
  }

  const body: Record<string, any> = {
    input: query,
    includedRegionCodes: ['ge'],
    languageCode: params.locale || 'en',
  }

  if (params.sessionToken) {
    body.sessionToken = params.sessionToken
  }

  if (Number.isFinite(params.cityLat) && Number.isFinite(params.cityLng)) {
    body.locationBias = {
      circle: {
        center: {
          latitude: params.cityLat,
          longitude: params.cityLng,
        },
        radius: 25000.0,
      },
    }
  }

  try {
    const res = await fetch(
      'https://places.googleapis.com/v1/places:autocomplete',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
        },
        body: JSON.stringify(body),
        cache: 'no-store',
      }
    )

    if (!res.ok) {
      const errText = await res.text()
      console.error('Google Autocomplete error:', res.status, errText)
      return { suggestions: [], error: `HTTP_${res.status}` }
    }

    const data = await res.json()
    const rawList = Array.isArray(data?.suggestions) ? data.suggestions : []

    const suggestions: GoogleAutocompleteSuggestion[] = rawList
      .map((item: any) => {
        const pred = item?.placePrediction
        if (!pred?.placeId) return null
        const mainText =
          pred.structuredFormat?.mainText?.text || pred.text?.text || ''
        const secondaryText =
          pred.structuredFormat?.secondaryText?.text || ''
        return {
          placeId: pred.placeId,
          mainText,
          secondaryText,
          fullText: pred.text?.text || mainText,
        }
      })
      .filter(Boolean)

    return { suggestions }
  } catch (err) {
    console.error('Google Autocomplete exception:', err)
    return { suggestions: [], error: 'NETWORK_ERROR' }
  }
}

/**
 * 2. جلب الإحداثيات الدقيقة وتفاصيل الشارع والحي والمدينة عند اختيار اقتراح
 */
export async function googlePlaceDetailsAction(params: {
  placeId: string
  locale?: string
  sessionToken?: string
}): Promise<{ location: GoogleResolvedLocation | null; error?: string }> {
  const apiKey = getGoogleApiKey()
  if (!apiKey || !params.placeId) {
    return { location: null, error: 'MISSING_PARAMS' }
  }

  const url = new URL(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(params.placeId)}`
  )
  url.searchParams.set('languageCode', 'en')
  if (params.sessionToken) {
    url.searchParams.set('sessionToken', params.sessionToken)
  }

  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'id,displayName,formattedAddress,location,addressComponents',
      },
      cache: 'no-store',
    })

    if (!res.ok) {
      return { location: null, error: `HTTP_${res.status}` }
    }

    const place = await res.json()
    const lat = Number(place?.location?.latitude)
    const lng = Number(place?.location?.longitude)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { location: null, error: 'NO_COORDS' }
    }

    const parts = extractAddressParts(place.addressComponents || [])
    const finalStreet = parts.street || place.displayName?.text || ''
    const finalCity = parts.city || 'Tbilisi'
    const finalDistrict = parts.district || ''

    const areaId = mapDetectedAddressToGeorgiaAreaId(
      finalCity,
      finalDistrict || finalStreet
    )

    const displayLabel = finalDistrict
      ? `${finalDistrict}, ${finalCity}`
      : finalCity

    return {
      location: {
        lat,
        lng,
        street: finalStreet,
        houseNumber: parts.houseNumber,
        district: finalDistrict,
        city: finalCity,
        areaId,
        displayLabel,
        formattedAddress: place.formattedAddress || '',
        locationType: 'ROOFTOP',
      },
    }
  } catch (err) {
    console.error('Google Place Details exception:', err)
    return { location: null, error: 'NETWORK_ERROR' }
  }
}

/**
 * 3. تحويل إحداثيات الدبوس على الخريطة لعنوان حقيقي (Reverse Geocoding)
 */
export async function googleReverseGeocodeAction(params: {
  lat: number
  lng: number
}): Promise<{ location: GoogleResolvedLocation | null; error?: string }> {
  const apiKey = getGoogleApiKey()
  if (!apiKey) return { location: null, error: 'MISSING_API_KEY' }

  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${params.lat},${params.lng}&language=en&key=${encodeURIComponent(
      apiKey
    )}`
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) return { location: null, error: `HTTP_${res.status}` }

    const data = await res.json()
    const first = Array.isArray(data?.results) ? data.results[0] : null
    if (!first) return { location: null, error: 'NO_RESULT' }

    const parts = extractAddressParts(first.address_components || [])
    const finalCity = parts.city || 'Tbilisi'
    const finalDistrict = parts.district || ''
    const areaId = mapDetectedAddressToGeorgiaAreaId(
      finalCity,
      finalDistrict || parts.street
    )

    const displayLabel = finalDistrict
      ? `${finalDistrict}, ${finalCity}`
      : finalCity

    return {
      location: {
        lat: params.lat,
        lng: params.lng,
        street: parts.street,
        houseNumber: parts.houseNumber,
        district: finalDistrict,
        city: finalCity,
        areaId,
        displayLabel,
        formattedAddress: first.formatted_address || '',
        locationType: String(first.geometry?.location_type || ''),
      },
    }
  } catch {
    return { location: null, error: 'NETWORK_ERROR' }
  }
}

/**
 * 3.5. تحويل العنوان (الشارع + رقم المبنى + المدينة) لإحداثيات المبنى الدقيقة (Geocoding API)
 */
export async function googleGeocodeAddressAction(params: {
  street: string
  houseNumber?: string
  city?: string
}): Promise<{ location: GoogleResolvedLocation | null; error?: string }> {
  const apiKey = getGoogleApiKey()
  const street = (params.street || '').trim()
  const houseNumber = (params.houseNumber || '').trim()
  const city = (params.city || 'Tbilisi').trim()

  if (!apiKey || !street) {
    return { location: null, error: 'MISSING_PARAMS' }
  }

  const addressQuery = houseNumber
    ? `${street} ${houseNumber}, ${city}, Georgia`
    : `${street}, ${city}, Georgia`

  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
      addressQuery
    )}&components=country:GE&language=en&key=${encodeURIComponent(apiKey)}`

    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) return { location: null, error: `HTTP_${res.status}` }

    const data = await res.json()
    const first = Array.isArray(data?.results) ? data.results[0] : null
    if (!first?.geometry?.location) {
      return { location: null, error: 'NO_RESULT' }
    }

    const lat = Number(first.geometry.location.lat)
    const lng = Number(first.geometry.location.lng)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { location: null, error: 'NO_COORDS' }
    }

    const parts = extractAddressParts(first.address_components || [])
    const finalCity = parts.city || city
    const finalDistrict = parts.district || ''
    const finalStreet = parts.street || street

    const areaId = mapDetectedAddressToGeorgiaAreaId(
      finalCity,
      finalDistrict || finalStreet
    )

    const displayLabel = finalDistrict
      ? `${finalDistrict}, ${finalCity}`
      : finalCity

    return {
      location: {
        lat,
        lng,
        street: finalStreet,
        houseNumber: parts.houseNumber || houseNumber,
        district: finalDistrict,
        city: finalCity,
        areaId,
        displayLabel,
        formattedAddress: first.formatted_address || '',
        locationType: String(first.geometry?.location_type || ''),
      },
    }
  } catch {
    return { location: null, error: 'NETWORK_ERROR' }
  }
}

/**
 * محطات مترو تبليسي الرسمية الـ 21 لضمان عدم سقوط أي محطة مترو داخل نطاق 3 كم
 */
const TBILISI_OFFICIAL_METROS = [
  { id: 'metro_rustaveli', name: 'Rustaveli Metro', lat: 41.7041, lng: 44.7896 },
  { id: 'metro_liberty', name: 'Liberty Square Metro', lat: 41.6934, lng: 44.8015 },
  { id: 'metro_marjanishvili', name: 'Marjanishvili Metro', lat: 41.7091, lng: 44.7971 },
  { id: 'metro_station_sq', name: 'Station Square Metro', lat: 41.7201, lng: 44.7988 },
  { id: 'metro_tech_uni', name: 'Technical University Metro', lat: 41.7186, lng: 44.7779 },
  { id: 'metro_med_uni', name: 'Medical University Metro', lat: 41.7259, lng: 44.7634 },
  { id: 'metro_delisi', name: 'Delisi Metro', lat: 41.7253, lng: 44.7469 },
  { id: 'metro_vazha', name: 'Vazha-Pshavela Metro', lat: 41.7244, lng: 44.7311 },
  { id: 'metro_state_uni', name: 'State University Metro', lat: 41.7226, lng: 44.7176 },
  { id: 'metro_avlabari', name: 'Avlabari Metro', lat: 41.6924, lng: 44.8156 },
  { id: 'metro_300_aragveli', name: '300 Aragveli Metro', lat: 41.6878, lng: 44.8286 },
  { id: 'metro_isani', name: 'Isani Metro', lat: 41.6869, lng: 44.8414 },
  { id: 'metro_samgori', name: 'Samgori Metro', lat: 41.6838, lng: 44.8569 },
  { id: 'metro_varketili', name: 'Varketili Metro', lat: 41.6988, lng: 44.8762 },
  { id: 'metro_tsereteli', name: 'Tsereteli Metro', lat: 41.7282, lng: 44.7885 },
  { id: 'metro_gotsiridze', name: 'Gotsiridze Metro', lat: 41.7376, lng: 44.7842 },
  { id: 'metro_didube', name: 'Didube Metro', lat: 41.7498, lng: 44.7796 },
  { id: 'metro_ghrmaghele', name: 'Ghrmaghele Metro', lat: 41.7654, lng: 44.7891 },
  { id: 'metro_guramishvili', name: 'Guramishvili Metro', lat: 41.7751, lng: 44.7952 },
  { id: 'metro_sarajishvili', name: 'Sarajishvili Metro', lat: 41.7875, lng: 44.8012 },
  { id: 'metro_akhmeteli', name: 'Akhmeteli Theatre Metro', lat: 41.7931, lng: 44.8156 },
]

/**
 * 4. سحب المرافق القريبة الحقيقية (نطاق 3 كم افتراضياً) مع فصل كل فئة لتجنب اختفاء المترو والجامعات
 */
const NEARBY_GROUPS: Array<{ category: string; types: string[]; max: number }> = [
  { category: 'metro', types: ['subway_station'], max: 6 },
  { category: 'university', types: ['university'], max: 8 },
  {
    category: 'school',
    types: ['school', 'primary_school', 'secondary_school'],
    max: 8,
  },
  { category: 'kindergarten', types: ['preschool'], max: 8 },
  {
    category: 'market',
    types: ['supermarket', 'grocery_store', 'convenience_store'],
    max: 12,
  },
  { category: 'pharmacy', types: ['pharmacy', 'drugstore'], max: 10 },
  {
    category: 'clinic',
    types: ['hospital', 'doctor', 'dental_clinic'],
    max: 10,
  },
  { category: 'bus', types: ['bus_station', 'bus_stop'], max: 10 },
  { category: 'park', types: ['park'], max: 8 },
  { category: 'bank', types: ['bank', 'atm'], max: 8 },
  { category: 'restaurants', types: ['restaurant', 'cafe'], max: 10 },
  { category: 'gym', types: ['gym', 'fitness_center'], max: 8 },
]

export async function googleFetchNearbyPlacesAction(params: {
  lat: number
  lng: number
  radiusMeters?: number
}): Promise<{ places: GoogleNearbyPoi[]; error?: string }> {
  const apiKey = getGoogleApiKey()
  if (!apiKey) return { places: [], error: 'MISSING_API_KEY' }

  const radius = Math.max(500, Math.min(5000, params.radiusMeters || 3000))

  try {
    const results = await Promise.all(
      NEARBY_GROUPS.map(async (group) => {
        const res = await fetch(
          'https://places.googleapis.com/v1/places:searchNearby',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Goog-Api-Key': apiKey,
              'X-Goog-FieldMask':
                'places.id,places.displayName,places.location,places.shortFormattedAddress',
            },
            body: JSON.stringify({
              includedTypes: group.types,
              maxResultCount: group.max,
              rankPreference: 'DISTANCE',
              languageCode: 'en',
              locationRestriction: {
                circle: {
                  center: { latitude: params.lat, longitude: params.lng },
                  radius,
                },
              },
            }),
            cache: 'no-store',
          }
        )

        if (!res.ok) {
          const errBody = await res.text().catch(() => '')
          console.error(
            `Google Nearby [${group.category}] error:`,
            res.status,
            errBody
          )
          return []
        }

        const data = await res.json()
        const places = Array.isArray(data?.places) ? data.places : []

        return places
          .map((p: any) => {
            const pLat = Number(p?.location?.latitude)
            const pLng = Number(p?.location?.longitude)
            const name = p?.displayName?.text || ''
            if (!name || !Number.isFinite(pLat) || !Number.isFinite(pLng)) {
              return null
            }
            const dist = haversineMeters(params.lat, params.lng, pLat, pLng)
            if (dist > radius + 150) return null
            return {
              id: p.id || `${group.category}-${pLat}-${pLng}`,
              name,
              category: group.category,
              lat: Number(pLat.toFixed(6)),
              lng: Number(pLng.toFixed(6)),
              distanceMeters: dist,
              walkMinutes: Math.max(1, Math.round(dist / 80)),
              address: p.shortFormattedAddress || '',
            } as GoogleNearbyPoi
          })
          .filter(Boolean) as GoogleNearbyPoi[]
      })
    )

    const seenIds = new Set<string>()
    const deduped: GoogleNearbyPoi[] = []

    for (const groupItems of results) {
      for (const item of groupItems) {
        if (seenIds.has(item.id)) continue
        seenIds.add(item.id)
        deduped.push(item)
      }
    }

    const existingMetros = deduped.filter((p) => p.category === 'metro')
    for (const m of TBILISI_OFFICIAL_METROS) {
      const dist = haversineMeters(params.lat, params.lng, m.lat, m.lng)
      if (dist > radius) continue
      const alreadyCovered = existingMetros.some(
        (em) => haversineMeters(em.lat, em.lng, m.lat, m.lng) <= 350
      )
      if (!alreadyCovered) {
        deduped.push({
          id: m.id,
          name: m.name,
          category: 'metro',
          lat: m.lat,
          lng: m.lng,
          distanceMeters: dist,
          walkMinutes: Math.max(1, Math.round(dist / 80)),
        })
      }
    }

    deduped.sort((a, b) => a.distanceMeters - b.distanceMeters)

    return { places: deduped }
  } catch (err) {
    console.error('Google Nearby Places exception:', err)
    return { places: [], error: 'NETWORK_ERROR' }
  }
}