/**
 * Script: Resumable & crash-proof Georgia streets fetcher from OpenStreetMap
 * Merges with lib/georgia_locations_slim.json and writes to public/data/georgia/
 *
 * Usage:
 *   node scripts/fetch-georgia-streets.mjs
 */

import fs from 'node:fs/promises'
import path from 'node:path'

const ROOT = process.cwd()
const EXISTING_SLIM_PATH = path.join(ROOT, 'lib/georgia_locations_slim.json')
const OUT_DIR = path.join(ROOT, 'public/data/georgia')
const STREETS_OUT_DIR = path.join(OUT_DIR, 'streets')

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
]

const PRIORITY_CITIES = [
  {
    slug: 'tbilisi',
    nameEn: 'Tbilisi',
    nameAr: 'تبليسي',
    nameRu: 'Тбилиси',
    nameKa: 'თბილისი',
    lat: 41.7151,
    lng: 44.8271,
    defaultAreaId: 'Tbilisi - Saburtalo',
    aliases: ['tiflis', 'tbilissi', 'تبليسي', 'تبيليسي'],
    bbox: [41.615, 44.675, 41.848, 44.995],
  },
  {
    slug: 'batumi',
    nameEn: 'Batumi',
    nameAr: 'باتومي',
    nameRu: 'Батуми',
    nameKa: 'ბათუმი',
    lat: 41.6461,
    lng: 41.6405,
    defaultAreaId: 'Batumi - New Boulevard',
    aliases: ['batum', 'باتومي', 'باطومي'],
    bbox: [41.550, 41.545, 41.715, 41.725],
  },
  {
    slug: 'bakuriani',
    nameEn: 'Bakuriani',
    nameAr: 'باكورياني',
    nameRu: 'Бакуриани',
    nameKa: 'ბაკურიანი',
    lat: 41.7501,
    lng: 43.5333,
    defaultAreaId: 'Bakuriani',
    aliases: ['bakuraini', 'bakuryani', 'باكورياني'],
    bbox: [41.718, 43.485, 41.785, 43.575],
  },
  {
    slug: 'borjomi',
    nameEn: 'Borjomi',
    nameAr: 'بورجومي',
    nameRu: 'Боржоми',
    nameKa: 'ბორჯომი',
    lat: 41.8389,
    lng: 43.3833,
    defaultAreaId: 'Borjomi',
    aliases: ['borzhomi', 'بورجومي', 'برجومي'],
    bbox: [41.805, 43.340, 41.880, 43.445],
  },
  {
    slug: 'gudauri',
    nameEn: 'Gudauri',
    nameAr: 'غودوري',
    nameRu: 'Гудаури',
    nameKa: 'გუდაური',
    lat: 42.4789,
    lng: 44.4797,
    defaultAreaId: 'Gudauri',
    aliases: ['gaudauri', 'gudari', 'غودوري', 'جوداوري', 'جودوري'],
    bbox: [42.435, 44.435, 42.515, 44.515],
  },
  {
    slug: 'mtskheta',
    nameEn: 'Mtskheta',
    nameAr: 'متسخيتا',
    nameRu: 'Мцхета',
    nameKa: 'მცხეთა',
    lat: 41.8451,
    lng: 44.7188,
    defaultAreaId: 'Mtskheta / Saguramo',
    aliases: ['mcxeta', 'mtsheta', 'saguramo', 'متسخيتا', 'مسخيتا', 'ساجورامو'],
    bbox: [41.815, 44.680, 41.905, 44.815],
  },
  {
    slug: 'kobuleti',
    nameEn: 'Kobuleti',
    nameAr: 'كوبوليتي',
    nameRu: 'Кобулети',
    nameKa: 'ქობულეთი',
    lat: 41.8214,
    lng: 41.7792,
    defaultAreaId: 'Kobuleti / Shekvetili',
    aliases: ['qobuleti', 'shekvetili', 'كوبوليتي', 'قوبوليتي'],
    bbox: [41.770, 41.740, 41.885, 41.830],
  },
  {
    slug: 'telavi',
    nameEn: 'Telavi',
    nameAr: 'تيلافي',
    nameRu: 'Телави',
    nameKa: 'თელავი',
    lat: 41.9198,
    lng: 45.4731,
    defaultAreaId: 'Kakheti - Telavi / Kvareli',
    aliases: ['telawi', 'تيلافي', 'تلافي'],
    bbox: [41.885, 45.430, 41.955, 45.520],
  },
  {
    slug: 'rustavi',
    nameEn: 'Rustavi',
    nameAr: 'روستافي',
    nameRu: 'Рустави',
    nameKa: 'რუსთავი',
    lat: 41.5495,
    lng: 44.9932,
    defaultAreaId: 'Rustavi',
    aliases: ['rustawi', 'روستافي', 'رستافي'],
    bbox: [41.500, 44.945, 41.590, 45.065],
  },
  {
    slug: 'sighnaghi',
    nameEn: 'Sighnaghi',
    nameAr: 'سيغناغي',
    nameRu: 'Сигнахи',
    nameKa: 'სიღნაღი',
    lat: 41.6181,
    lng: 45.9217,
    defaultAreaId: 'Kakheti - Telavi / Kvareli',
    aliases: ['signagi', 'signaghi', 'sighnagi', 'سيغناغي', 'سجناجي', 'سيناغي'],
    bbox: [41.595, 45.895, 41.648, 45.955],
  },
]

