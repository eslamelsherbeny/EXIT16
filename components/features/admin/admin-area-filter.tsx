"use client"

import { useMemo } from "react"
import { ChevronDown, MapPin } from "lucide-react"
import {
  GEORGIA_REGION_DISTRICTS,
  type GeorgiaRegionCode,
} from "@/lib/geo/data/districts"
import { useTranslation, type LocaleCode } from "@/lib/i18n/provider"

type ResolvedAreaInfo = {
  regionCode: GeorgiaRegionCode
  districtId: string | null
}

type CanonicalCityMatcher = {
  key: string
  aliases: string[]
}

const KNOWN_GEORGIA_CITY_MATCHERS: CanonicalCityMatcher[] = [
  {
    key: "tbilisi",
    aliases: ["tbilisi", "تبليسي", "تبيليسي", "тбилиси", "თბილისი"],
  },
  {
    key: "batumi",
    aliases: ["batumi", "باتومي", "باطومي", "батуми", "ბათუმი"],
  },
  {
    key: "kutaisi",
    aliases: ["kutaisi", "كوتايسي", "кутаиси", "ქუთაისი"],
  },
  {
    key: "rustavi",
    aliases: ["rustavi", "روستافي", "рустави", "რუსთავი"],
  },
  {
    key: "gudauri",
    aliases: ["gudauri", "غودوري", "جوداوري", "гудаури", "გუდაური"],
  },
  {
    key: "bakuriani",
    aliases: ["bakuriani", "باكورياني", "бакуриани", "ბაკურიანი"],
  },
  {
    key: "borjomi",
    aliases: ["borjomi", "بورجومي", "боржоми", "ბორჯომი"],
  },
  {
    key: "kobuleti",
    aliases: [
      "kobuleti",
      "shekvetili",
      "كوبوليتي",
      "شيكفيتيلي",
      "кобулети",
      "ქობულეთი",
    ],
  },
  {
    key: "telavi",
    aliases: ["telavi", "kakheti", "kvareli", "تيلافي", "كاخيتي", "телави", "თელავი"],
  },
  {
    key: "mtskheta",
    aliases: ["mtskheta", "saguramo", "متسخيتا", "ساجورامو", "мцхета", "მცხეთა"],
  },
  {
    key: "gori",
    aliases: ["gori", "غوري", "гори", "გორი"],
  },
  {
    key: "poti",
    aliases: ["poti", "بوتي", "поти", "ფოთი"],
  },
  {
    key: "zugdidi",
    aliases: ["zugdidi", "زوغديدي", "зугдиди", "ზუგდიდი"],
  },
  {
    key: "sighnaghi",
    aliases: ["sighnaghi", "signagi", "سيغناغي", "сигнахи", "სიღნაღი"],
  },
]

const CITY_EXACT_REGION_MAP: Record<string, GeorgiaRegionCode> = {
  tbilisi: "tbilisi_metro",
  "تبليسي": "tbilisi_metro",
  "تبيليسي": "tbilisi_metro",
  тбилиси: "tbilisi_metro",
  თბილისი: "tbilisi_metro",
  batumi: "batumi_adjara",
  "باتومي": "batumi_adjara",
  "باطومي": "batumi_adjara",
  батуми: "batumi_adjara",
  ბათუმი: "batumi_adjara",
  kutaisi: "kutaisi_imereti",
  "كوتايسي": "kutaisi_imereti",
  кутаиси: "kutaisi_imereti",
  ქუთაისი: "kutaisi_imereti",
  kakheti: "kakheti_region",
  "كاخيتي": "kakheti_region",
  кахетия: "kakheti_region",
  კახეთი: "kakheti_region",
}

function cleanRawAreaString(raw?: string | null): string {
  if (!raw) return ""
  return String(raw)
    .replace(/🎯/g, "")
    .replace(/\(U-[^)]+\)/gi, "")
    .trim()
}

function getCityDisplayLabel(
  cityKey: string,
  cityLabels?: Record<string, string>
): string {
  if (cityLabels?.[cityKey]) return cityLabels[cityKey]
  return cityKey ? cityKey.charAt(0).toUpperCase() + cityKey.slice(1) : ""
}

