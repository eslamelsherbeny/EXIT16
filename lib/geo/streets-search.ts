import type { LocaleCode } from '@/lib/i18n/provider'

export type GeorgiaCityItem = {
  slug: string
  nameEn: string
  nameAr: string
  nameRu: string
  nameKa: string
  lat: number
  lng: number
  defaultAreaId: string
  isPriority: boolean
  streetCount: number
  aliases?: string[]
}

export type GeorgiaStreetItem = {
  en: string
  ka: string
  ru: string
  district: string
  areaId: string
  lat: number
  lng: number
  cityName?: string
  citySlug?: string
  isLiveFallback?: boolean
}

export type ParsedGeorgiaAddress = {
  raw: string
  streetQuery: string
  coreQuery: string
  houseNumber: string
  cityHint: string
  postalCode: string
}

let cachedCities: GeorgiaCityItem[] | null = null
let citiesPromise: Promise<GeorgiaCityItem[]> | null = null
const streetsCache = new Map<string, GeorgiaStreetItem[]>()
const streetsInflight = new Map<string, Promise<GeorgiaStreetItem[]>>()

// شوارع مشهورة بتبدأ برقم عشان ما نفصلش الرقم كأنه رقم مبنى
const NUMBERED_STREET_WORDS =
  /^(?:may|april|march|aragveli|shindiseli|dzma|legion|მაისი|აპრილი|მარტი|არაგველ|შინდისელ|ძმა)/i