const KA_MAP = {
  ა: 'a', ბ: 'b', გ: 'g', დ: 'd', ე: 'e', ვ: 'v', ზ: 'z', თ: 't',
  ი: 'i', კ: 'k', ლ: 'l', მ: 'm', ნ: 'n', ო: 'o', პ: 'p', ჟ: 'zh',
  რ: 'r', ს: 's', ტ: 't', უ: 'u', ფ: 'p', ქ: 'k', ღ: 'gh', ყ: 'q',
  შ: 'sh', ჩ: 'ch', ც: 'ts', ძ: 'dz', წ: 'ts', ჭ: 'ch', ხ: 'kh', ჯ: 'j', ჰ: 'h',
}

function transliterateGeorgian(ka) {
  if (!ka) return ''
  let s = ka.trim()

  const suffixReplacements = [
    [/\s+ქუჩა$/u, ' Street'],
    [/\s+ქ\.?$/u, ' Street'],
    [/\s+გამზირი$/u, ' Avenue'],
    [/\s+გამზ\.?$/u, ' Avenue'],
    [/\s+შესახვევი$/u, ' Lane'],
    [/\s+შეს\.?$/u, ' Lane'],
    [/\s+ჩიხი$/u, ' Dead End'],
    [/\s+გასასვლელი$/u, ' Exit'],
    [/\s+მოედანი$/u, ' Square'],
    [/\s+ხეივანი$/u, ' Alley'],
    [/\s+გზატკეცილი$/u, ' Highway'],
    [/\s+სანაპირო$/u, ' Embankment'],
    [/\s+აღმართი$/u, ' Ascent'],
    [/\s+დაღმართი$/u, ' Descent'],
    [/\s+ხიდი$/u, ' Bridge'],
    [/\s+ბულვარი$/u, ' Boulevard'],
  ]

  let suffix = ''
  for (const [regex, eng] of suffixReplacements) {
    if (regex.test(s)) {
      s = s.replace(regex, '')
      suffix = eng
      break
    }
  }

  let out = ''
  for (const ch of s) {
    out += KA_MAP[ch] ?? ch
  }

  out = out
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => {
      if (/^[IVXLCDM]+$/i.test(w)) return w.toUpperCase()
      return w.charAt(0).toUpperCase() + w.slice(1)
    })
    .join(' ')

  return `${out}${suffix}`.trim()
}

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function normalizeStreetKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(street|st\.?|avenue|ave\.?|road|rd\.?|boulevard|blvd\.?|lane|ln\.?|dead[- ]end|exit|square|sq\.?|alley|highway|embankment|ქუჩა|ქ\.?|გამზირი|გამზ\.?)\b/gi, '')
    .replace(/[^a-z0-9ა-ჰа-яё]+/gi, ' ')
    .trim()
}

