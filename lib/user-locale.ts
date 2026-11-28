import type { LocaleCode } from './i18n-config'

export const DEFAULT_FALLBACK_LOCALE: LocaleCode = 'en'

export function parseStoredLocale(val?: unknown): LocaleCode | null {
  const clean = String(val || '').trim().toLowerCase()
  if (clean === 'ar' || clean === 'en' || clean === 'ru' || clean === 'ka') {
    return clean
  }
  return null
}

export async function saveUserPreferredLocale(
  supabase: any,
  userId?: string | null,
  locale?: string | null,
  options?: { onlyIfEmpty?: boolean }
): Promise<boolean> {
  const cleanUserId = String(userId || '').trim()
  const cleanLocale = parseStoredLocale(locale)
  if (!cleanUserId || !cleanLocale) return false

  try {
    let query = supabase
      .from('users')
      .update({ preferred_locale: cleanLocale })
      .eq('id', cleanUserId)

    if (options?.onlyIfEmpty) {
      query = query.is('preferred_locale', null)
    }

    const { error } = await query
    return !error
  } catch {
    return false
  }
}

export async function resolveUserPreferredLocale(
  supabase: any,
  target: {
    userId?: string | null
    email?: string | null
    fallbackLocale?: LocaleCode
  }
): Promise<LocaleCode> {
  const fallback = target.fallbackLocale || DEFAULT_FALLBACK_LOCALE

  try {
    const cleanUserId = String(target.userId || '').trim()
    if (cleanUserId) {
      const { data } = await supabase
        .from('users')
        .select('preferred_locale')
        .eq('id', cleanUserId)
        .maybeSingle()

      const parsed = parseStoredLocale(data?.preferred_locale)
      if (parsed) return parsed
    }

    const cleanEmail = String(target.email || '').trim().toLowerCase()
    if (cleanEmail && cleanEmail.includes('@')) {
      const { data } = await supabase
        .from('users')
        .select('preferred_locale')
        .ilike('email', cleanEmail)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      const parsed = parseStoredLocale(data?.preferred_locale)
      if (parsed) return parsed
    }
  } catch {}

  return fallback
}