function resolveCanonicalCity(
  raw?: string | null,
  cityLabels?: Record<string, string>
): { key: string; label: string } | null {
  const cleaned = cleanRawAreaString(raw)
  if (!cleaned) return null
  const lower = cleaned.toLowerCase()

  const primaryPart = lower.split(/\s*[-–—,\/]\s*/)[0].trim()
  for (const city of KNOWN_GEORGIA_CITY_MATCHERS) {
    if (
      city.aliases.some(
        (alias) =>
          lower === alias ||
          primaryPart === alias ||
          lower.includes(alias)
      )
    ) {
      return {
        key: city.key,
        label: getCityDisplayLabel(city.key, cityLabels),
      }
    }
  }

  for (const node of GEORGIA_REGION_DISTRICTS) {
    if (
      node.id.toLowerCase() === lower ||
      node.keywords.some((kw) => lower.includes(kw.toLowerCase()))
    ) {
      if (node.regionCode === "tbilisi_metro") {
        return {
          key: "tbilisi",
          label: getCityDisplayLabel("tbilisi", cityLabels),
        }
      }
      if (node.regionCode === "batumi_adjara") {
        return {
          key: "batumi",
          label: getCityDisplayLabel("batumi", cityLabels),
        }
      }
      if (node.regionCode === "kutaisi_imereti") {
        return {
          key: "kutaisi",
          label: getCityDisplayLabel("kutaisi", cityLabels),
        }
      }
    }
  }

  const displayFallback = cleaned.split(/\s*[-–—,]\s*/)[0].trim()
  if (!displayFallback) return null
  return {
    key: displayFallback.toLowerCase(),
    label: displayFallback,
  }
}

function resolveAreaInfo(raw?: string | null): ResolvedAreaInfo | null {
  const clean = cleanRawAreaString(raw).toLowerCase()
  if (!clean) return null

  const exactCityRegion = CITY_EXACT_REGION_MAP[clean]
  if (exactCityRegion) {
    return { regionCode: exactCityRegion, districtId: null }
  }

  for (const node of GEORGIA_REGION_DISTRICTS) {
    if (
      node.id.toLowerCase() === clean ||
      node.labels.ar.toLowerCase() === clean ||
      node.labels.en.toLowerCase() === clean ||
      node.labels.ru.toLowerCase() === clean ||
      node.labels.ka.toLowerCase() === clean
    ) {
      return {
        regionCode: node.regionCode,
        districtId: node.isCityWide ? null : node.id,
      }
    }
  }

  for (const node of GEORGIA_REGION_DISTRICTS) {
    if (node.keywords.some((kw) => clean.includes(kw.toLowerCase()))) {
      return {
        regionCode: node.regionCode,
        districtId: node.isCityWide ? null : node.id,
      }
    }
  }

  if (
    clean.includes("tbilisi") ||
    clean.includes("تبليسي") ||
    clean.includes("تبيليسي") ||
    clean.includes("тбилиси") ||
    clean.includes("თბილისი")
  ) {
    return { regionCode: "tbilisi_metro", districtId: null }
  }
  if (
    clean.includes("batumi") ||
    clean.includes("باتومي") ||
    clean.includes("باطومي") ||
    clean.includes("батуми") ||
    clean.includes("ბათუმი")
  ) {
    return { regionCode: "batumi_adjara", districtId: null }
  }
  if (
    clean.includes("kutaisi") ||
    clean.includes("كوتايسي") ||
    clean.includes("кутаиси") ||
    clean.includes("ქუთაისი")
  ) {
    return { regionCode: "kutaisi_imereti", districtId: null }
  }
  if (
    clean.includes("gudauri") ||
    clean.includes("bakuriani") ||
    clean.includes("borjomi") ||
    clean.includes("غودوري") ||
    clean.includes("باكورياني") ||
    clean.includes("بورجومي") ||
    clean.includes("гудаури") ||
    clean.includes("бакуриани") ||
    clean.includes("боржоми") ||
    clean.includes("გუდაური") ||
    clean.includes("ბაკურიანი") ||
    clean.includes("ბორჯომი")
  ) {
    return { regionCode: "mountain_resorts", districtId: null }
  }
  if (
    clean.includes("kakheti") ||
    clean.includes("telavi") ||
    clean.includes("kvareli") ||
    clean.includes("كاخيتي") ||
    clean.includes("تيلافي") ||
    clean.includes("кахетия") ||
    clean.includes("კახეთი")
  ) {
    return { regionCode: "kakheti_region", districtId: null }
  }

  return null
}

