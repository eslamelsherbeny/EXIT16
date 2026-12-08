"use server"

import { cookies } from "next/headers"
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto"
import { revalidatePath } from "next/cache"
import {
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from "@/lib/auth/session"
import { getServerI18n } from "@/lib/i18n/server-dictionary"
import { validateInternationalE164Phone } from "@/lib/utils/phone-validation"
import { upsertUserVerificationMeta } from "@/lib/utils/form-helpers"
import {
  parseStoredLocale,
  saveUserPreferredLocale,
} from "@/lib/i18n/user-locale"
import {
  DEFAULT_SITE_URL,
  formatPrimaryPhone,
  getAuthActionsDict,
  getPhoneVariants,
  getSessionSecret,
  getSupabase,
  hashPassword,
  normalizeEmail,
  sanitizeText,
  sendSystemEmail,
  setUserSessionCookie,
  signOtpToken,
  verifyPassword,
  verifySignedOtpToken,
  verifyTurnstileOnServer,
} from "@/lib/auth/admin-auth"

const OTP_MAX_ATTEMPTS = 5
const LOGIN_MAX_ATTEMPTS = 10
const RESET_TICKET_COOKIE = "reset_flow_ticket"

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

// منع رموز البحث الشاملة (% و *) في البريد الإلكتروني
const SAFE_EMAIL_REGEX = /^[^\s@%*]+@[^\s@%*]+\.[^\s@%*]+$/

const loginFailedAttemptsMap = new Map<
  string,
  { count: number; resetAt: number }
>()

function generateSecureOTP(): string {
  return String(randomInt(100000, 1000000))
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8")
  const bufB = Buffer.from(b, "utf8")
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function escapeEmailHtml(val: unknown): string {
  return String(val || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function escapeLikePattern(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")
}

function isSafeEmailFormat(email: string): boolean {
  return Boolean(email) && email.length <= 160 && SAFE_EMAIL_REGEX.test(email)
}

// بحث آمن عن البريد يمنع Wildcard Injection مع دعم البريد المختلط الأحرف
async function findUsersByExactEmail(
  supabase: any,
  rawEmail: string,
  columns: string
): Promise<any[]> {
  const cleanEmail = normalizeEmail(rawEmail)
  if (!isSafeEmailFormat(cleanEmail)) return []

  const selectCols = columns.includes("email") ? columns : `${columns}, email`
  const { data } = await supabase
    .from("users")
    .select(selectCols)
    .ilike("email", escapeLikePattern(cleanEmail))
    .order("created_at", { ascending: false })
    .limit(5)

  return (data || []).filter(
    (u: any) => normalizeEmail(String(u.email || "")) === cleanEmail
  )
}

// قراءة وتخزين كود OTP وعدد المحاولات الفاشلة بشكل دائم داخل قاعدة البيانات
function parseStoredOtpField(raw?: string | null): {
  hasPhoneOk: boolean
  otp: string
  attempts: number
} {
  const str = String(raw || "").trim()
  if (!str) return { hasPhoneOk: false, otp: "", attempts: 0 }

  const tokens = str
    .split("|")
    .map((p) => p.trim())
    .filter(Boolean)

  let hasPhoneOk = false
  let otp = ""
  let attempts = 0

  for (const tk of tokens) {
    if (tk === "PHONE_OK") {
      hasPhoneOk = true
    } else if (tk.startsWith("ATT:")) {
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
  if (params.hasPhoneOk) parts.push("PHONE_OK")
  const cleanOtp = String(params.otp || "").trim()
  if (cleanOtp) {
    parts.push(cleanOtp)
    if (params.attempts && params.attempts > 0) {
      parts.push(`ATT:${Math.floor(params.attempts)}`)
    }
  }
  return parts.length > 0 ? parts.join("|") : null
}

function isSuspendedStatus(status?: string | null): boolean {
  return String(status || "active").trim().toLowerCase() === "suspended"
}

function isLoginLockedOut(key: string): boolean {
  const rec = loginFailedAttemptsMap.get(key)
  if (!rec) return false
  if (Date.now() > rec.resetAt) {
    loginFailedAttemptsMap.delete(key)
    return false
  }
  return rec.count >= LOGIN_MAX_ATTEMPTS
}

function recordLoginFailure(key: string) {
  const now = Date.now()
  if (loginFailedAttemptsMap.size > 2000) {
    for (const [k, v] of loginFailedAttemptsMap.entries()) {
      if (now > v.resetAt) loginFailedAttemptsMap.delete(k)
    }
  }
  const rec = loginFailedAttemptsMap.get(key)
  if (!rec || now > rec.resetAt) {
    loginFailedAttemptsMap.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 })
    return
  }
  rec.count += 1
}

function clearLoginFailures(key: string) {
  loginFailedAttemptsMap.delete(key)
}

// تذكرة موقّعة مؤقتة (20 دقيقة) تُمنح فقط بعد اجتياز Cloudflare Turnstile للسماح بزر "إعادة إرسال الكود" بأمان
function signResetFlowTicket(email: string, expiresAt: number): string {
  const cleanEmail = normalizeEmail(email)
  const sig = createHmac("sha256", getSessionSecret())
    .update(`reset_ticket:${cleanEmail}:${expiresAt}`)
    .digest("hex")
    .slice(0, 32)
  return `${expiresAt}.${sig}`
}

function verifyResetFlowTicket(email: string, cookieVal?: string): boolean {
  if (!cookieVal || !cookieVal.includes(".")) return false
  const [expStr, sig] = cookieVal.split(".")
  const exp = Number(expStr)
  if (!exp || Number.isNaN(exp) || Date.now() > exp || !sig) return false
  const expectedSig = signResetFlowTicket(email, exp).split(".")[1]
  return safeEqualString(sig, expectedSig)
}

async function getVerifiedAuthSessionUser(supabase: any) {
  const cookieStore = await cookies()
  const rawSession = cookieStore.get("user_session")?.value
  const sessionUserId = extractUserIdFromCookie(rawSession)

  if (!rawSession || !sessionUserId) return null

  const { data: user } = await supabase
    .from("users")
    .select(
      "id, name, email, phone, role, status, password_hash, is_verified, phone_verified, otp_code, otp_expiry"
    )
    .eq("id", sessionUserId)
    .maybeSingle()

  if (!user || isSuspendedStatus(user.status)) return null

  const check = parseAndVerifySessionCookie(rawSession, user.password_hash)
  if (!check.valid) return null

  return user
}

export type AuthResult = {
  success: boolean
  error?: string
  redirectTo?: string
}

export async function loginAction(formData: FormData): Promise<AuthResult> {
  const { t: msg, dir, locale } = await getAuthActionsDict()

  const rawInput = sanitizeText(
    formData.get("emailOrPhone") || formData.get("email"),
    160
  )
  const password = String(formData.get("password") || "").slice(0, 128)
  const nextUrl = sanitizeText(formData.get("nextUrl"), 120)

  if (!rawInput || !password) {
    return {
      success: false,
      error: msg.missingLogin,
    }
  }

  const loginAttemptKey = `login:${rawInput.toLowerCase()}`
  if (isLoginLockedOut(loginAttemptKey)) {
    return {
      success: false,
      error: msg.turnstile || msg.wrongPassword,
    }
  }

  const turnstileToken = formData.get("cf_turnstile_response") as string | null
  const isHuman = await verifyTurnstileOnServer(turnstileToken)
  if (!isHuman) {
    return {
      success: false,
      error: msg.turnstile,
    }
  }

  const supabase = await getSupabase()
  let candidates: any[] = []

  if (rawInput.includes("@")) {
    candidates = await findUsersByExactEmail(
      supabase,
      rawInput,
      "id, name, email, phone, password_hash, status, role"
    )
  } else {
    const phoneVariants = getPhoneVariants(rawInput)
    const { data } = await supabase
      .from("users")
      .select("id, name, email, phone, password_hash, status, role")
      .in("phone", phoneVariants)
      .order("created_at", { ascending: false })
      .limit(5)
    candidates = data || []

    if (candidates.length === 0) {
      const pureDigits = rawInput.replace(/\D/g, "")
      if (pureDigits.length >= 8) {
        const tail = pureDigits.slice(-8)
        const { data: tailData } = await supabase
          .from("users")
          .select("id, name, email, phone, password_hash, status, role")
          .ilike("phone", `%${tail}`)
          .limit(5)
        candidates = (tailData || []).filter((u: any) =>
          String(u.phone || "")
            .replace(/\D/g, "")
            .endsWith(tail)
        )
      }
    }
  }

  const matchedUser = candidates.find((u) =>
    verifyPassword(password, u.password_hash)
  )

  // رسالة موحّدة لمنع كشف وجود الحسابات (User Enumeration)
  if (!matchedUser) {
    recordLoginFailure(loginAttemptKey)
    return {
      success: false,
      error: msg.wrongPassword,
    }
  }

  if (isSuspendedStatus(matchedUser.status)) {
    return {
      success: false,
      error: msg.suspended,
    }
  }

  const cleanRole = String(matchedUser.role || "user")
    .replace(/[\r\n\s]+/g, "")
    .toLowerCase()
  const userStatusNorm = String(matchedUser.status || "active")
    .trim()
    .toLowerCase()
  const isActiveStaff =
    userStatusNorm !== "deletion_pending" &&
    (cleanRole === "owner" ||
      cleanRole === "admin" ||
      cleanRole === "moderator" ||
      cleanRole === "sales")

  if (nextUrl.toLowerCase().startsWith("/admin") && !isActiveStaff) {
    return {
      success: false,
      error: msg.noAdminAccess,
    }
  }

  clearLoginFailures(loginAttemptKey)
  await setUserSessionCookie(matchedUser.id, matchedUser.password_hash)
  await saveUserPreferredLocale(supabase, matchedUser.id, locale, {
    onlyIfEmpty: true,
  })

  if (matchedUser.email) {
    sendSystemEmail({
      to: matchedUser.email.trim(),
      senderName: msg.emailSenderName,
      subject: msg.loginEmailSubject,
      html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.6;">
              <h2 style="color: #101A2B;">${msg.loginEmailGreeting} ${escapeEmailHtml(matchedUser.name || msg.dearUser)} 👋</h2>
              <p>${msg.loginEmailBody}</p>
             </div>`,
    }).catch(() => {})
  }

  const isSafeInternalUrl =
    Boolean(nextUrl) &&
    nextUrl.startsWith("/") &&
    !nextUrl.startsWith("//") &&
    !nextUrl.startsWith("/\\")
  const targetRedirect = isSafeInternalUrl ? nextUrl : "/account"

  revalidatePath("/", "layout")
  revalidatePath("/account", "layout")
  revalidatePath("/admin", "layout")

  return {
    success: true,
    redirectTo: targetRedirect,
  }
}

export async function registerAction(formData: FormData): Promise<AuthResult> {
  const [{ t: msg, dir }, { locale, dict }] = await Promise.all([
    getAuthActionsDict(),
    getServerI18n(),
  ])

  const name = sanitizeText(
    formData.get("name") || formData.get("full-name"),
    120
  )
  const email = normalizeEmail(String(formData.get("email") || ""))
  const rawPhone = sanitizeText(formData.get("phone"), 30)
  const password = String(formData.get("password") || "").slice(0, 128)
  const country = sanitizeText(formData.get("country") || "GE", 5).toUpperCase()

  if (
    !name ||
    name.length < 2 ||
    !isSafeEmailFormat(email) ||
    !password ||
    password.length < 8
  ) {
    return {
      success: false,
      error: msg.fillAllRegister,
    }
  }

  const rawFormattedPhone = formatPrimaryPhone(rawPhone)
  const phoneCheck = validateInternationalE164Phone(
    rawFormattedPhone,
    country,
    locale,
    (dict.common as Record<string, any>)?.phoneValidation
  )

  if (!phoneCheck.valid) {
    return {
      success: false,
      error: phoneCheck.error || msg.fillAllRegister,
    }
  }

  const turnstileToken = formData.get("cf_turnstile_response") as string | null
  const isHuman = await verifyTurnstileOnServer(turnstileToken)
  if (!isHuman) {
    return {
      success: false,
      error: msg.turnstile,
    }
  }

  const formattedPhone = phoneCheck.e164
  const phoneVariants = getPhoneVariants(formattedPhone)

  const supabase = await getSupabase()

  const [existingEmails, { data: existingPhones }] = await Promise.all([
    findUsersByExactEmail(supabase, email, "id, email"),
    supabase.from("users").select("id").in("phone", phoneVariants).limit(1),
  ])

  if (existingEmails.length > 0) {
    return {
      success: false,
      error: msg.emailExists,
    }
  }
  if ((existingPhones?.length || 0) > 0) {
    return {
      success: false,
      error: msg.phoneExists,
    }
  }

  const hash = hashPassword(password)
  const verifyToken = randomBytes(24).toString("hex")
  const verifyExpiry = new Date(
    Date.now() + 7 * 24 * 60 * 60 * 1000
  ).toISOString()

  const { data: newUser, error } = await supabase
    .from("users")
    .insert({
      name,
      email,
      phone: formattedPhone,
      password_hash: hash,
      country,
      role: "user",
      status: "active",
    })
    .select("id")
    .single()

  if (error || !newUser) {
    return {
      success: false,
      error: msg.registerFailed,
    }
  }

  try {
    await supabase
      .from("users")
      .update({
        otp_code: verifyToken,
        otp_expiry: verifyExpiry,
        is_verified: false,
        status: "active",
        country,
      })
      .eq("id", newUser.id)
  } catch {}

  await setUserSessionCookie(newUser.id, hash)
  await saveUserPreferredLocale(supabase, newUser.id, locale)

  const verifyLink = `${DEFAULT_SITE_URL}/login?verified=1&email=${encodeURIComponent(email)}&token=${verifyToken}`

  sendSystemEmail({
    to: email,
    senderName: msg.emailSenderName,
    subject: msg.welcomeEmailSubject,
    html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.7; color: #0a1122;">
            <h2 style="color: #101A2B;">${msg.welcomeEmailGreeting} ${escapeEmailHtml(name)} 🏠</h2>
            <p>${msg.welcomeEmailBody}</p>
            <div style="margin: 22px 0;">
              <a href="${verifyLink}" style="display: inline-block; background-color: #007a5a; color: #ffffff; padding: 12px 26px; text-decoration: none; border-radius: 10px; font-weight: bold;">
                ${msg.welcomeEmailBtn}
              </a>
            </div>
           </div>`,
  }).catch(() => {})

  revalidatePath("/", "layout")
  revalidatePath("/account", "layout")
  return {
    success: true,
    redirectTo: "/account",
  }
}

export async function forgotPasswordAction(
  formData: FormData
): Promise<AuthResult> {
  const { t: msg, dir } = await getAuthActionsDict()
  const email = normalizeEmail(String(formData.get("email") || ""))

  if (!isSafeEmailFormat(email)) {
    return { success: false, error: msg.enterEmail }
  }

  const cookieStore = await cookies()
  const turnstileToken = formData.get("cf_turnstile_response") as string | null
  const isResend = formData.get("is_resend") === "1"

  // إلزام Turnstile دائماً، ولا يُسمح بإعادة الإرسال بدونه إلا بتذكرة موقّعة من نفس المتصفح بعد اجتيازه سابقاً
  if (isResend && turnstileToken === null) {
    const existingTicket = cookieStore.get(RESET_TICKET_COOKIE)?.value
    if (!verifyResetFlowTicket(email, existingTicket)) {
      return { success: false, error: msg.turnstile }
    }
  } else {
    const isHuman = await verifyTurnstileOnServer(turnstileToken)
    if (!isHuman) {
      return { success: false, error: msg.turnstile }
    }
  }

  const supabase = await getSupabase()
  const users = await findUsersByExactEmail(
    supabase,
    email,
    "id, name, email, status, otp_code, otp_expiry"
  )

  const user = users[0]
  if (!user) {
    return { success: false, error: msg.emailNotFound }
  }

  if (isSuspendedStatus(user.status)) {
    return { success: false, error: msg.suspended }
  }

  const isProd = process.env.NODE_ENV === "production"
  const ticketExp = Date.now() + 20 * 60 * 1000
  cookieStore.set(RESET_TICKET_COOKIE, signResetFlowTicket(email, ticketExp), {
    path: "/",
    maxAge: 20 * 60,
    sameSite: "lax",
    secure: isProd,
    httpOnly: true,
  })

  // حماية من إغراق البريد (Cooldown لمدة 60 ثانية بين كل كود والآخر)
  if (user.otp_expiry) {
    const remainingMs = new Date(user.otp_expiry).getTime() - Date.now()
    if (remainingMs > 14 * 60 * 1000 && remainingMs <= 15 * 60 * 1000) {
      return { success: true }
    }
  }

  const otp = generateSecureOTP()
  const expiresAt = Date.now() + 15 * 60 * 1000
  const expiryIso = new Date(expiresAt).toISOString()

  const signedToken = signOtpToken(email, otp, expiresAt)

  cookieStore.set("reset_otp_session", signedToken, {
    path: "/",
    maxAge: 15 * 60,
    sameSite: "lax",
    secure: isProd,
    httpOnly: true,
  })

  try {
    const parsed = parseStoredOtpField(user.otp_code)
    await supabase
      .from("users")
      .update({
        otp_code: formatStoredOtpField({
          hasPhoneOk: parsed.hasPhoneOk,
          otp,
          attempts: 0,
        }),
        otp_expiry: expiryIso,
      })
      .eq("id", user.id)
  } catch {}

  const emailSent = await sendSystemEmail({
    to: user.email || email,
    senderName: msg.emailSenderName,
    subject: `${otp} — ${msg.otpEmailSubject}`,
    html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.6;">
            <h2 style="color: #101A2B;">${msg.otpEmailGreeting} ${escapeEmailHtml(user.name || msg.dearUser)}</h2>
            <p>${msg.otpEmailBody}</p>
            <div style="background: #f4f6f8; padding: 15px; border-radius: 12px; text-align: center; margin: 20px 0;">
              <h1 style="color: #105C50; letter-spacing: 6px; margin: 0; font-size: 32px;">${otp}</h1>
            </div>
           </div>`,
  })

  if (!emailSent) {
    return { success: false, error: msg.emailSendFailed }
  }

  return { success: true }
}

export async function verifyOtpAction(
  email: string,
  otp: string
): Promise<AuthResult> {
  const { t: msg } = await getAuthActionsDict()
  const cleanEmail = normalizeEmail(email)
  const cleanOtp = sanitizeText(otp, 10).replace(/\D/g, "")

  if (!isSafeEmailFormat(cleanEmail) || cleanOtp.length !== 6) {
    return { success: false, error: msg.enterValidOtp }
  }

  const supabase = await getSupabase()
  const users = await findUsersByExactEmail(
    supabase,
    cleanEmail,
    "id, email, status, otp_code, otp_expiry"
  )

  const user = users[0]
  if (!user) {
    return {
      success: false,
      error: msg.invalidOtp,
    }
  }

  if (isSuspendedStatus(user.status)) {
    return { success: false, error: msg.suspended }
  }

  const cookieStore = await cookies()
  const stored = parseStoredOtpField(user.otp_code)

  // التحقق أولاً من وجود كود فعّال وعدم تجاوز حد المحاولات في قاعدة البيانات
  if (
    !stored.otp ||
    stored.otp.length !== 6 ||
    stored.attempts >= OTP_MAX_ATTEMPTS ||
    !user.otp_expiry ||
    new Date(user.otp_expiry) < new Date()
  ) {
    cookieStore.delete("reset_otp_session")
    return {
      success: false,
      error: msg.otpExpired,
    }
  }

  const otpCookie = cookieStore.get("reset_otp_session")?.value
  const cookieCheck = verifySignedOtpToken(cleanEmail, cleanOtp, otpCookie)

  if (cookieCheck.expired) {
    return {
      success: false,
      error: msg.otpExpired,
    }
  }

  if (cookieCheck.valid || safeEqualString(stored.otp, cleanOtp)) {
    return { success: true }
  }

  // تسجيل المحاولة الفاشلة بشكل دائم في قاعدة البيانات لمنع التخمين المتوازي
  const nextAttempts = stored.attempts + 1
  if (nextAttempts >= OTP_MAX_ATTEMPTS) {
    try {
      await supabase
        .from("users")
        .update({
          otp_code: formatStoredOtpField({
            hasPhoneOk: stored.hasPhoneOk,
            otp: null,
          }),
          otp_expiry: null,
        })
        .eq("id", user.id)
    } catch {}
    cookieStore.delete("reset_otp_session")
    return { success: false, error: msg.otpExpired }
  }

  try {
    await supabase
      .from("users")
      .update({
        otp_code: formatStoredOtpField({
          hasPhoneOk: stored.hasPhoneOk,
          otp: stored.otp,
          attempts: nextAttempts,
        }),
      })
      .eq("id", user.id)
  } catch {}

  return { success: false, error: msg.invalidOtp }
}

export async function resetPasswordAction(
  email: string,
  otp: string,
  newPassword: string
): Promise<AuthResult> {
  const { t: msg } = await getAuthActionsDict()
  const cleanEmail = normalizeEmail(email)
  const cleanOtp = sanitizeText(otp, 10).replace(/\D/g, "")
  const cleanPass = String(newPassword || "").slice(0, 128)

  if (!cleanPass || cleanPass.length < 8) {
    return {
      success: false,
      error: msg.shortPassword,
    }
  }

  const otpVerification = await verifyOtpAction(cleanEmail, cleanOtp)
  if (!otpVerification.success) return otpVerification

  const supabase = await getSupabase()
  const users = await findUsersByExactEmail(
    supabase,
    cleanEmail,
    "id, email, status, otp_code"
  )

  const targetUser = users[0]
  if (!targetUser || isSuspendedStatus(targetUser.status)) {
    return {
      success: false,
      error: msg.updatePassFailed,
    }
  }

  const newHash = hashPassword(cleanPass)
  const parsed = parseStoredOtpField(targetUser.otp_code)

  const { error } = await supabase
    .from("users")
    .update({
      password_hash: newHash,
      otp_code: formatStoredOtpField({
        hasPhoneOk: parsed.hasPhoneOk,
        otp: null,
      }),
      otp_expiry: null,
      is_verified: true,
    })
    .eq("id", targetUser.id)

  if (error) {
    return {
      success: false,
      error: msg.updatePassFailed,
    }
  }

  try {
    await upsertUserVerificationMeta(supabase, targetUser.id, {
      emailVerified: true,
    })
  } catch {}

  const cookieStore = await cookies()
  cookieStore.delete("reset_otp_session")
  cookieStore.delete(RESET_TICKET_COOKIE)
  cookieStore.delete("user_session")
  cookieStore.delete("session_hint")

  return { success: true }
}

export async function verifyAccountAction(
  email: string,
  token?: string
): Promise<AuthResult> {
  const { t: msg } = await getAuthActionsDict()
  const cleanEmail = normalizeEmail(email)
  const cleanToken = sanitizeText(token, 100)
  if (!isSafeEmailFormat(cleanEmail) || !cleanToken || cleanToken.length < 6) {
    return { success: false, error: msg.invalidLink }
  }

  const supabase = await getSupabase()
  const users = await findUsersByExactEmail(
    supabase,
    cleanEmail,
    "id, email, status, otp_code, otp_expiry, is_verified"
  )

  const user = users[0]
  if (!user || isSuspendedStatus(user.status)) {
    return { success: false, error: msg.accountNotFound }
  }

  if (user.is_verified) {
    return { success: true }
  }

  const stored = parseStoredOtpField(user.otp_code)

  if (
    !stored.otp ||
    stored.attempts >= OTP_MAX_ATTEMPTS ||
    (user.otp_expiry && new Date(user.otp_expiry) < new Date())
  ) {
    return { success: false, error: msg.otpExpired }
  }

  if (!safeEqualString(stored.otp, cleanToken)) {
    const nextAttempts = stored.attempts + 1
    try {
      if (nextAttempts >= OTP_MAX_ATTEMPTS) {
        await supabase
          .from("users")
          .update({
            otp_code: formatStoredOtpField({
              hasPhoneOk: stored.hasPhoneOk,
              otp: null,
            }),
            otp_expiry: null,
          })
          .eq("id", user.id)
      } else {
        await supabase
          .from("users")
          .update({
            otp_code: formatStoredOtpField({
              hasPhoneOk: stored.hasPhoneOk,
              otp: stored.otp,
              attempts: nextAttempts,
            }),
          })
          .eq("id", user.id)
      }
    } catch {}
    return { success: false, error: msg.invalidLink }
  }

  const currentSt = String(user.status || "active").trim().toLowerCase()
  const nextStatus =
    currentSt === "deletion_pending" ? "deletion_pending" : "active"

  await supabase
    .from("users")
    .update({
      is_verified: true,
      otp_code: formatStoredOtpField({
        hasPhoneOk: stored.hasPhoneOk,
        otp: null,
      }),
      otp_expiry: null,
      status: nextStatus,
    })
    .eq("id", user.id)

  await upsertUserVerificationMeta(supabase, user.id, {
    emailVerified: true,
  })

  revalidatePath("/admin/users")
  revalidatePath("/admin/properties")
  revalidatePath("/admin/leads")
  revalidatePath("/account")
  return { success: true }
}

export async function sendInlineEmailOtpAction(
  _targetEmail?: string
): Promise<{
  success: boolean
  maskedEmail?: string
  error?: string
}> {
  const { t: msg, dir } = await getAuthActionsDict()
  try {
    const supabase = await getSupabase()
    const user = await getVerifiedAuthSessionUser(supabase)

    if (!user) {
      return {
        success: false,
        error: msg.accountNotFound,
      }
    }

    const emailToUse = normalizeEmail(user.email || "")
    if (!isSafeEmailFormat(emailToUse)) {
      return {
        success: false,
        error: msg.emailNotFound,
      }
    }

    if (user.otp_expiry) {
      const remainingMs = new Date(user.otp_expiry).getTime() - Date.now()
      if (remainingMs > 14 * 60 * 1000 && remainingMs <= 15 * 60 * 1000) {
        return { success: true }
      }
    }

    const otp = generateSecureOTP()
    const expiresAt = Date.now() + 15 * 60 * 1000
    const expiryIso = new Date(expiresAt).toISOString()

    const cookieStore = await cookies()
    const signedToken = signOtpToken(emailToUse, otp, expiresAt)
    const isProd = process.env.NODE_ENV === "production"

    cookieStore.set("reset_otp_session", signedToken, {
      path: "/",
      maxAge: 15 * 60,
      sameSite: "lax",
      secure: isProd,
      httpOnly: true,
    })

    const parsed = parseStoredOtpField(user.otp_code)
    try {
      await supabase
        .from("users")
        .update({
          otp_code: formatStoredOtpField({
            hasPhoneOk: Boolean(user.phone_verified) || parsed.hasPhoneOk,
            otp,
            attempts: 0,
          }),
          otp_expiry: expiryIso,
        })
        .eq("id", user.id)
    } catch {}

    const verifyLink = `${DEFAULT_SITE_URL}/login?verified=1&email=${encodeURIComponent(emailToUse)}&token=${otp}`
    const subject = `${otp} — ${msg.otpEmailSubject}`

    const html = `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.8; color: #0a1122; max-width: 540px; margin: 0 auto;">
      <h2 style="color: #0a1122;">${msg.otpEmailGreeting} ${escapeEmailHtml(user.name || "")} 👋</h2>
      <p>${msg.otpEmailBody}</p>
      <div style="background: #eaf8f2; border: 2px solid #007a5a; padding: 16px; border-radius: 14px; text-align: center; margin: 20px 0;">
        <h1 style="color: #007a5a; letter-spacing: 8px; margin: 0; font-size: 32px; font-family: monospace;">${otp}</h1>
      </div>
      <p style="font-size: 13px; color: #475569;">${msg.inlineOneClickHint || msg.welcomeEmailBody}</p>
      <p style="margin: 16px 0;">
        <a href="${verifyLink}" style="display: inline-block; background: #0a1122; color: #ffffff; padding: 10px 22px; border-radius: 10px; text-decoration: none; font-weight: bold; font-size: 13px;">
          ${msg.welcomeEmailBtn}
        </a>
      </p>
    </div>`

    const sent = await sendSystemEmail({
      to: emailToUse,
      senderName: msg.emailSenderName,
      subject,
      html,
    })

    if (!sent) {
      return {
        success: false,
        error: msg.emailSendFailed,
      }
    }

    return {
      success: true,
    }
  } catch {
    return {
      success: false,
      error: msg.emailSendFailed,
    }
  }
}

export async function verifyInlineEmailOtpAction(
  otp: string,
  _targetEmail?: string
): Promise<{
  success: boolean
  error?: string
}> {
  const { t: msg } = await getAuthActionsDict()
  try {
    const cleanOtp = sanitizeText(otp, 10).replace(/\D/g, "")
    if (cleanOtp.length !== 6) {
      return {
        success: false,
        error: msg.enterValidOtp,
      }
    }

    const supabase = await getSupabase()
    const user = await getVerifiedAuthSessionUser(supabase)

    if (!user) {
      return {
        success: false,
        error: msg.accountNotFound,
      }
    }

    const cookieStore = await cookies()
    const stored = parseStoredOtpField(user.otp_code)

    if (
      !stored.otp ||
      stored.otp.length !== 6 ||
      stored.attempts >= OTP_MAX_ATTEMPTS ||
      !user.otp_expiry ||
      new Date(user.otp_expiry) < new Date()
    ) {
      cookieStore.delete("reset_otp_session")
      return { success: false, error: msg.otpExpired }
    }

    const emailToUse = normalizeEmail(user.email || "")
    const otpCookie = cookieStore.get("reset_otp_session")?.value
    const cookieCheck = verifySignedOtpToken(emailToUse, cleanOtp, otpCookie)

    const isValid =
      cookieCheck.valid || safeEqualString(stored.otp, cleanOtp)

    if (!isValid) {
      const nextAttempts = stored.attempts + 1
      if (nextAttempts >= OTP_MAX_ATTEMPTS) {
        await supabase
          .from("users")
          .update({
            otp_code: formatStoredOtpField({
              hasPhoneOk: Boolean(user.phone_verified) || stored.hasPhoneOk,
              otp: null,
            }),
            otp_expiry: null,
          })
          .eq("id", user.id)
        cookieStore.delete("reset_otp_session")
        return { success: false, error: msg.otpExpired }
      }

      await supabase
        .from("users")
        .update({
          otp_code: formatStoredOtpField({
            hasPhoneOk: Boolean(user.phone_verified) || stored.hasPhoneOk,
            otp: stored.otp,
            attempts: nextAttempts,
          }),
        })
        .eq("id", user.id)

      return {
        success: false,
        error: msg.invalidOtp,
      }
    }

    const hadPhoneOk = Boolean(user.phone_verified) || stored.hasPhoneOk

    await supabase
      .from("users")
      .update({
        is_verified: true,
        otp_code: formatStoredOtpField({
          hasPhoneOk: hadPhoneOk,
          otp: null,
        }),
        otp_expiry: null,
      })
      .eq("id", user.id)

    await upsertUserVerificationMeta(supabase, user.id, {
      emailVerified: true,
    })
    cookieStore.delete("reset_otp_session")

    revalidatePath("/sell")
    revalidatePath("/account")
    revalidatePath("/admin/properties")
    revalidatePath("/admin/leads")
    revalidatePath("/admin/users")

    return { success: true }
  } catch {
    return {
      success: false,
      error: msg.invalidOtp,
    }
  }
}

export async function markUserPhoneVerifiedAction(payload?: {
  userId?: string
  unitId?: string
  leadId?: string
}): Promise<{ success: boolean }> {
  try {
    const supabase = await getSupabase()
    const caller = await getVerifiedAuthSessionUser(supabase)

    if (!caller) return { success: false }

    const callerStatus = String(caller.status || "active")
      .trim()
      .toLowerCase()
    const callerRole = String(caller.role || "user")
      .trim()
      .toLowerCase()
    const isStaff =
      callerStatus !== "deletion_pending" &&
      (callerRole === "owner" ||
        callerRole === "admin" ||
        callerRole === "moderator" ||
        callerRole === "sales")

    if (!isStaff) {
      return { success: false }
    }

    const rawUserId = String(payload?.userId || "").trim()
    const rawUnitId = String(payload?.unitId || "").trim()
    const rawLeadId = String(payload?.leadId || "").trim()

    let targetUserId = UUID_REGEX.test(rawUserId) ? rawUserId : ""

    if (!targetUserId && UUID_REGEX.test(rawUnitId)) {
      const { data: unit } = await supabase
        .from("sell_requests")
        .select("user_id")
        .eq("id", rawUnitId)
        .maybeSingle()
      if (unit?.user_id) targetUserId = String(unit.user_id)
    }

    if (!targetUserId && UUID_REGEX.test(rawLeadId)) {
      const { data: lead } = await supabase
        .from("buy_requests")
        .select("user_id")
        .eq("id", rawLeadId)
        .maybeSingle()
      if (lead?.user_id) targetUserId = String(lead.user_id)
    }

    if (!targetUserId || !UUID_REGEX.test(targetUserId)) {
      return { success: false }
    }

    const { data: user } = await supabase
      .from("users")
      .select("id, otp_code")
      .eq("id", targetUserId)
      .maybeSingle()

    if (user) {
      const parsed = parseStoredOtpField(user.otp_code)
      const nextOtpCode = formatStoredOtpField({
        hasPhoneOk: true,
        otp: parsed.otp,
        attempts: parsed.attempts,
      })

      const { error: err1 } = await supabase
        .from("users")
        .update({
          phone_verified: true,
          otp_code: nextOtpCode,
        })
        .eq("id", user.id)

      if (err1) {
        await supabase
          .from("users")
          .update({ otp_code: nextOtpCode })
          .eq("id", user.id)
      }
    }

    await upsertUserVerificationMeta(supabase, targetUserId, {
      phoneVerified: true,
    })

    revalidatePath("/sell")
    revalidatePath("/buy")
    revalidatePath("/account")
    revalidatePath("/admin/properties")
    revalidatePath("/admin/leads")
    revalidatePath("/admin/users")

    return { success: true }
  } catch {
    return { success: false }
  }
}

export async function getUserVerificationStatusAction(): Promise<{
  isLoggedIn: boolean
  userId: string
  email: string
  phone: string
  emailVerified: boolean
  phoneVerified: boolean
}> {
  try {
    const supabase = await getSupabase()
    const user = await getVerifiedAuthSessionUser(supabase)

    if (!user) {
      return {
        isLoggedIn: false,
        userId: "",
        email: "",
        phone: "",
        emailVerified: false,
        phoneVerified: false,
      }
    }

    let emailVerified = Boolean(user.is_verified)
    let phoneVerified =
      Boolean(user.phone_verified) ||
      String(user.otp_code || "").includes("PHONE_OK")

    const { data: metaNotif } = await supabase
      .from("notifications")
      .select("message")
      .eq("user_id", user.id)
      .eq("title", "__USER_VERIFICATION_META__")
      .maybeSingle()

    if (metaNotif?.message) {
      try {
        const parsed = JSON.parse(metaNotif.message)
        if (parsed.emailVerified) emailVerified = true
        if (parsed.phoneVerified) phoneVerified = true
      } catch {}
    }

    return {
      isLoggedIn: true,
      userId: user.id,
      email: user.email || "",
      phone: user.phone || "",
      emailVerified,
      phoneVerified,
    }
  } catch {
    return {
      isLoggedIn: false,
      userId: "",
      email: "",
      phone: "",
      emailVerified: false,
      phoneVerified: false,
    }
  }
}

export async function getSessionUserAction() {
  try {
    const cookieStore = await cookies()
    const rawSession = cookieStore.get("user_session")?.value
    const candidateUserId = extractUserIdFromCookie(rawSession)

    if (!rawSession || !candidateUserId) {
      return { isLoggedIn: false, isAdmin: false, name: null, role: null }
    }

    const supabase = await getSupabase()
    const { data: user } = await supabase
      .from("users")
      .select("id, name, role, status, password_hash")
      .eq("id", candidateUserId)
      .maybeSingle()

    if (!user) {
      return { isLoggedIn: false, isAdmin: false, name: null, role: null }
    }

    const check = parseAndVerifySessionCookie(rawSession, user.password_hash)

    if (!check.valid || isSuspendedStatus(user.status)) {
      return { isLoggedIn: false, isAdmin: false, name: null, role: null }
    }

    const userStatusNorm = String(user.status || "active")
      .trim()
      .toLowerCase()
    const role = String(user.role || "user")
      .replace(/[\r\n\s]+/g, "")
      .toLowerCase()
    const isAdmin =
      userStatusNorm !== "deletion_pending" &&
      (role === "owner" ||
        role === "admin" ||
        role === "moderator" ||
        role === "sales")

    return {
      isLoggedIn: true,
      isAdmin,
      name: user.name || null,
      role,
      userId: user.id,
    }
  } catch {
    return { isLoggedIn: false, isAdmin: false, name: null, role: null }
  }
}

export async function syncUserPreferredLocaleAction(
  nextLocale: string
): Promise<{ success: boolean; synced?: boolean }> {
  try {
    const cleanLocale = parseStoredLocale(nextLocale)
    if (!cleanLocale) return { success: false }

    const supabase = await getSupabase()
    const user = await getVerifiedAuthSessionUser(supabase)
    if (!user) return { success: true, synced: false }

    await saveUserPreferredLocale(supabase, String(user.id), cleanLocale)
    return { success: true, synced: true }
  } catch {
    return { success: false }
  }
}