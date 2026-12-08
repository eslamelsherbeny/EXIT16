'use server'

import { cookies } from 'next/headers'
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { getServerI18n } from '@/lib/i18n/server-dictionary'
import { validateInternationalE164Phone } from '@/lib/utils/phone-validation'
import { saveUserPreferredLocale } from '@/lib/i18n/user-locale'
import { verifyTurnstileOnServer } from '@/lib/auth/admin-auth'
import {
  ACTIVE_COUNTRY_CODE,
  createMagicToken,
  DEFAULT_SITE_URL,
  formatPrimaryPhone,
  generateOrderRef,
  getFormsDict,
  getPhoneVariants,
  getSecret,
  getSupabase,
  getVerifiedSellerSession,
  hashPassword,
  normalizeDigits,
  normalizeEmail,
  sendNotificationEmail,
  setUserSession,
  stripToCoreSellColumns,
  upsertUserVerificationMeta,
  verifyPassword,
} from '@/lib/utils/form-helpers'
import { generateOfficialUnitCode } from '@/lib/properties/sell-payload'

export type Step2AuthResponse = {
  status:
    | 'ok'
    | 'email_exists_need_password'
    | 'phone_exists_different_email'
    | 'error'
  userId?: string
  unitId?: string
  orderRef?: string
  userName?: string
  userEmail?: string
  userPhone?: string
  emailVerified?: boolean
  error?: string
}

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const SAFE_EMAIL_REGEX = /^[^\s@%*]+@[^\s@%*]+\.[^\s@%*]+$/
const OTP_MAX_ATTEMPTS = 5
const PASSWORD_CHECK_MAX_ATTEMPTS = 10

const passwordCheckAttemptsMap = new Map<
  string,
  { count: number; resetAt: number }
>()

function isStaffRole(role?: string | null): boolean {
  const clean = String(role || 'user').trim().toLowerCase()
  return (
    clean === 'owner' ||
    clean === 'admin' ||
    clean === 'moderator' ||
    clean === 'sales'
  )
}

function isSuspendedStatus(status?: string | null): boolean {
  return String(status || 'active').trim().toLowerCase() === 'suspended'
}