function distSq(lat1, lng1, lat2, lng2) {
  const dLat = lat1 - lat2
  const dLng = (lng1 - lng2) * Math.cos((lat1 * Math.PI) / 180)
  return dLat * dLat + dLng * dLng
}

const TBILISI_DISTRICT_AREA_MAP = {
  saburtalo: 'Tbilisi - Saburtalo',
  'nutsubidzis perdobi': 'Tbilisi - Saburtalo',
  'vazha-pshavelas kvartlebi': 'Tbilisi - Saburtalo',
  vedzisi: 'Tbilisi - Saburtalo',
  vashlijvari: 'Tbilisi - Saburtalo',
  vake: 'Tbilisi - Vake',
  bagebi: 'Tbilisi - Vake',
  'kus tba': 'Tbilisi - Vake',
  vera: 'Tbilisi - Vera',
  mtatsminda: 'Tbilisi - Mtatsminda',
  'dzveli tbilisi': 'Tbilisi - Old Tbilisi',
  sololaki: 'Tbilisi - Old Tbilisi',
  ortachala: 'Tbilisi - Ortachala',
  krtsanisi: 'Tbilisi - Krtsanisi',
  isani: 'Tbilisi - Isani',
  avlabari: 'Tbilisi - Avlabari',
  elia: 'Tbilisi - Avlabari',
  vazisubani: 'Tbilisi - Isani',
  navtlughi: 'Tbilisi - Isani',
  samgori: 'Tbilisi - Samgori',
  'moskovis ave.': 'Tbilisi - Samgori',
  varketili: 'Tbilisi - Varketili',
  'mesame masivi': 'Tbilisi - Varketili',
  'didi dighomi': 'Tbilisi - Didi Digomi',
  'sop. dighomi': 'Tbilisi - Didi Digomi',
  'dighmis masivi': 'Tbilisi - Digomi Massive',
  'dighomi 1-9': 'Tbilisi - Digomi Massive',
  didube: 'Tbilisi - Didube',
  chughureti: 'Tbilisi - Chugureti / Marjanishvili',
  kukia: 'Tbilisi - Chugureti / Marjanishvili',
  'svanetis ubani': 'Tbilisi - Chugureti / Marjanishvili',
  nadzaladevi: 'Tbilisi - Nadzaladevi',
  sanzona: 'Tbilisi - Nadzaladevi',
  lotkini: 'Tbilisi - Nadzaladevi',
  gldani: 'Tbilisi - Gldani',
  gldanula: 'Tbilisi - Gldani',
  mukhiani: 'Tbilisi - Gldani',
  temka: 'Tbilisi - Gldani',
  avchala: 'Tbilisi - Gldani',
  lisi: 'Tbilisi - Lisi Lake',
  'lisis tba': 'Tbilisi - Lisi Lake',
  'tbilisis zghva': 'Tbilisi - Tbilisi Sea',
  zghvisubani: 'Tbilisi - Tbilisi Sea',
}

function resolveAreaId(citySlug, cityDefaultAreaId, districtName) {
  if (!districtName) return cityDefaultAreaId
  const key = districtName.toLowerCase().trim()
  if (citySlug === 'tbilisi' && TBILISI_DISTRICT_AREA_MAP[key]) {
    return TBILISI_DISTRICT_AREA_MAP[key]
  }
  if (citySlug === 'batumi') {
    if (key.includes('new')) return 'Batumi - New Boulevard'
    if (key.includes('hero') || key.includes('gmir')) return 'Batumi - Alley of Heroes'
    if (key.includes('old')) return 'Batumi - Old Boulevard / Center'
    if (key.includes('rustaveli')) return 'Batumi - Rustaveli Avenue'
    if (key.includes('khimshiashvili')) return 'Batumi - Khimshiashvili'
    if (key.includes('bagrationi')) return 'Batumi - Bagrationi'
    if (key.includes('airport')) return 'Batumi - Airport District'
    if (key.includes('gonio') || key.includes('kvariati')) return 'Batumi - Gonio / Kvariati'
    if (key.includes('makhinjauri')) return 'Batumi - Makhinjauri'
    if (key.includes('chakvi')) return 'Batumi - Chakvi / Green Cape'
    return 'Batumi - New Boulevard'
  }
  return cityDefaultAreaId
}