function getLocalizedRegionTitle(
  regionCode: GeorgiaRegionCode,
  locale: LocaleCode,
  cityGroupTitles: Record<string, string>
): string {
  if (regionCode === "tbilisi_metro") {
    return cityGroupTitles.tbilisi || "Tbilisi"
  }
  if (regionCode === "batumi_adjara") {
    return cityGroupTitles.batumi || "Batumi"
  }
  if (regionCode === "kutaisi_imereti") {
    return (
      cityGroupTitles.kutaisi ||
      GEORGIA_REGION_DISTRICTS.find(
        (d) => d.regionCode === regionCode && d.isCityWide
      )?.labels[locale] ||
      "Kutaisi"
    )
  }
  if (regionCode === "mountain_resorts") {
    return cityGroupTitles.resorts || "Resorts"
  }

  const cityNode =
    GEORGIA_REGION_DISTRICTS.find(
      (d) => d.regionCode === regionCode && d.isCityWide
    ) || GEORGIA_REGION_DISTRICTS.find((d) => d.regionCode === regionCode)

  return (
    cityNode?.labels[locale] ||
    cityGroupTitles.resorts ||
    String(regionCode)
  )
}

export function matchesAdminAreaSelection(
  rawAreas: Array<string | null | undefined>,
  selectedFilter: string
): boolean {
  if (!selectedFilter || selectedFilter === "ALL") return true

  if (selectedFilter.startsWith("CITY:")) {
    const targetCityKey = selectedFilter.slice("CITY:".length).toLowerCase()
    return rawAreas.some((a) => {
      const city = resolveCanonicalCity(a)
      return city?.key === targetCityKey
    })
  }

  const resolved = rawAreas
    .map((a) => resolveAreaInfo(a))
    .filter((n): n is ResolvedAreaInfo => Boolean(n))

  if (selectedFilter.startsWith("REGION:")) {
    const targetRegion = selectedFilter.slice("REGION:".length)
    return resolved.some((n) => n.regionCode === targetRegion)
  }

  return resolved.some((n) => n.districtId === selectedFilter)
}