function escapeEmailHtml(val: unknown): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeLikePattern(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

function isSafeEmailFormat(email: string): boolean {
  return Boolean(email) && email.length <= 160 && SAFE_EMAIL_REGEX.test(email)
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

// بحث آمن عن البريد يمنع Wildcard Injection مع دعم البريد المختلط الأحرف
async function findUsersByExactEmail(
  supabase: any,
  rawEmail: string,
  columns: string
): Promise<any[]> {
  const cleanEmail = normalizeEmail(rawEmail)
  if (!isSafeEmailFormat(cleanEmail)) return []

  const selectCols = columns.includes('email') ? columns : `${columns}, email`
  const { data } = await supabase
    .from('users')
    .select(selectCols)
    .ilike('email', escapeLikePattern(cleanEmail))
    .order('created_at', { ascending: false })
    .limit(5)

  return (data || []).filter(
    (u: any) => normalizeEmail(String(u.email || '')) === cleanEmail
  )
}

// قراءة وتخزين كود OTP وعدد المحاولات بدون مسح علامة PHONE_OK
function parseStoredOtpField(raw?: string | null): {
  hasPhoneOk: boolean
  otp: string
  attempts: number
} {
  const str = String(raw || '').trim()
  if (!str) return { hasPhoneOk: false, otp: '', attempts: 0 }

  const tokens = str
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean)

  let hasPhoneOk = false
  let otp = ''
  let attempts = 0

  for (const tk of tokens) {
    if (tk === 'PHONE_OK') {
      hasPhoneOk = true
    } else if (tk.startsWith('ATT:')) {
      const n = Number(tk.slice(4))
      if (Number.isFinite(n) && n > 0) attempts = Math.floor(n)
    } else if (!otp) {
      otp = tk
    }
  }

  return { hasPhoneOk, otp, attempts }
}

function formatStoredOtpField(params: {
  hasPhoneOk: boolean
  otp?: string | null
  attempts?: number
}): string | null {
  const parts: string[] = []
  if (params.hasPhoneOk) parts.push('PHONE_OK')
  const cleanOtp = String(params.otp || '').trim()
  if (cleanOtp) {
    parts.push(cleanOtp)
    if (params.attempts && params.attempts > 0) {
      parts.push(`ATT:${Math.floor(params.attempts)}`)
    }
  }
  return parts.length > 0 ? parts.join('|') : null
}

function isPasswordCheckLocked(key: string): boolean {
  const rec = passwordCheckAttemptsMap.get(key)
  if (!rec) return false
  if (Date.now() > rec.resetAt) {
    passwordCheckAttemptsMap.delete(key)
    return false
  }
  return rec.count >= PASSWORD_CHECK_MAX_ATTEMPTS
}

function recordPasswordCheckFailure(key: string) {
  const now = Date.now()
  const rec = passwordCheckAttemptsMap.get(key)
  if (!rec || now > rec.resetAt) {
    passwordCheckAttemptsMap.set(key, {
      count: 1,
      resetAt: now + 15 * 60 * 1000,
    })
    return
  }
  rec.count += 1
}

function clearPasswordCheckFailures(key: string) {
  passwordCheckAttemptsMap.delete(key)
}

// مقبض مؤقت موقّع (15 دقيقة) لطلب رابط الاستعادة بدون كشف UUID أو إيميل الضحية
function createSignedRecoveryHandle(userId: string): string {
  const expiresAt = Date.now() + 15 * 60 * 1000
  const payload = `${userId}:${expiresAt}`
  const sig = createHmac('sha256', getSecret())
    .update(`rec_handle:${payload}`)
    .digest('hex')
    .slice(0, 32)
  const encoded = Buffer.from(`${payload}:${sig}`, 'utf8').toString('base64url')
  return `rh.${encoded}`
}

function parseSignedRecoveryHandle(handle?: string | null): string | null {
  try {
    const raw = String(handle || '').trim()
    if (!raw.startsWith('rh.')) return null
    const decoded = Buffer.from(raw.slice(3), 'base64url').toString('utf8')
    const [userId, expStr, sig] = decoded.split(':')
    const exp = Number(expStr)
    if (!userId || !UUID_REGEX.test(userId) || !exp || !sig || Date.now() > exp) {
      return null
    }

    const expectedSig = createHmac('sha256', getSecret())
      .update(`rec_handle:${userId}:${exp}`)
      .digest('hex')
      .slice(0, 32)

    if (!safeEqualString(sig, expectedSig)) {
      return null
    }
    return userId
  } catch {
    return null
  }
}

export async function getUsersVerificationMapAction(
  userIds?: string[]
): Promise<
  Record<string, { emailVerified: boolean; phoneVerified: boolean }>
> {
  try {
    const supabase = await getSupabase()
    const sessionUser = await getVerifiedSellerSession(supabase)
    if (!sessionUser) return {}

    const staff = isStaffRole(sessionUser.role)
    const allowedIds = staff ? userIds : [String(sessionUser.id)]

    const result: Record<
      string,
      { emailVerified: boolean; phoneVerified: boolean }
    > = {}

    let usersQuery = supabase
      .from('users')
      .select('id, is_verified, phone_verified, otp_code')
    if (allowedIds && allowedIds.length > 0) {
      usersQuery = usersQuery.in('id', allowedIds)
    }
    const { data: usersData, error: uErr } = await usersQuery

    if (!uErr && usersData) {
      for (const u of usersData) {
        result[u.id] = {
          emailVerified: Boolean(u.is_verified),
          phoneVerified:
            Boolean((u as any).phone_verified) ||
            String((u as any).otp_code || '').includes('PHONE_OK'),
        }
      }
    } else {
      let fallbackQuery = supabase
        .from('users')
        .select('id, is_verified, otp_code')
      if (allowedIds && allowedIds.length > 0) {
        fallbackQuery = fallbackQuery.in('id', allowedIds)
      }
      const { data: fbUsers } = await fallbackQuery
      for (const u of fbUsers || []) {
        result[u.id] = {
          emailVerified: Boolean(u.is_verified),
          phoneVerified: String((u as any).otp_code || '').includes('PHONE_OK'),
        }
      }
    }

    let notifQuery = supabase
      .from('notifications')
      .select('user_id, message')
      .eq('title', '__USER_VERIFICATION_META__')
    if (allowedIds && allowedIds.length > 0) {
      notifQuery = notifQuery.in('user_id', allowedIds)
    }
    const { data: notifData } = await notifQuery

    for (const n of notifData || []) {
      if (!n.user_id) continue
      try {
        const parsed = JSON.parse(n.message || '{}')
        const prev = result[n.user_id] || {
          emailVerified: false,
          phoneVerified: false,
        }
        result[n.user_id] = {
          emailVerified: Boolean(prev.emailVerified || parsed.emailVerified),
          phoneVerified: Boolean(prev.phoneVerified || parsed.phoneVerified),
        }
      } catch {}
    }

    return result
  } catch {
    return {}
  }
}

export async function markUserPhoneVerifiedAction(payload: {
  userId?: string
  unitId?: string
  leadId?: string
}) {
  const { t: msg } = await getFormsDict()
  try {
    const supabase = await getSupabase()
    const currentSessionUser = await getVerifiedSellerSession(supabase)

    if (!currentSessionUser) {
      return { success: false, error: msg.unauthorized || msg.sessionExpired }
    }

    if (!isStaffRole(currentSessionUser.role)) {
      return {
        success: false,
        error: msg.onlyAdminCanVerifyPhone || msg.unauthorized,
      }
    }

    let targetUserId =
      payload.userId && UUID_REGEX.test(payload.userId) ? payload.userId : ''

    if (payload.unitId && UUID_REGEX.test(payload.unitId)) {
      const { data: unit } = await supabase
        .from('sell_requests')
        .select('user_id, documents')
        .eq('id', payload.unitId)
        .maybeSingle()
      if (!targetUserId && unit?.user_id) {
        targetUserId = String(unit.user_id)
      }
      if (unit) {
        const docs =
          unit.documents && typeof unit.documents === 'object'
            ? { ...unit.documents }
            : {}
        docs.__unit_meta = {
          ...(docs.__unit_meta || {}),
          phone_verified: true,
        }
        await supabase
          .from('sell_requests')
          .update({ documents: docs })
          .eq('id', payload.unitId)
      }
    }

    if (!targetUserId && payload.leadId && UUID_REGEX.test(payload.leadId)) {
      const { data: lead } = await supabase
        .from('buy_requests')
        .select('user_id')
        .eq('id', payload.leadId)
        .maybeSingle()
      if (lead?.user_id) targetUserId = String(lead.user_id)
    }

    if (targetUserId) {
      const { data: targetUser } = await supabase
        .from('users')
        .select('id, otp_code')
        .eq('id', targetUserId)
        .maybeSingle()

      if (targetUser) {
        const parsed = parseStoredOtpField(targetUser.otp_code)
        const nextOtpCode = formatStoredOtpField({
          hasPhoneOk: true,
          otp: parsed.otp,
          attempts: parsed.attempts,
        })
        const { error: updErr } = await supabase
          .from('users')
          .update({ phone_verified: true, otp_code: nextOtpCode })
          .eq('id', targetUserId)
        if (updErr) {
          await supabase
            .from('users')
            .update({ otp_code: nextOtpCode })
            .eq('id', targetUserId)
        }
      }

      await upsertUserVerificationMeta(supabase, targetUserId, {
        phoneVerified: true,
      })
    }

    revalidatePath('/account', 'page')
    revalidatePath('/admin/properties', 'page')
    revalidatePath('/admin/leads', 'page')
    revalidatePath('/admin/users', 'page')
    return { success: true, userId: targetUserId }
  } catch {
    return { success: false }
  }
}

export async function sendSellerReviewOtpAction(_payload?: {
  email?: string
  unitId?: string
  userId?: string
}) {
  const { t: msg, dir } = await getFormsDict()
  try {
    const supabase = await getSupabase()
    // إلزام وجود جلسة موقّعة وإرسال الكود لإيميل صاحب الجلسة فقط
    const sessionUser = await getVerifiedSellerSession(supabase)

    if (!sessionUser) {
      return { success: false, error: msg.sessionExpired }
    }

    const targetEmail = normalizeEmail(sessionUser.email || '')
    if (!isSafeEmailFormat(targetEmail)) {
      return { success: false, error: msg.emailNotFound }
    }

    const { data: freshUser } = await supabase
      .from('users')
      .select('otp_code, otp_expiry, phone_verified')
      .eq('id', sessionUser.id)
      .maybeSingle()

    // حماية من إغراق البريد (Cooldown لمدة 60 ثانية)
    if (freshUser?.otp_expiry) {
      const remainingMs = new Date(freshUser.otp_expiry).getTime() - Date.now()
      if (remainingMs > 14 * 60 * 1000 && remainingMs <= 15 * 60 * 1000) {
        return { success: true }
      }
    }

    const otp = String(randomInt(100000, 1000000))
    const expiresAt = Date.now() + 15 * 60 * 1000
    const expiryIso = new Date(expiresAt).toISOString()

    const cookieStore = await cookies()
    const isProd = process.env.NODE_ENV === 'production'
    const sig = createHmac('sha256', getSecret())
      .update(`${sessionUser.id}:${targetEmail}:${otp}:${expiresAt}`)
      .digest('hex')

    cookieStore.set('sell_verify_otp', `${expiresAt}.${sig}`, {
      path: '/',
      maxAge: 15 * 60,
      sameSite: 'lax',
      secure: isProd,
      httpOnly: true,
    })

    const parsed = parseStoredOtpField(freshUser?.otp_code)
    try {
      await supabase
        .from('users')
        .update({
          otp_code: formatStoredOtpField({
            hasPhoneOk: Boolean(freshUser?.phone_verified) || parsed.hasPhoneOk,
            otp,
            attempts: 0,
          }),
          otp_expiry: expiryIso,
        })
        .eq('id', sessionUser.id)
    } catch {}

    const comma = dir === 'rtl' ? '،' : ','

    const sent = await sendNotificationEmail({
      to: targetEmail,
      senderName: msg.emailSenderName,
      subject: `${otp} — ${msg.otpSubjectPrefix} ${otp}`,
      html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.8; color: #0f1d40;">
               <p style="font-size: 15px;">${msg.greetingWord} <strong>${escapeEmailHtml(sessionUser.name || '')}</strong>${comma}</p>
               <p>${msg.otpSubjectPrefix}</p>
               <div style="background: #eaf8f2; border: 1px solid #aae3cb; padding: 16px; border-radius: 12px; text-align: center; margin: 18px 0;">
                 <span style="font-family: monospace; font-size: 30px; font-weight: 900; letter-spacing: 6px; color: #007a5a;">${otp}</span>
               </div>
             </div>`,
    })

    if (!sent) {
      return { success: false, error: msg.otpSendError }
    }

    return { success: true }
  } catch {
    return { success: false, error: msg.otpSendError }
  }
}

export async function verifySellerReviewOtpAction(payload: {
  email?: string
  otp: string
  unitId?: string
  userId?: string
}) {
  const { t: msg } = await getFormsDict()
  try {
    const supabase = await getSupabase()
    // إلزام وجود جلسة موقّعة وتوثيق صاحب الجلسة فقط
    const sessionUser = await getVerifiedSellerSession(supabase)
    if (!sessionUser) {
      return { success: false, error: msg.sessionExpired }
    }

    const activeUserId = String(sessionUser.id)
    const targetEmail = normalizeEmail(sessionUser.email || '')
    const cleanOtp = normalizeDigits(payload.otp || '').replace(/\D/g, '')

    if (!isSafeEmailFormat(targetEmail) || cleanOtp.length !== 6) {
      return { success: false, error: msg.otpInvalid }
    }

    const { data: dbUser } = await supabase
      .from('users')
      .select('otp_code, otp_expiry, phone_verified')
      .eq('id', activeUserId)
      .maybeSingle()

    const cookieStore = await cookies()
    const stored = parseStoredOtpField(dbUser?.otp_code)

    // التحقق الدائم من صلاحية الكود وحد المحاولات في قاعدة البيانات لمنع التخمين
    if (
      !stored.otp ||
      stored.otp.length !== 6 ||
      stored.attempts >= OTP_MAX_ATTEMPTS ||
      !dbUser?.otp_expiry ||
      new Date(dbUser.otp_expiry) < new Date()
    ) {
      cookieStore.delete('sell_verify_otp')
      return { success: false, error: msg.otpInvalid }
    }

    let isValid = false
    const rawCookie = cookieStore.get('sell_verify_otp')?.value

    if (rawCookie && rawCookie.includes('.')) {
      const [expStr, sig] = rawCookie.split('.')
      const exp = Number(expStr)
      if (exp && Date.now() <= exp) {
        const expectedSig = createHmac('sha256', getSecret())
          .update(`${activeUserId}:${targetEmail}:${cleanOtp}:${exp}`)
          .digest('hex')
        if (safeEqualString(sig, expectedSig)) {
          isValid = true
        }
      }
    }

    if (!isValid && safeEqualString(stored.otp, cleanOtp)) {
      isValid = true
    }

    if (!isValid) {
      const nextAttempts = stored.attempts + 1
      const hasPhoneOk = Boolean(dbUser?.phone_verified) || stored.hasPhoneOk

      if (nextAttempts >= OTP_MAX_ATTEMPTS) {
        try {
          await supabase
            .from('users')
            .update({
              otp_code: formatStoredOtpField({ hasPhoneOk, otp: null }),
              otp_expiry: null,
            })
            .eq('id', activeUserId)
        } catch {}
        cookieStore.delete('sell_verify_otp')
      } else {
        try {
          await supabase
            .from('users')
            .update({
              otp_code: formatStoredOtpField({
                hasPhoneOk,
                otp: stored.otp,
                attempts: nextAttempts,
              }),
            })
            .eq('id', activeUserId)
        } catch {}
      }

      return { success: false, error: msg.otpInvalid }
    }

    cookieStore.delete('sell_verify_otp')

    const hasPhoneOk = Boolean(dbUser?.phone_verified) || stored.hasPhoneOk
    try {
      await supabase
        .from('users')
        .update({
          is_verified: true,
          otp_code: formatStoredOtpField({ hasPhoneOk, otp: null }),
          otp_expiry: null,
        })
        .eq('id', activeUserId)
    } catch {}

    await upsertUserVerificationMeta(supabase, activeUserId, {
      emailVerified: true,
    })

    if (payload.unitId && UUID_REGEX.test(payload.unitId)) {
      try {
        const { data: unit } = await supabase
          .from('sell_requests')
          .select('id, user_id, documents')
          .eq('id', payload.unitId)
          .eq('user_id', activeUserId)
          .maybeSingle()

        if (unit) {
          const docs =
            unit.documents && typeof unit.documents === 'object'
              ? { ...unit.documents }
              : {}
          docs.__unit_meta = {
            ...(docs.__unit_meta || {}),
            email_verified: true,
          }
          await supabase
            .from('sell_requests')
            .update({ documents: docs })
            .eq('id', payload.unitId)
            .eq('user_id', activeUserId)
        }
      } catch {}
    }

    revalidatePath('/account', 'page')
    revalidatePath('/admin/properties', 'page')
    revalidatePath('/admin/leads', 'page')
    revalidatePath('/admin/users', 'page')

    return { success: true }
  } catch {
    return { success: false, error: msg.otpInvalid }
  }
}

export async function verifyMagicTokenAction(token: string) {
  const { t: msg } = await getFormsDict()
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8')
    const [userId, unitId, expiresStr, sig] = decoded.split(':')
    const expiresAt = Number(expiresStr)
    if (
      !userId ||
      !UUID_REGEX.test(userId) ||
      !sig ||
      !expiresAt ||
      Date.now() > expiresAt
    ) {
      return { valid: false, error: msg.expiredLink }
    }

    const expectedSig = createHmac('sha256', getSecret())
      .update(`${userId}:${unitId}:${expiresAt}`)
      .digest('hex')

    if (!safeEqualString(sig, expectedSig)) {
      return { valid: false, error: msg.invalidLink }
    }

    const supabase = await getSupabase()

    const { data: userRow } = await supabase
      .from('users')
      .select('password_hash, status')
      .eq('id', userId)
      .maybeSingle()

    if (!userRow || isSuspendedStatus(userRow.status)) {
      return { valid: false, error: msg.invalidLink }
    }

    let unit: any = null
    if (unitId) {
      if (!UUID_REGEX.test(unitId)) {
        return { valid: false, error: msg.invalidLink }
      }
      const { data: unitRow } = await supabase
        .from('sell_requests')
        .select('*')
        .eq('id', unitId)
        .eq('user_id', userId)
        .maybeSingle()

      if (!unitRow) {
        return { valid: false, error: msg.invalidLink }
      }
      unit = unitRow
    }

    try {
      await supabase
        .from('users')
        .update({ is_verified: true })
        .eq('id', userId)
    } catch {}

    await upsertUserVerificationMeta(supabase, userId, {
      emailVerified: true,
    })

    await setUserSession(userId, userRow.password_hash)

    return {
      valid: true,
      userId,
      unitId,
      unit,
    }
  } catch {
    return { valid: false, error: msg.verifyFailed }
  }
}

export async function getCurrentSellerProfileAction() {
  try {
    const supabase = await getSupabase()
    const user = await getVerifiedSellerSession(supabase)
    if (!user) return { isLoggedIn: false, user: null }

    const verMap = await getUsersVerificationMapAction([user.id])
    const userVer = verMap[user.id] || {
      emailVerified: Boolean(user.is_verified),
      phoneVerified: false,
    }

    let contactMessengers: string[] = ['whatsapp', 'viber']
    try {
      const { data: extraUser } = await supabase
        .from('users')
        .select('contact_messengers')
        .eq('id', user.id)
        .maybeSingle()
      if (
        Array.isArray((extraUser as any)?.contact_messengers) &&
        (extraUser as any).contact_messengers.length > 0
      ) {
        contactMessengers = (extraUser as any).contact_messengers
      }
    } catch {}

    return {
      isLoggedIn: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        country: user.country,
        emailVerified: Boolean(user.is_verified || userVer.emailVerified),
        phoneVerified: userVer.phoneVerified,
        contactMessengers,
      },
    }
  } catch {
    return { isLoggedIn: false, user: null }
  }
}

export async function processSellerStep2Action(payload: {
  mode: 'session' | 'login' | 'register'
  listingCategory?: 'exit' | 'sale' | 'rent_monthly' | 'rent_daily' | 'pledge'
  unitCountry?: string
  userCountry?: string
  developer: string
  project: string
  contractPrice: number
  paidAmount: number
  marketPrice?: number
  contactMessengers?: string[]
  rentPrice?: number
  rentPeriod?: string
  name?: string
  phone?: string
  email?: string
  password?: string
  loginIdentifier?: string
  existingUnitId?: string
  turnstileToken?: string
}): Promise<Step2AuthResponse> {
  const [{ t: msg, dir }, { locale, dict }] = await Promise.all([
    getFormsDict(),
    getServerI18n(),
  ])
  const phoneMessages = (dict.common as Record<string, any>)?.phoneValidation
  const turnstileErr =
    ((dict.serverActions as Record<string, any>)?.auth?.turnstile as string) ||
    msg.unexpected

  try {
    const supabase = await getSupabase()
    const siteUrl = DEFAULT_SITE_URL

    const unitCountryCode = ACTIVE_COUNTRY_CODE
    const userCountryCode = (payload.userCountry || ACTIVE_COUNTRY_CODE)
      .trim()
      .slice(0, 5)
      .toUpperCase()
    const listingCategory = payload.listingCategory || 'exit'
    const isRent =
      listingCategory === 'rent_monthly' || listingCategory === 'rent_daily'

    const activeMessengers =
      Array.isArray(payload.contactMessengers) &&
      payload.contactMessengers.length > 0
        ? payload.contactMessengers.slice(0, 5)
        : ['whatsapp']

    const invalidDevNames = [
      'newly built',
      'under construction',
      'old built',
      'completed',
    ]
    const cleanDeveloper =
      payload.developer &&
      !invalidDevNames.includes(payload.developer.trim().toLowerCase())
        ? payload.developer.trim().slice(0, 140)
        : null

    async function syncUserMessengersAndPhone(
      userId: string,
      currentPhone?: string | null,
      newPhone?: string
    ) {
      try {
        const userUpdates: Record<string, any> = {
          contact_messengers: activeMessengers,
        }
        if (!currentPhone && newPhone && newPhone.trim().length >= 8) {
          const formatted = formatPrimaryPhone(newPhone)
          const { data: phoneConflict } = await supabase
            .from('users')
            .select('id')
            .eq('phone', formatted)
            .neq('id', userId)
            .limit(1)
          if (!phoneConflict || phoneConflict.length === 0) {
            userUpdates.phone = formatted
          }
        }
        await supabase.from('users').update(userUpdates).eq('id', userId)
      } catch {}
    }

    async function upsertDraftUnit(
      userId: string,
      contact: {
        name: string
        phone: string
        email: string
        currentPhone?: string | null
      }
    ) {
      await syncUserMessengersAndPhone(
        userId,
        contact.currentPhone,
        contact.phone
      )

      const effectivePaid = isRent
        ? Math.max(0, Number(payload.rentPrice || payload.paidAmount) || 0)
        : Math.max(0, Number(payload.paidAmount || payload.contractPrice) || 0)
      const effectiveContract = isRent
        ? effectivePaid
        : Math.max(0, Number(payload.contractPrice || payload.paidAmount) || 0)

      const generatedCode = generateOfficialUnitCode()

      const unitData: Record<string, any> = {
        user_id: userId,
        code: generatedCode,
        views_count: 1,
        docs_verified: false,
        country: unitCountryCode,
        country_code: unitCountryCode,
        currency_code: 'USD',
        contact_messengers: activeMessengers,
        listing_category: listingCategory,
        rent_price: isRent ? effectivePaid : 0,
        rent_period:
          payload.rentPeriod ||
          (listingCategory === 'rent_daily' ? 'daily' : 'monthly'),
        developer_name: cleanDeveloper,
        project_name: payload.project ? payload.project.slice(0, 180) : null,
        contract_price: effectiveContract,
        paid_amount: effectivePaid,
        market_price:
          Math.max(0, Number(payload.marketPrice) || 0) || effectiveContract,
        name: contact.name || msg.unitOwnerFallback,
        phone: contact.phone,
        email: contact.email || null,
        is_original_owner: true,
        status: 'draft_unverified',
        submission_type: 'draft',
        documents: {
          __unit_meta: {
            code: generatedCode,
            listing_category: listingCategory,
            contact_messengers: activeMessengers,
            developer_name: cleanDeveloper,
            rent_price: isRent ? effectivePaid : 0,
            rent_period:
              payload.rentPeriod ||
              (listingCategory === 'rent_daily' ? 'daily' : 'monthly'),
            ready_for_admin_review: false,
          },
        },
      }

      if (payload.existingUnitId && UUID_REGEX.test(payload.existingUnitId)) {
        const { data: existingRow } = await supabase
          .from('sell_requests')
          .select('id, code, user_id, status, documents')
          .eq('id', payload.existingUnitId)
          .maybeSingle()

        if (existingRow && existingRow.user_id === userId) {
          const existingSt = String(existingRow.status || '')
            .trim()
            .toLowerCase()

          if (
            existingSt === 'transferring' ||
            existingSt === 'sold' ||
            existingSt === 'offer_received' ||
            existingSt === 'deleted_by_seller'
          ) {
            return payload.existingUnitId
          }

          const { data: liveOfferOnUnit } = await supabase
            .from('property_offers')
            .select('id')
            .eq('property_id', payload.existingUnitId)
            .in('status', ['accepted', 'pending_seller', 'counter_offered'])
            .limit(1)
            .maybeSingle()

          if (liveOfferOnUnit) {
            return payload.existingUnitId
          }

          unitData.code = existingRow.code || generatedCode
          unitData.status = existingRow.status || 'pending'
          unitData.documents = {
            ...(existingRow.documents || {}),
            __unit_meta: {
              ...(existingRow.documents?.__unit_meta || {}),
              ...unitData.documents.__unit_meta,
              code: unitData.code,
              contact_messengers: activeMessengers,
            },
          }
          const { error: updErr } = await supabase
            .from('sell_requests')
            .update(unitData)
            .eq('id', payload.existingUnitId)
            .eq('user_id', userId)

          if (updErr) {
            await supabase
              .from('sell_requests')
              .update(stripToCoreSellColumns(unitData))
              .eq('id', payload.existingUnitId)
              .eq('user_id', userId)
          }
          return payload.existingUnitId
        }
      }

      let { data: inserted, error: insErr } = await supabase
        .from('sell_requests')
        .insert(unitData)
        .select('id')
        .single()

      if (insErr || !inserted) {
        const fallbackIns = await supabase
          .from('sell_requests')
          .insert(stripToCoreSellColumns(unitData))
          .select('id')
          .single()
        inserted = fallbackIns.data
      }

      return inserted?.id ? String(inserted.id) : ''
    }

    async function sendOrderConfirmationMagicEmail(
      userId: string,
      unitId: string,
      userName: string,
      userEmail: string
    ) {
      if (!userEmail || !unitId) return
      const orderRef = generateOrderRef(unitId)
      const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000
      const magicToken = createMagicToken(userId, unitId, expiresAt)
      const magicLink = `${siteUrl}/sell?magic=${encodeURIComponent(magicToken)}`
      const accountLink = `${siteUrl}/api/verify-contact?type=email&token=${encodeURIComponent(magicToken)}&next=${encodeURIComponent(`/account?view=seller&unitId=${unitId}`)}`
      const paidFormatted = Number(
        payload.paidAmount || payload.rentPrice || payload.contractPrice || 0
      ).toLocaleString('en-US')
      const comma = dir === 'rtl' ? '،' : ','

      await sendNotificationEmail({
        to: userEmail,
        senderName: msg.emailSenderName,
        subject: `${msg.orderReceivedSubjectPrefix} ${orderRef}`,
        html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.8; color: #0f1d40;">
                 <p style="font-size: 16px;">${msg.greetingWord} <strong>${escapeEmailHtml(userName)}</strong>${comma}</p>
                 <p>${msg.orderRefLabel}: <strong>${orderRef}</strong>.</p>
                 <p>${msg.orderPaidConfirmText}: <strong>$${paidFormatted}</strong>.</p>
                 <p>${msg.orderMagicLinkPrompt}:</p>
                 <p style="margin: 18px 0;">
                   <a href="${accountLink}" style="display: inline-block; background: #007a5a; color: #ffffff; padding: 10px 20px; border-radius: 10px; font-weight: bold; text-decoration: none; margin-inline-end: 10px;">${msg.trackUnitInAccountBtn}</a>
                   <a href="${magicLink}" style="color: #2563eb; font-weight: bold; word-break: break-all;">${msg.completeOrEditUnitBtn}</a>
                 </p>
               </div>`,
      }).catch(() => {})
    }

    if (payload.mode === 'session') {
      const currentUser = await getVerifiedSellerSession(supabase)
      if (!currentUser) {
        return { status: 'error', error: msg.sessionExpired }
      }

      await saveUserPreferredLocale(supabase, currentUser.id, locale, {
        onlyIfEmpty: true,
      })

      let resolvedPhone = currentUser.phone || ''
      if (payload.phone && payload.phone.trim()) {
        const phoneCheck = validateInternationalE164Phone(
          formatPrimaryPhone(payload.phone),
          userCountryCode,
          locale,
          phoneMessages
        )
        if (!phoneCheck.valid) {
          return { status: 'error', error: phoneCheck.error || msg.fillAll }
        }
        resolvedPhone = phoneCheck.e164
      }

      const unitId = await upsertDraftUnit(currentUser.id, {
        name: payload.name || currentUser.name || msg.unitOwnerFallback,
        phone: resolvedPhone,
        email: currentUser.email || '',
        currentPhone: currentUser.phone,
      })

      const orderRef = generateOrderRef(unitId)
      if (currentUser.email && !currentUser.is_verified) {
        void sendOrderConfirmationMagicEmail(
          currentUser.id,
          unitId,
          currentUser.name || msg.unitOwnerFallback,
          currentUser.email
        )
      }

      return {
        status: 'ok',
        userId: currentUser.id,
        unitId,
        orderRef,
        userName: currentUser.name,
        userEmail: currentUser.email,
        userPhone: resolvedPhone || currentUser.phone,
        emailVerified: Boolean(currentUser.is_verified),
      }
    }

    if (payload.mode === 'login') {
      const rawIdentifier = (payload.loginIdentifier || '').trim().slice(0, 160)
      const password = String(payload.password || '').slice(0, 128)

      if (!rawIdentifier || !password) {
        return { status: 'error', error: msg.enterLogin }
      }

      const attemptKey = `step2_login:${rawIdentifier.toLowerCase()}`
      if (isPasswordCheckLocked(attemptKey)) {
        return { status: 'error', error: turnstileErr }
      }

      // إلزام Turnstile دائماً عند الدخول لمنع التخطي بحذف الحقل
      const isHuman = await verifyTurnstileOnServer(
        payload.turnstileToken ?? null
      )
      if (!isHuman) {
        return { status: 'error', error: turnstileErr }
      }

      let candidates: any[] = []
      if (rawIdentifier.includes('@')) {
        candidates = await findUsersByExactEmail(
          supabase,
          rawIdentifier,
          'id, name, email, phone, password_hash, status, is_verified'
        )
      } else {
        const variants = getPhoneVariants(rawIdentifier)
        const { data } = await supabase
          .from('users')
          .select('id, name, email, phone, password_hash, status, is_verified')
          .in('phone', variants)
          .limit(5)
        candidates = data || []
      }

      const matched = candidates.find((u) =>
        verifyPassword(password, u.password_hash)
      )
      if (!matched) {
        recordPasswordCheckFailure(attemptKey)
        return { status: 'error', error: msg.wrongPassword }
      }

      if (isSuspendedStatus(matched.status)) {
        return { status: 'error', error: msg.unauthorized || msg.wrongPassword }
      }

      clearPasswordCheckFailures(attemptKey)
      await setUserSession(matched.id, matched.password_hash)
      await saveUserPreferredLocale(supabase, matched.id, locale, {
        onlyIfEmpty: true,
      })

      const unitId = await upsertDraftUnit(matched.id, {
        name: matched.name || msg.unitOwnerFallback,
        phone: matched.phone || '',
        email: matched.email || '',
        currentPhone: matched.phone,
      })

      const orderRef = generateOrderRef(unitId)
      if (matched.email && !matched.is_verified) {
        void sendOrderConfirmationMagicEmail(
          matched.id,
          unitId,
          matched.name || msg.unitOwnerFallback,
          matched.email
        )
      }

      return {
        status: 'ok',
        userId: matched.id,
        unitId,
        orderRef,
        userName: matched.name,
        userEmail: matched.email,
        userPhone: matched.phone,
        emailVerified: Boolean(matched.is_verified),
      }
    }

    const cleanName = (payload.name || '').trim().slice(0, 120)
    const cleanEmail = normalizeEmail(payload.email || '')
    const password = String(payload.password || '').slice(0, 128)

    if (
      cleanName.length < 2 ||
      !isSafeEmailFormat(cleanEmail) ||
      password.length < 8
    ) {
      return { status: 'error', error: msg.fillAll }
    }

    const rawFormattedPhone = formatPrimaryPhone(payload.phone || '')
    const phoneCheck = validateInternationalE164Phone(
      rawFormattedPhone,
      userCountryCode,
      locale,
      phoneMessages
    )

    if (!phoneCheck.valid) {
      return { status: 'error', error: phoneCheck.error || msg.fillAll }
    }

    // إلزام Turnstile دائماً عند إنشاء حساب جديد
    const isHuman = await verifyTurnstileOnServer(
      payload.turnstileToken ?? null
    )
    if (!isHuman) {
      return { status: 'error', error: turnstileErr }
    }

    const formattedPhone = phoneCheck.e164
    const phoneVariants = getPhoneVariants(formattedPhone)

    const [emailMatches, { data: phoneMatches }] = await Promise.all([
      findUsersByExactEmail(
        supabase,
        cleanEmail,
        'id, name, phone, email, password_hash, status, is_verified'
      ),
      supabase
        .from('users')
        .select('id, name, phone, email, password_hash, status, is_verified')
        .in('phone', phoneVariants)
        .limit(1),
    ])

    const emailUser = emailMatches[0] || null
    const phoneUser = phoneMatches?.[0] || null

    if (emailUser) {
      if (isSuspendedStatus(emailUser.status)) {
        return { status: 'error', error: msg.unauthorized || msg.wrongPassword }
      }
      if (verifyPassword(password, emailUser.password_hash)) {
        await setUserSession(emailUser.id, emailUser.password_hash)
        await saveUserPreferredLocale(supabase, emailUser.id, locale, {
          onlyIfEmpty: true,
        })
        const unitId = await upsertDraftUnit(emailUser.id, {
          name: emailUser.name || cleanName,
          phone: emailUser.phone || formattedPhone,
          email: emailUser.email,
          currentPhone: emailUser.phone,
        })
        return {
          status: 'ok',
          userId: emailUser.id,
          unitId,
          orderRef: generateOrderRef(unitId),
          userName: emailUser.name,
          userEmail: emailUser.email,
          userPhone: emailUser.phone || formattedPhone,
          emailVerified: Boolean(emailUser.is_verified),
        }
      }

      // عدم كشف اسم أو UUID صاحب الحساب — نعيد فقط الإيميل الذي أدخله المستخدم ومقبض استعادة موقّع
      return {
        status: 'email_exists_need_password',
        userId: createSignedRecoveryHandle(emailUser.id),
        unitId: '',
        orderRef: 'DD-VERIFY',
        userEmail: cleanEmail,
      }
    }

    if (phoneUser && !emailUser) {
      if (isSuspendedStatus(phoneUser.status)) {
        return { status: 'error', error: msg.unauthorized || msg.wrongPassword }
      }
      if (verifyPassword(password, phoneUser.password_hash)) {
        await setUserSession(phoneUser.id, phoneUser.password_hash)
        await saveUserPreferredLocale(supabase, phoneUser.id, locale, {
          onlyIfEmpty: true,
        })
        const unitId = await upsertDraftUnit(phoneUser.id, {
          name: phoneUser.name || cleanName,
          phone: phoneUser.phone,
          email: phoneUser.email,
          currentPhone: phoneUser.phone,
        })
        return {
          status: 'ok',
          userId: phoneUser.id,
          unitId,
          orderRef: generateOrderRef(unitId),
          userName: phoneUser.name,
          userEmail: phoneUser.email,
          userPhone: phoneUser.phone,
          emailVerified: Boolean(phoneUser.is_verified),
        }
      }

      // عدم كشف بريد أو رقم صاحب الحساب عند وجود تعارض
      return {
        status: 'phone_exists_different_email',
        userId: createSignedRecoveryHandle(phoneUser.id),
        unitId: '',
        orderRef: 'DD-VERIFY',
      }
    }

    const hash = hashPassword(password)
    const userInsertPayload: Record<string, any> = {
      name: cleanName,
      phone: formattedPhone,
      email: cleanEmail,
      password_hash: hash,
      country: userCountryCode,
      role: 'user',
      status: 'active',
      is_verified: false,
      contact_messengers: activeMessengers,
    }

    let { data: createdUser, error: createErr } = await supabase
      .from('users')
      .insert(userInsertPayload)
      .select('id, name, email, phone')
      .single()

    if (createErr || !createdUser) {
      const { contact_messengers: _cm, ...basicUserPayload } = userInsertPayload
      const retryUser = await supabase
        .from('users')
        .insert(basicUserPayload)
        .select('id, name, email, phone')
        .single()
      createdUser = retryUser.data
      createErr = retryUser.error
    }

    if (createErr || !createdUser) {
      return { status: 'error', error: msg.createAccountFailed }
    }

    await setUserSession(createdUser.id, hash)
    await saveUserPreferredLocale(supabase, createdUser.id, locale)

    const unitId = await upsertDraftUnit(createdUser.id, {
      name: cleanName,
      phone: formattedPhone,
      email: cleanEmail,
      currentPhone: formattedPhone,
    })
    const orderRef = generateOrderRef(unitId)

    await sendOrderConfirmationMagicEmail(
      createdUser.id,
      unitId,
      cleanName,
      cleanEmail
    )

    return {
      status: 'ok',
      userId: createdUser.id,
      unitId,
      orderRef,
      userName: createdUser.name,
      userEmail: createdUser.email,
      userPhone: createdUser.phone,
      emailVerified: false,
    }
  } catch (e) {
    console.error('processSellerStep2Action error:', e)
    return { status: 'error', error: msg.unexpected }
  }
}

