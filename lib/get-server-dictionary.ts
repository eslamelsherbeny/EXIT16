import { cookies, headers } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import {
  applyDynamicSiteSettingsToDict,
  DICTIONARIES,
  getCurrencySymbol,
  normalizeLocale,
  type CountryCode,
  type Dictionary,
  type LocaleCode,
} from './i18n-config'
import {
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from './session-security'
import { DEFAULT_FALLBACK_LOCALE, parseStoredLocale } from './user-locale'

export type GlobalSiteSettings = {
  siteName: string
  whatsappNumber: string
  supportEmail: string
  buyerCommission: string
  developerPenaltyMin?: string
  developerPenaltyMax?: string
  vipPlusDailyGel?: string
  superVipDailyGel?: string
  fbPixelId?: string
  gaMeasurementId?: string
  gtmId?: string
  facebookUrl?: string
  instagramUrl?: string
  telegramUrl?: string
  tiktokUrl?: string
  youtubeUrl?: string
  showFacebook?: boolean
  showInstagram?: boolean
  showWhatsapp?: boolean
  showTelegram?: boolean
  showTiktok?: boolean
  showYoutube?: boolean
  promo7Price: string
  promo14Price: string
  promo30Price: string
  promo_RU_7: string
  promo_RU_14: string
  promo_RU_30: string
  promo_GE_7: string
  promo_GE_14: string
  promo_GE_30: string
  promo_AE_7: string
  promo_AE_14: string
  promo_AE_30: string
  maintenanceMode: boolean
  allowNewSells: boolean
  allowNewBuys: boolean
  emailNotifications: boolean
}

export const DEFAULT_SITE_SETTINGS: GlobalSiteSettings = {
  siteName: 'DualDealz',
  whatsappNumber: '+201018595959',
  supportEmail: 'info@dualdealz.com',
  buyerCommission: '3',
  developerPenaltyMin: '10',
  developerPenaltyMax: '15',
  vipPlusDailyGel: '5',
  superVipDailyGel: '10',
  facebookUrl: '',
  instagramUrl: '',
  telegramUrl: '',
  tiktokUrl: '',
  youtubeUrl: '',
  showFacebook: false,
  showInstagram: false,
  showWhatsapp: true,
  showTelegram: false,
  showTiktok: false,
  showYoutube: false,
  promo7Price: '29',
  promo14Price: '49',
  promo30Price: '69',
  promo_RU_7: '2500',
  promo_RU_14: '4200',
  promo_RU_30: '5900',
  promo_GE_7: '29',
  promo_GE_14: '49',
  promo_GE_30: '69',
  promo_AE_7: '99',
  promo_AE_14: '179',
  promo_AE_30: '249',
  maintenanceMode: false,
  allowNewSells: true,
  allowNewBuys: true,
  emailNotifications: true,
}

export function getI18nForLocale(
  targetLocale?: string | null,
  siteSettings?: Partial<GlobalSiteSettings> | null
) {
  const locale: LocaleCode =
    parseStoredLocale(targetLocale) || DEFAULT_FALLBACK_LOCALE
  const dir = locale === 'ar' ? ('rtl' as const) : ('ltr' as const)
  const baseDict = DICTIONARIES[locale] || DICTIONARIES.en
  const dict = siteSettings
    ? applyDynamicSiteSettingsToDict(baseDict, siteSettings)
    : baseDict

  return {
    locale,
    dir,
    isRtl: dir === 'rtl',
    dict,
  }
}

async function resolveSmartServerLocale(): Promise<LocaleCode> {
  const cookieStore = await cookies()
  const savedCookieLocale = cookieStore.get('locale')?.value

  if (savedCookieLocale) {
    return normalizeLocale(savedCookieLocale)
  }

  try {
    const headerStore = await headers()
    const acceptLang = (headerStore.get('accept-language') || '').toLowerCase()
    const primaryTag = acceptLang.split(',')[0]?.trim() || ''

    if (primaryTag.startsWith('ar')) return 'ar'
    if (primaryTag.startsWith('ru')) return 'ru'
    if (primaryTag.startsWith('ka')) return 'ka'
    if (primaryTag.startsWith('en')) return 'en'

    if (acceptLang.includes('ar')) return 'ar'
    if (acceptLang.includes('ru')) return 'ru'
    if (acceptLang.includes('ka')) return 'ka'

    return 'en'
  } catch {
    return 'en'
  }
}

export async function getServerDictionary(
  localeOverride?: string
): Promise<Dictionary> {
  if (localeOverride) {
    const clean = normalizeLocale(localeOverride)
    return DICTIONARIES[clean] || DICTIONARIES.en
  }
  const locale = await resolveSmartServerLocale()
  return DICTIONARIES[locale] || DICTIONARIES.en
}

export async function getServerI18n() {
  const cookieStore = await cookies()
  const locale = await resolveSmartServerLocale()
  const country: CountryCode = 'GE'
  const dir = locale === 'ar' ? ('rtl' as const) : ('ltr' as const)

  const baseDict = DICTIONARIES[locale] || DICTIONARIES.en
  const currency = getCurrencySymbol(country, locale)

  let siteSettings: GlobalSiteSettings = { ...DEFAULT_SITE_SETTINGS }
  const rawSession = cookieStore.get('user_session')?.value
  const candidateUserId = extractUserIdFromCookie(rawSession)

  let isLoggedIn = false
  let isStaff = false

  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

    if (supabaseUrl && supabaseKey) {
      const supabase = createServerClient(supabaseUrl, supabaseKey, {
        cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
      })

      const [dbRow, sysRow] = await Promise.all([
        (async (): Promise<Record<string, any> | null> => {
          try {
            const { data } = await supabase
              .from('site_settings')
              .select('*')
              .eq('id', 'global')
              .maybeSingle()
            return (data as Record<string, any>) || null
          } catch {
            return null
          }
        })(),
        (async (): Promise<{
          message?: string | null
          created_at?: string | null
        } | null> => {
          try {
            const { data } = await supabase
              .from('notifications')
              .select('message, created_at')
              .eq('type', 'system')
              .eq('title', '__GLOBAL_SITE_CONFIG__')
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle()
            return data?.message ? data : null
          } catch {
            return null
          }
        })(),
      ])

      let sysParsed: Record<string, any> | null = null
      if (sysRow?.message) {
        try {
          sysParsed = JSON.parse(sysRow.message)
        } catch {}
      }

      const dbTime = dbRow?.updated_at
        ? Date.parse(String(dbRow.updated_at)) || 0
        : 0
      const sysTime = sysRow?.created_at
        ? Date.parse(String(sysRow.created_at)) || 0
        : 0

      // الدمج الذكي: يأخذ الأحدث بين site_settings و __GLOBAL_SITE_CONFIG__ مع الحفاظ على الحقول الإضافية
      const mergedRaw: Record<string, any> =
        sysParsed && (!dbRow || sysTime >= dbTime)
          ? { ...(dbRow || {}), ...sysParsed }
          : { ...(sysParsed || {}), ...(dbRow || {}) }

      if (Object.keys(mergedRaw).length > 0) {
        siteSettings = {
          ...siteSettings,
          ...mergedRaw,
          facebookUrl: String(mergedRaw.facebookUrl || '').trim(),
          instagramUrl: String(mergedRaw.instagramUrl || '').trim(),
          telegramUrl: String(mergedRaw.telegramUrl || '').trim(),
          tiktokUrl: String(mergedRaw.tiktokUrl || '').trim(),
          youtubeUrl: String(mergedRaw.youtubeUrl || '').trim(),
          showFacebook: Boolean(mergedRaw.showFacebook),
          showInstagram: Boolean(mergedRaw.showInstagram),
          showWhatsapp:
            mergedRaw.showWhatsapp !== undefined
              ? Boolean(mergedRaw.showWhatsapp)
              : true,
          showTelegram: Boolean(mergedRaw.showTelegram),
          showTiktok: Boolean(mergedRaw.showTiktok),
          showYoutube: Boolean(mergedRaw.showYoutube),
          maintenanceMode: Boolean(mergedRaw.maintenanceMode),
          allowNewSells:
            mergedRaw.allowNewSells !== undefined
              ? Boolean(mergedRaw.allowNewSells)
              : true,
          allowNewBuys:
            mergedRaw.allowNewBuys !== undefined
              ? Boolean(mergedRaw.allowNewBuys)
              : true,
          emailNotifications:
            mergedRaw.emailNotifications !== undefined
              ? Boolean(mergedRaw.emailNotifications)
              : true,
        }
      }

      if (rawSession && candidateUserId) {
        const { data: user } = await supabase
          .from('users')
          .select('id, role, status, password_hash')
          .eq('id', candidateUserId)
          .maybeSingle()

        if (user) {
          const check = parseAndVerifySessionCookie(
            rawSession,
            user.password_hash
          )
          const cleanStatus = String(user.status || 'active')
            .trim()
            .toLowerCase()
          const cleanRole = String(user.role || 'user')
            .replace(/[\r\n\s]+/g, '')
            .toLowerCase()

          if (check.valid && cleanStatus !== 'suspended') {
            isLoggedIn = true
            if (
              cleanRole === 'owner' ||
              cleanRole === 'admin' ||
              cleanRole === 'moderator' ||
              cleanRole === 'sales'
            ) {
              isStaff = true
            }
          }
        }
      }
    }
  } catch {}

  const dict = applyDynamicSiteSettingsToDict(
    baseDict,
    siteSettings
  ) as Dictionary & Record<string, any>

  return {
    locale,
    country,
    dir,
    isRtl: dir === 'rtl',
    dict,
    t: dict,
    currency,
    siteSettings,
    isLoggedIn,
    hasSession: isLoggedIn,
    isStaff,
  }
}