export function normalizeText(str: string): string {
  return String(str || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[.,;:'"()№#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function stripStreetSuffixes(str: string): string {
  return normalizeText(str)
    .replace(
      /\b(street|st|str|avenue|ave|av|road|rd|boulevard|blvd|lane|ln|dead|end|exit|square|sq|alley|highway|hwy|embankment|georgia|tbilisi|batumi|bakuriani|borjomi|gudauri|mtskheta|kobuleti|telavi|rustavi|sighnaghi|ქუჩა|ქ|გამზირი|გამზ|შესახვევი|ჩიხი|улица|ул|проспект|пр)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * ينظّف أي عنوان كامل أو منسوخ من Google Maps مثل:
 * "10 Mikheil Asatiani St, Tbilisi 0177"
 * ويستخرج منه: الشارع + رقم المبنى + المدينة + الرقم البريدي
 */
export function parseGeorgiaAddressInput(
  rawInput: string,
  cities: GeorgiaCityItem[] = []
): ParsedGeorgiaAddress {
  const raw = String(rawInput || '').trim()
  if (!raw) {
    return {
      raw: '',
      streetQuery: '',
      coreQuery: '',
      houseNumber: '',
      cityHint: '',
      postalCode: '',
    }
  }

  let working = raw
  let postalCode = ''
  let cityHint = ''
  let houseNumber = ''

  // 1. استخراج الرقم البريدي الجورجي (4 أرقام زي 0177 أو 6010)
  const postalMatch = working.match(/(?:^|[\s,])(\d{4})(?:\s*$|\s*,)/)
  if (postalMatch) {
    postalCode = postalMatch[1]
    working = working.replace(postalMatch[0], ' ').trim()
  }

  // 2. حذف كلمة Georgia / საქართველო / Грузия لو موجودة
  working = working
    .replace(/,?\s*\b(georgia|საქართველო|грузия|جورجيا)\b/gi, '')
    .trim()

  // 3. تقسيم بالفواصل واكتشاف اسم المدينة لو مكتوب بعد الفاصلة
  const commaParts = working
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)

  if (commaParts.length > 1) {
    const remainingParts: string[] = []
    for (let i = 0; i < commaParts.length; i++) {
      const part = commaParts[i]
      const matchedCity = i > 0 ? matchCityFromText(part, cities) : null
      if (matchedCity && !cityHint) {
        cityHint = matchedCity.slug
      } else {
        remainingParts.push(part)
      }
    }
    working = remainingParts.join(' ').trim()
  }

  // 4. استخراج رقم المبنى في بداية العنوان (مثال: "10 Mikheil Asatiani St")
  const leadingNum = working.match(
    /^(\d+[a-zA-Zა-ჰ]?(?:\/\d+[a-zA-Z]?)?)\s+(.+)$/
  )
  if (leadingNum && !NUMBERED_STREET_WORDS.test(leadingNum[2].trim())) {
    houseNumber = leadingNum[1]
    working = leadingNum[2].trim()
  } else {
    // أو رقم المبنى في آخر العنوان (مثال: "Mikheil Asatiani St 10" أو "N 10")
    const trailingNum = working.match(
      /^(.+?)\s+(?:N\.?|№|#)?\s*(\d+[a-zA-Zა-ჰ]?(?:\/\d+[a-zA-Z]?)?)$/i
    )
    if (trailingNum && trailingNum[1].trim().length >= 3) {
      houseNumber = trailingNum[2]
      working = trailingNum[1].trim()
    }
  }

  // 5. توحيد الاختصارات الشائعة
  const expanded = working
    .replace(/\bst\.?\b/gi, 'Street')
    .replace(/\bstr\.?\b/gi, 'Street')
    .replace(/\bave?\.?\b/gi, 'Avenue')
    .replace(/\bblvd\.?\b/gi, 'Boulevard')
    .replace(/\brd\.?\b/gi, 'Road')
    .replace(/\bln\.?\b/gi, 'Lane')
    .replace(/\s+/g, ' ')
    .trim()

  return {
    raw,
    streetQuery: expanded,
    coreQuery: stripStreetSuffixes(expanded),
    houseNumber,
    cityHint,
    postalCode,
  }
}

export function getLocalizedCityName(
  city: GeorgiaCityItem,
  locale: LocaleCode
): string {
  if (locale === 'ar') return city.nameAr || city.nameEn
  if (locale === 'ru') return city.nameRu || city.nameEn
  if (locale === 'ka') return city.nameKa || city.nameEn
  return city.nameEn
}

export function getLocalizedStreetName(
  street: GeorgiaStreetItem,
  locale: LocaleCode
): string {
  if (locale === 'ka') return street.ka || street.en
  if (locale === 'ru') return street.ru || street.en
  return street.en || street.ka
}

export function matchCityFromText(
  text: string,
  cities: GeorgiaCityItem[]
): GeorgiaCityItem | null {
  const q = normalizeText(text)
  if (!q || cities.length === 0) return null

  for (const c of cities) {
    const pool = [
      c.slug,
      c.nameEn,
      c.nameAr,
      c.nameRu,
      c.nameKa,
      ...(c.aliases || []),
    ].map(normalizeText)

    if (pool.some((p) => p && (p === q || q.startsWith(p) || p.startsWith(q)))) {
      return c
    }
  }
  return null
}

export function filterCities(
  cities: GeorgiaCityItem[],
  query: string
): GeorgiaCityItem[] {
  const q = normalizeText(query)
  if (!q) return cities

  const scored: Array<{ city: GeorgiaCityItem; score: number }> = []
  for (const city of cities) {
    const names = [
      city.nameEn,
      city.nameAr,
      city.nameRu,
      city.nameKa,
      city.slug,
      ...(city.aliases || []),
    ]
      .filter(Boolean)
      .map(normalizeText)

    let best = 0
    for (const n of names) {
      if (n === q) best = Math.max(best, 100)
      else if (n.startsWith(q)) best = Math.max(best, 80)
      else if (n.includes(q)) best = Math.max(best, 50)
    }

    if (best > 0) {
      scored.push({ city, score: best + (city.isPriority ? 15 : 0) })
    }
  }

  return scored.sort((a, b) => b.score - a.score).map((x) => x.city)
}

export async function loadGeorgiaCities(): Promise<GeorgiaCityItem[]> {
  if (cachedCities) return cachedCities
  if (citiesPromise) return citiesPromise

  citiesPromise = fetch('/data/georgia/cities.json')
    .then((res) => {
      if (!res.ok) throw new Error('Failed to load Georgia cities index')
      return res.json()
    })
    .then((data) => {
      const list: GeorgiaCityItem[] = Array.isArray(data?.cities)
        ? data.cities
        : []
      cachedCities = list
      return list
    })
    .catch(() => {
      citiesPromise = null
      return []
    })

  return citiesPromise
}

export async function loadCityStreets(
  citySlug: string
): Promise<GeorgiaStreetItem[]> {
  const slug = String(citySlug || '').toLowerCase().trim()
  if (!slug) return []

  if (streetsCache.has(slug)) {
    return streetsCache.get(slug)!
  }
  if (streetsInflight.has(slug)) {
    return streetsInflight.get(slug)!
  }

  const req = fetch(`/data/georgia/streets/${encodeURIComponent(slug)}.json`)
    .then((res) => {
      if (!res.ok) return { streets: [] }
      return res.json()
    })
    .then((data) => {
      const list: GeorgiaStreetItem[] = Array.isArray(data?.streets)
        ? data.streets
        : []
      streetsCache.set(slug, list)
      streetsInflight.delete(slug)
      return list
    })
    .catch(() => {
      streetsInflight.delete(slug)
      return []
    })

  streetsInflight.set(slug, req)
  return req
}

/**
 * بحث فوري داخل شوارع المدينة المختارة:
 * - لو الخانة فاضية يرجّع الشوارع مرتبة أبجدياً للسكرول
 * - لو فيه كتابة ينظّف العنوان (حتى لو لصق عنوان كامل من Google Maps) ويطابق بكل الكلمات
 */
export function searchStreetsLocally(
  streets: GeorgiaStreetItem[],
  rawQuery: string,
  cities: GeorgiaCityItem[] = [],
  limit = 120
): { items: GeorgiaStreetItem[]; parsed: ParsedGeorgiaAddress } {
  const parsed = parseGeorgiaAddressInput(rawQuery, cities)
  const qCore = parsed.coreQuery
  const qFull = normalizeText(parsed.streetQuery)

  if (!qCore && !qFull) {
    return { items: streets.slice(0, limit), parsed }
  }

  const tokens = (qCore || qFull).split(' ').filter((t) => t.length >= 1)
  const scored: Array<{ item: GeorgiaStreetItem; score: number }> = []

  for (const st of streets) {
    const enNorm = normalizeText(st.en)
    const kaNorm = normalizeText(st.ka)
    const ruNorm = normalizeText(st.ru)
    const distNorm = normalizeText(st.district)
    const combined = `${enNorm} ${kaNorm} ${ruNorm} ${distNorm}`

    if (!tokens.every((tok) => combined.includes(tok))) continue

    let score = 10
    if (enNorm === qFull || kaNorm === qFull) score += 100
    else if (enNorm.startsWith(qCore) || kaNorm.startsWith(qCore)) score += 70
    else if (enNorm.includes(qCore) || kaNorm.includes(qCore)) score += 50
    else if (distNorm.includes(qCore)) score += 20

    // تفضيل الشارع الرئيسي عن الشوارع الفرعية (Dead End / Lane) في أعلى القائمة
    if (!/\b(dead end|lane|exit|ჩიხი|შესახვევი)\b/i.test(st.en)) {
      score += 8
    }

    scored.push({ item: st, score })
  }

  scored.sort((a, b) => b.score - a.score || a.item.en.localeCompare(b.item.en))
  return { items: scored.slice(0, limit).map((x) => x.item), parsed }
}

/**
 * احتياطي حي (Live Fallback) لو البائع كتب شارع فرعي جداً أو مجمع جديد مش في الملف المحلي
 */
export async function liveSearchGeorgiaStreetsFallback(params: {
  query: string
  cityName?: string
  defaultAreaId?: string
  signal?: AbortSignal
}): Promise<GeorgiaStreetItem[]> {
  const cleanQ = params.query.trim()
  if (cleanQ.length < 3) return []

  const searchStr = params.cityName
    ? `${cleanQ}, ${params.cityName}, Georgia`
    : `${cleanQ}, Georgia`

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=ge&limit=8&q=${encodeURIComponent(
      searchStr
    )}`
    const res = await fetch(url, {
      signal: params.signal,
      headers: { 'Accept-Language': 'en' },
    })
    if (!res.ok) return []
    const rows = await res.json()
    if (!Array.isArray(rows)) return []

    const seen = new Set<string>()
    const results: GeorgiaStreetItem[] = []

    for (const r of rows) {
      const addr = r.address || {}
      const road =
        addr.road ||
        addr.pedestrian ||
        addr.residential ||
        addr.square ||
        r.name ||
        ''
      const lat = Number(r.lat)
      const lng = Number(r.lon)
      if (!road || !Number.isFinite(lat) || !Number.isFinite(lng)) continue

      const district =
        addr.suburb || addr.neighbourhood || addr.city_district || ''
      const detectedCity =
        addr.city ||
        addr.town ||
        addr.village ||
        addr.municipality ||
        params.cityName ||
        ''
      const key = `${road.toLowerCase()}|${district.toLowerCase()}|${detectedCity.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)

      results.push({
        en: road,
        ka: '',
        ru: '',
        district,
        areaId: params.defaultAreaId || detectedCity || 'Tbilisi - Saburtalo',
        lat,
        lng,
        cityName: detectedCity,
        citySlug: detectedCity.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        isLiveFallback: true,
      })
    }
    return results
  } catch {
    return []
  }
}