export async function verifyExistingEmailPasswordAction(payload: {
  email: string
  password: string
}) {
  const { t: msg, locale } = await getFormsDict()
  try {
    const cleanEmail = normalizeEmail(payload.email)
    const password = String(payload.password || '').slice(0, 128)
    if (!isSafeEmailFormat(cleanEmail) || !password) {
      return { success: false, error: msg.wrongPassword }
    }

    const attemptKey = `verify_existing:${cleanEmail}`
    if (isPasswordCheckLocked(attemptKey)) {
      return { success: false, error: msg.wrongPassword }
    }

    const supabase = await getSupabase()
    const users = await findUsersByExactEmail(
      supabase,
      cleanEmail,
      'id, name, email, phone, password_hash, status, is_verified'
    )

    const matched = users.find((u) => verifyPassword(password, u.password_hash))

    if (!matched) {
      recordPasswordCheckFailure(attemptKey)
      return { success: false, error: msg.wrongPassword }
    }

    if (isSuspendedStatus(matched.status)) {
      return { success: false, error: msg.unauthorized || msg.wrongPassword }
    }

    clearPasswordCheckFailures(attemptKey)
    await setUserSession(matched.id, matched.password_hash)
    await saveUserPreferredLocale(supabase, matched.id, locale, {
      onlyIfEmpty: true,
    })

    return {
      success: true,
      user: {
        id: matched.id,
        name: matched.name,
        email: matched.email,
        phone: matched.phone,
        emailVerified: Boolean(matched.is_verified),
      },
    }
  } catch {
    return { success: false, error: msg.unexpected }
  }
}