async function queryOverpass(bbox, cityName) {
  const [s, w, n, e] = bbox
  // استعلام أخف 3 مرات عشان السيرفرات العامة ما تديش 502/504
  const query = `[out:json][timeout:60];way["highway"]["name"](${s},${w},${n},${e});out tags center;`

  for (let attempt = 0; attempt < OVERPASS_MIRRORS.length * 2; attempt++) {
    const endpoint = OVERPASS_MIRRORS[attempt % OVERPASS_MIRRORS.length]
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 35000)

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': 'DualDealzGeorgiaStreetsBuilder/2.0',
        },
        body: `data=${encodeURIComponent(query)}`,
      })
      clearTimeout(timer)

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`)
      }
      const json = await res.json()
      return { ok: true, elements: json.elements || [] }
    } catch (err) {
      clearTimeout(timer)
      const waitMs = Math.min(4000 + attempt * 2000, 14000)
      console.warn(
        `  [retry ${attempt + 1}] ${cityName} on ${new URL(endpoint).hostname} (${err.message}) -> waiting ${waitMs / 1000}s...`
      )
      await new Promise((r) => setTimeout(r, waitMs))
    }
  }

  return { ok: false, elements: [] }
}

function findNearestDistrict(lat, lng, districtCentroids) {
  if (!districtCentroids.length || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return ''
  }
  let best = districtCentroids[0]
  let bestD = Infinity
  for (const d of districtCentroids) {
    const d2 = distSq(lat, lng, d.lat, d.lng)
    if (d2 < bestD) {
      bestD = d2
      best = d
    }
  }
  return best?.name || ''
}

async function main() {
  await fs.mkdir(STREETS_OUT_DIR, { recursive: true })

  let slimDb = { cities: {} }
  try {
    const raw = await fs.readFile(EXISTING_SLIM_PATH, 'utf8')
    slimDb = JSON.parse(raw)
    console.log(`✔ Loaded existing database: ${EXISTING_SLIM_PATH}`)
  } catch {
    console.warn(`Warning: could not read ${EXISTING_SLIM_PATH}, continuing with OSM only.`)
  }

  const priorityMap = new Map(PRIORITY_CITIES.map((c) => [c.slug, c]))
  const allCitiesSummary = []
  const auditRows = []

  for (const pCity of PRIORITY_CITIES) {
    const cityOutPath = path.join(STREETS_OUT_DIR, `${pCity.slug}.json`)

    // لو المدينة اتسحبت قبل كده بنجاح ومفيش عليها needsRetry، نعدّيها فوراً
    try {
      const existingRaw = await fs.readFile(cityOutPath, 'utf8')
      const parsed = JSON.parse(existingRaw)
      if (
        Array.isArray(parsed?.streets) &&
        parsed.streets.length > 0 &&
        !parsed.needsRetry
      ) {
        console.log(
          `\n✔ Skipping ${pCity.nameEn} (already saved: ${parsed.streets.length} streets)`
        )
        allCitiesSummary.push({
          slug: pCity.slug,
          nameEn: pCity.nameEn,
          nameAr: pCity.nameAr,
          nameRu: pCity.nameRu,
          nameKa: pCity.nameKa,
          lat: pCity.lat,
          lng: pCity.lng,
          defaultAreaId: pCity.defaultAreaId,
          isPriority: true,
          streetCount: parsed.streets.length,
          aliases: pCity.aliases,
        })
        auditRows.push({
          city: pCity.nameEn,
          count: parsed.streets.length,
          note: 'cached',
        })
        continue
      }
    } catch {
      // الملف غير موجود بعد -> نكمل السحب
    }

    console.log(`\nFetching complete OSM streets for ${pCity.nameEn}...`)
    const existingCity = slimDb.cities?.[pCity.slug] || {}
    const districtCentroids = Object.entries(existingCity.districts || {})
      .map(([dName, dVal]) => ({
        name: dName,
        lat: Number(dVal?.lat),
        lng: Number(dVal?.lng),
      }))
      .filter((d) => Number.isFinite(d.lat) && Number.isFinite(d.lng))

    const streetBucket = new Map()

    for (const [dName, dVal] of Object.entries(existingCity.districts || {})) {
      const dLat = Number(dVal?.lat) || pCity.lat
      const dLng = Number(dVal?.lng) || pCity.lng
      for (const st of dVal?.streets || []) {
        const en = String(st.en || '').trim()
        const ka = String(st.ka || '').trim()
        if (!en && !ka) continue
        const key = `${normalizeStreetKey(en || ka)}|${dName.toLowerCase()}`
        if (!streetBucket.has(key)) {
          streetBucket.set(key, {
            en: en || transliterateGeorgian(ka),
            ka,
            ru: '',
            district: dName,
            areaId: resolveAreaId(pCity.slug, pCity.defaultAreaId, dName),
            lat: Number(dLat.toFixed(5)),
            lng: Number(dLng.toFixed(5)),
          })
        }
      }
    }

    const osmRes = await queryOverpass(pCity.bbox, pCity.nameEn)
    if (osmRes.ok) {
      console.log(`  ✔ OSM ways returned: ${osmRes.elements.length}`)
    } else {
      console.warn(
        `  ⚠ OSM temporarily busy for ${pCity.nameEn} — keeping local streets for now (re-run script later to fetch OSM).`
      )
    }

    const osmGrouped = new Map()
    for (const el of osmRes.elements) {
      const tags = el.tags || {}
      const rawName = (tags.name || '').trim()
      const nameEn = (tags['name:en'] || tags['int_name'] || '').trim()
      const nameKa = (tags['name:ka'] || (/[ა-ჰ]/.test(rawName) ? rawName : '')).trim()
      const nameRu = (tags['name:ru'] || '').trim()

      let finalEn = nameEn
      if (!finalEn && /[a-zA-Z]/.test(rawName) && !/[ა-ჰ]/.test(rawName)) {
        finalEn = rawName
      }
      if (!finalEn && nameKa) {
        finalEn = transliterateGeorgian(nameKa)
      }
      if (!finalEn) continue

      const lat = Number(el.center?.lat)
      const lng = Number(el.center?.lon)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue

      const district = findNearestDistrict(lat, lng, districtCentroids)
      const normKey = `${normalizeStreetKey(finalEn)}|${district.toLowerCase()}`

      if (!osmGrouped.has(normKey)) {
        osmGrouped.set(normKey, {
          en: finalEn,
          ka: nameKa,
          ru: nameRu,
          district,
          areaId: resolveAreaId(pCity.slug, pCity.defaultAreaId, district),
          latSum: lat,
          lngSum: lng,
          count: 1,
        })
      } else {
        const cur = osmGrouped.get(normKey)
        cur.latSum += lat
        cur.lngSum += lng
        cur.count += 1
        if (!cur.ka && nameKa) cur.ka = nameKa
        if (!cur.ru && nameRu) cur.ru = nameRu
        if (finalEn.length > cur.en.length && !finalEn.includes('(')) {
          cur.en = finalEn
        }
      }
    }

    for (const [k, v] of osmGrouped.entries()) {
      streetBucket.set(k, {
        en: v.en,
        ka: v.ka,
        ru: v.ru,
        district: v.district,
        areaId: v.areaId,
        lat: Number((v.latSum / v.count).toFixed(5)),
        lng: Number((v.lngSum / v.count).toFixed(5)),
      })
    }

    const finalStreets = Array.from(streetBucket.values()).sort((a, b) =>
      a.en.localeCompare(b.en, 'en')
    )

    await fs.writeFile(
      cityOutPath,
      JSON.stringify({
        city: pCity.slug,
        nameEn: pCity.nameEn,
        updatedAt: new Date().toISOString().slice(0, 10),
        needsRetry: !osmRes.ok,
        total: finalStreets.length,
        streets: finalStreets,
      }),
      'utf8'
    )

    allCitiesSummary.push({
      slug: pCity.slug,
      nameEn: pCity.nameEn,
      nameAr: pCity.nameAr,
      nameRu: pCity.nameRu,
      nameKa: pCity.nameKa,
      lat: pCity.lat,
      lng: pCity.lng,
      defaultAreaId: pCity.defaultAreaId,
      isPriority: true,
      streetCount: finalStreets.length,
      aliases: pCity.aliases,
    })

    auditRows.push({
      city: pCity.nameEn,
      count: finalStreets.length,
      note: osmRes.ok ? 'OSM ok' : 'local fallback (needsRetry)',
    })

    // استراحة 3.5 ثواني بين المدن عشان Overpass ما يعملش بلوك مؤقت
    await new Promise((r) => setTimeout(r, 3500))
  }

  // استكمال باقي مدن جورجيا من lib/georgia_locations_slim.json
  const otherCities = []
  for (const [cityKey, cityObj] of Object.entries(slimDb.cities || {})) {
    const slug = slugify(cityKey)
    if (priorityMap.has(slug)) continue

    const nameEn = String(cityObj?.nameEn || cityKey).trim()
    const nameKa = String(cityObj?.nameKa || '').trim()
    const lat = Number(cityObj?.lat) || 41.7151
    const lng = Number(cityObj?.lng) || 44.8271

    const streetMap = new Map()
    for (const [dName, dVal] of Object.entries(cityObj?.districts || {})) {
      const dLat = Number(dVal?.lat) || lat
      const dLng = Number(dVal?.lng) || lng
      for (const st of dVal?.streets || []) {
        const en = String(st.en || '').trim() || transliterateGeorgian(st.ka || '')
        const ka = String(st.ka || '').trim()
        if (!en) continue
        const key = normalizeStreetKey(en)
        if (!streetMap.has(key)) {
          streetMap.set(key, {
            en,
            ka,
            ru: '',
            district: dName === nameEn ? '' : dName,
            areaId: nameEn,
            lat: Number(dLat.toFixed(5)),
            lng: Number(dLng.toFixed(5)),
          })
        }
      }
    }

    const streets = Array.from(streetMap.values()).sort((a, b) =>
      a.en.localeCompare(b.en, 'en')
    )

    if (streets.length > 0) {
      await fs.writeFile(
        path.join(STREETS_OUT_DIR, `${slug}.json`),
        JSON.stringify({
          city: slug,
          nameEn,
          updatedAt: new Date().toISOString().slice(0, 10),
          total: streets.length,
          streets,
        }),
        'utf8'
      )
    }

    otherCities.push({
      slug,
      nameEn,
      nameAr: nameEn,
      nameRu: nameEn,
      nameKa,
      lat,
      lng,
      defaultAreaId: nameEn,
      isPriority: false,
      streetCount: streets.length,
      aliases: [],
    })
  }

  otherCities.sort((a, b) => a.nameEn.localeCompare(b.nameEn, 'en'))

  const finalCitiesIndex = {
    updatedAt: new Date().toISOString().slice(0, 10),
    totalCities: allCitiesSummary.length + otherCities.length,
    cities: [...allCitiesSummary, ...otherCities],
  }

  await fs.writeFile(
    path.join(OUT_DIR, 'cities.json'),
    JSON.stringify(finalCitiesIndex),
    'utf8'
  )

  console.log('\n================================================')
  console.log('PRIORITY CITIES STREET COVERAGE REPORT')
  console.log('================================================')
  for (const row of auditRows) {
    console.log(
      `  ✔ ${row.city.padEnd(14)} -> ${String(row.count).padEnd(5)} streets (${row.note})`
    )
  }

  try {
    const tbilisiData = JSON.parse(
      await fs.readFile(path.join(STREETS_OUT_DIR, 'tbilisi.json'), 'utf8')
    )
    const asatianiMatches = tbilisiData.streets.filter((s) =>
      s.en.toLowerCase().includes('asatiani')
    )
    console.log('\nAudit check for "Mikheil Asatiani":')
    console.log(
      asatianiMatches.length > 0
        ? `  ✔ FOUND (${asatianiMatches.length}): ${asatianiMatches
            .map((m) => `${m.en} (${m.district || 'no-district'})`)
            .join(' | ')}`
        : '  ✖ NOT FOUND'
    )
  } catch {}

  console.log(`\nTotal cities indexed: ${finalCitiesIndex.totalCities}`)
  console.log(`Output written to: ${OUT_DIR}`)
}

main().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})