export function AdminAreaFilter({
  value,
  onChange,
  itemsAreas,
  citiesOnly = false,
}: {
  value: string
  onChange: (next: string) => void
  itemsAreas: Array<Array<string | null | undefined>>
  citiesOnly?: boolean
}) {
  const { t: dict, locale } = useTranslation()
  const af = ((dict.admin as Record<string, any>)?.areaFilter ||
    {}) as Record<string, any>
  const cityLabels = (af.cities || {}) as Record<string, string>
  const cityGroupTitles = ((dict.sell as Record<string, any>)?.optionsData
    ?.cityGroupTitles || {}) as Record<string, string>

  const { cityOptions, districtOptions, totalCount } = useMemo(() => {
    if (citiesOnly) {
      const cityCounts = new Map<string, { label: string; count: number }>()

      for (const areaList of itemsAreas) {
        const seenCities = new Set<string>()
        for (const raw of areaList) {
          const resolved = resolveCanonicalCity(raw, cityLabels)
          if (!resolved || seenCities.has(resolved.key)) continue
          seenCities.add(resolved.key)
          const prev = cityCounts.get(resolved.key)
          cityCounts.set(resolved.key, {
            label: prev?.label || resolved.label,
            count: (prev?.count || 0) + 1,
          })
        }
      }

      if (value.startsWith("CITY:")) {
        const selectedKey = value.slice("CITY:".length).toLowerCase()
        if (!cityCounts.has(selectedKey)) {
          cityCounts.set(selectedKey, {
            label: getCityDisplayLabel(selectedKey, cityLabels),
            count: 0,
          })
        }
      }

      const cities = Array.from(cityCounts.entries())
        .map(([key, info]) => ({
          value: `CITY:${key}`,
          label: info.label,
          count: info.count,
        }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))

      return {
        cityOptions: cities,
        districtOptions: [] as Array<{
          value: string
          label: string
          count: number
        }>,
        totalCount: itemsAreas.length,
      }
    }

    const regionCounts = new Map<GeorgiaRegionCode, number>()
    const districtCounts = new Map<string, number>()

    for (const areaList of itemsAreas) {
      const seenRegions = new Set<GeorgiaRegionCode>()
      const seenDistricts = new Set<string>()

      for (const raw of areaList) {
        const info = resolveAreaInfo(raw)
        if (!info) continue

        if (!seenRegions.has(info.regionCode)) {
          seenRegions.add(info.regionCode)
          regionCounts.set(
            info.regionCode,
            (regionCounts.get(info.regionCode) || 0) + 1
          )
        }

        if (info.districtId && !seenDistricts.has(info.districtId)) {
          seenDistricts.add(info.districtId)
          districtCounts.set(
            info.districtId,
            (districtCounts.get(info.districtId) || 0) + 1
          )
        }
      }
    }

    if (value.startsWith("REGION:")) {
      const selectedRegion = value.slice("REGION:".length) as GeorgiaRegionCode
      if (!regionCounts.has(selectedRegion)) {
        regionCounts.set(selectedRegion, 0)
      }
    }

    const cities = Array.from(regionCounts.entries())
      .map(([regionCode, count]) => ({
        value: `REGION:${regionCode}`,
        label: getLocalizedRegionTitle(regionCode, locale, cityGroupTitles),
        count,
      }))
      .sort((a, b) => b.count - a.count)

    const districts = Array.from(districtCounts.entries())
      .map(([districtId, count]) => {
        const node = GEORGIA_REGION_DISTRICTS.find((d) => d.id === districtId)
        return {
          value: districtId,
          label: node?.labels[locale] || districtId,
          count,
        }
      })
      .sort((a, b) => b.count - a.count)

    return {
      cityOptions: cities,
      districtOptions: districts,
      totalCount: itemsAreas.length,
    }
  }, [itemsAreas, locale, cityLabels, cityGroupTitles, citiesOnly, value])

  const allLabel = citiesOnly
    ? af.allCitiesOption || af.allLocationsOption
    : af.allLocationsOption

  return (
    <div className="relative w-full shrink-0 sm:w-auto sm:min-w-[205px]">
      <MapPin className="pointer-events-none absolute top-1/2 start-3 size-3.5 -translate-y-1/2 text-[#007a5a]" />
      <select
        aria-label={af.ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`h-9.5 w-full cursor-pointer appearance-none rounded-xl border ps-9 pe-8 text-xs font-extrabold transition focus:border-[#007a5a] focus:outline-none ${
          value !== "ALL"
            ? "border-[#007a5a] bg-[#eaf8f2] text-[#007a5a]"
            : "border-slate-200 bg-slate-50/60 text-[#0f1d40] hover:bg-white"
        }`}
      >
        <option value="ALL">
          {allLabel} ({totalCount})
        </option>

        {citiesOnly ? (
          cityOptions.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label} ({c.count})
            </option>
          ))
        ) : (
          <>
            {cityOptions.length > 0 && (
              <optgroup label={af.citiesGroupLabel}>
                {cityOptions.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label} — {af.wholeCitySuffix} ({c.count})
                  </option>
                ))}
              </optgroup>
            )}

            {districtOptions.length > 0 && (
              <optgroup label={af.districtsGroupLabel}>
                {districtOptions.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label} ({d.count})
                  </option>
                ))}
              </optgroup>
            )}
          </>
        )}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 end-2.5 size-3.5 -translate-y-1/2 text-slate-400" />
    </div>
  )
}