export async function sendSellerRecoveryLinkAction(payload: {
  userId?: string
  email?: string
  unitId?: string
}) {
  const { t: msg, dir } = await getFormsDict()
  try {
    const supabase = await getSupabase()
    let targetUser: any = null

    const verifiedHandleUserId = parseSignedRecoveryHandle(payload.userId)
    if (verifiedHandleUserId) {
      const { data } = await supabase
        .from('users')
        .select('id, name, email, status, otp_code, otp_expiry, phone_verified')
        .eq('id', verifiedHandleUserId)
        .maybeSingle()
      targetUser = data
    } else if (payload.email) {
      const users = await findUsersByExactEmail(
        supabase,
        payload.email,
        'id, name, email, status, otp_code, otp_expiry, phone_verified'
      )
      targetUser = users[0]
    }

    if (
      !targetUser ||
      !targetUser.email ||
      isSuspendedStatus(targetUser.status)
    ) {
      return { success: false, error: msg.emailNotFound }
    }

    // حماية من تكرار الإرسال السريع (Cooldown لمدة 60 ثانية)
    if (targetUser.otp_expiry) {
      const remainingMs = new Date(targetUser.otp_expiry).getTime() - Date.now()
      if (remainingMs > 59 * 60 * 1000) {
        return { success: true }
      }
    }

    const siteUrl = DEFAULT_SITE_URL
    const oneTimeToken = randomBytes(24).toString('hex')
    const expiryIso = new Date(Date.now() + 60 * 60 * 1000).toISOString()

    const parsed = parseStoredOtpField(targetUser.otp_code)
    await supabase
      .from('users')
      .update({
        otp_code: formatStoredOtpField({
          hasPhoneOk: Boolean(targetUser.phone_verified) || parsed.hasPhoneOk,
          otp: oneTimeToken,
        }),
        otp_expiry: expiryIso,
      })
      .eq('id', targetUser.id)

    const safeUnitId =
      payload.unitId && UUID_REGEX.test(payload.unitId) ? payload.unitId : ''
    const nextUrl = safeUnitId
      ? `/sell?editUnitId=${encodeURIComponent(safeUnitId)}`
      : '/account'
    const resetLink = `${siteUrl}/set-password?token_hash=${encodeURIComponent(oneTimeToken)}&next=${encodeURIComponent(nextUrl)}`

    await sendNotificationEmail({
      to: targetUser.email,
      senderName: msg.emailSenderName,
      subject: msg.recoveryEmailSubject,
      html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.8; color: #0f1d40;">
               <p>${msg.recoveryEmailPrompt}:</p>
               <p style="margin: 18px 0;">
                 <a href="${resetLink}" style="color: #007a5a; font-weight: bold; word-break: break-all;">${resetLink}</a>
               </p>
             </div>`,
    })

    return { success: true }
  } catch {
    return { success: false, error: msg.sendLinkFailed }
  }
}

export async function setNewPasswordFromTokenAction(payload: {
  tokenHash: string
  newPassword: string
}) {
  const { t: msg } = await getFormsDict()
  try {
    const cleanPass = String(payload.newPassword || '').slice(0, 128)
    if (!cleanPass || cleanPass.length < 8) {
      return { success: false, error: msg.shortPassword }
    }

    const cleanToken = String(payload.tokenHash || '').trim()
    // السماح حصراً بالتوكن أحادي الاستخدام المخزّن في قاعدة البيانات لمنع إعادة استخدام الروابط (Replay)
    if (!/^[0-9a-fA-F]{48}$/.test(cleanToken)) {
      return { success: false, error: msg.invalidLink }
    }

    const supabase = await getSupabase()
    const { data: userByToken } = await supabase
      .from('users')
      .select('id, status, otp_code, otp_expiry, phone_verified')
      .or(`otp_code.eq.${cleanToken},otp_code.eq.PHONE_OK|${cleanToken}`)
      .maybeSingle()

    if (
      !userByToken ||
      isSuspendedStatus(userByToken.status) ||
      !userByToken.otp_expiry ||
      new Date(userByToken.otp_expiry) < new Date()
    ) {
      return { success: false, error: msg.expiredLink }
    }

    const parsed = parseStoredOtpField(userByToken.otp_code)
    if (!parsed.otp || !safeEqualString(parsed.otp, cleanToken)) {
      return { success: false, error: msg.invalidLink }
    }

    const targetUserId = String(userByToken.id)
    const newHash = hashPassword(cleanPass)
    const hasPhoneOk = Boolean(userByToken.phone_verified) || parsed.hasPhoneOk

    // حذف التوكن فوراً بعد الاستخدام مع الحفاظ على علامة توثيق الهاتف
    const { error } = await supabase
      .from('users')
      .update({
        password_hash: newHash,
        is_verified: true,
        status: 'active',
        otp_code: formatStoredOtpField({ hasPhoneOk, otp: null }),
        otp_expiry: null,
      })
      .eq('id', targetUserId)

    if (error) {
      return { success: false, error: msg.updatePassFailed }
    }

    await upsertUserVerificationMeta(supabase, targetUserId, {
      emailVerified: true,
    })

    await setUserSession(targetUserId, newHash)

    return {
      success: true,
      unitId: '',
    }
  } catch {
    return { success: false, error: msg.unexpected }
  }
}