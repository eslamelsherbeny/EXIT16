import { createServerClient } from "@supabase/ssr"
import { cookies } from "next/headers"
import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto"
import { revalidatePath } from "next/cache"
import { sendEmail } from "@/lib/services/mail"

import {
  createSignedSessionToken,
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from "@/lib/auth/session"
import { getServerI18n } from "@/lib/i18n/server-dictionary"

export type StaffRoleCode = "owner" | "admin" | "moderator" | "sales"

export const DEFAULT_SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || "https://dualdealz.com"

const LEGACY_SHA256_REGEX = /^[0-9a-fA-F]{64}$/

export function getSessionSecret(): string {
  const secret =
    process.env.SESSION_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()

  if (secret) return secret

  if (process.env.NODE_ENV === "production") {
    throw new Error("CRITICAL: SESSION_SECRET is not configured in production")
  }
  return "dualdealz-local-dev-only-secret-change-in-prod"
}

export function getEnvSuperAdminEmails(): string[] {
  return String(process.env.SUPER_ADMIN_EMAIL || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

export async function resolveOwnerUserIds(supabase: any): Promise<Set<string>> {
  const envEmails = getEnvSuperAdminEmails()
  const { data: staffUsers } = await supabase
    .from("users")
    .select("id, email, role, created_at")
    .in("role", ["owner", "admin"])
    .order("created_at", { ascending: true })

  const list = staffUsers || []
  const ownerIds = new Set<string>()

  for (const u of list) {
    const uRole = String(u.role || "").trim().toLowerCase()
    const uEmail = String(u.email || "").trim().toLowerCase()
    if (uRole === "owner" || (uEmail && envEmails.includes(uEmail))) {
      ownerIds.add(String(u.id))
    }
  }

  if (ownerIds.size === 0 && list[0]?.id) {
    ownerIds.add(String(list[0].id))
  }

  return ownerIds
}

export async function getSupabase() {
  const cookieStore = await cookies()
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
    }
  )
}

export function normalizeDigits(str: string): string {
  return String(str || "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
}

export function sanitizeText(val: unknown, maxLen = 500): string {
  if (typeof val !== "string") return ""
  return normalizeDigits(val)
    .trim()
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/[<>]/g, "")
    .replace(/javascript:/gi, "")
    .slice(0, maxLen)
}

export function normalizeEmail(email: string): string {
  return sanitizeText(email, 160).toLowerCase()
}

export function formatPrimaryPhone(rawPhone: string): string {
  const digits = sanitizeText(rawPhone, 30)
    .replace(/\s+/g, "")
    .replace(/[^0-9+]/g, "")
  if (!digits) return ""
  if (digits.startsWith("+")) {
    return `+${digits.slice(1).replace(/^0+/, "")}`
  }
  const stripped = digits.replace(/^0+/, "")
  if (
    stripped.startsWith("995") ||
    stripped.startsWith("20") ||
    stripped.startsWith("966") ||
    stripped.startsWith("971") ||
    stripped.startsWith("965") ||
    stripped.startsWith("974")
  ) {
    return `+${stripped}`
  }
  return `+995${stripped}`
}

export function getPhoneVariants(rawPhone: string) {
  const digits = sanitizeText(rawPhone, 30)
    .replace(/\s+/g, "")
    .replace(/[^0-9+]/g, "")
  if (!digits) return []

  const withoutPlus = digits.replace(/^\+/, "")
  const strippedZero = withoutPlus.replace(/^0+/, "")

  const variants = new Set<string>([
    digits,
    withoutPlus,
    `+${withoutPlus}`,
    `0${strippedZero}`,
    `+${strippedZero}`,
    `+995${strippedZero}`,
    `+20${strippedZero}`,
    `+966${strippedZero}`,
    `+971${strippedZero}`,
    `+965${strippedZero}`,
    `+974${strippedZero}`,
    `+7${strippedZero}`,
    `+90${strippedZero}`,
  ])

  for (const code of ["995", "20", "966", "971", "965", "974", "90"]) {
    if (strippedZero.startsWith(code) && strippedZero.length > code.length + 6) {
      const localPart = strippedZero.slice(code.length).replace(/^0+/, "")
      variants.add(`+${code}${localPart}`)
      variants.add(`0${localPart}`)
      variants.add(localPart)
    }
  }

  return Array.from(variants).filter(Boolean)
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex")
  const derived = scryptSync(password, salt, 64).toString("hex")
  return `scrypt$${salt}$${derived}`
}

function safeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8")
  const bufB = Buffer.from(b, "utf8")
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

export function verifyPassword(password: string, stored: string | null) {
  if (!stored || !password) return false
  const cleanStored = stored.trim()
  const cleanPass = password.trim()
  const normPass = normalizeDigits(cleanPass)
  const candidates = Array.from(new Set([password, cleanPass, normPass]))

  try {
    if (cleanStored.startsWith("scrypt$")) {
      const [, salt, expected] = cleanStored.split("$")
      if (!salt || !expected) return false

      for (const candidate of candidates) {
        const actual = scryptSync(candidate, salt, 64).toString("hex")
        if (safeEqualText(actual, expected)) {
          return true
        }
      }
      return false
    }

    // دعم القيم المشفرة بـ SHA-256 القديمة فقط — بدون مقارنة نصية مباشرة لمنع Pass-the-Hash
    if (LEGACY_SHA256_REGEX.test(cleanStored)) {
      const expectedLower = cleanStored.toLowerCase()
      for (const candidate of candidates) {
        const sha = createHash("sha256")
          .update(candidate)
          .digest("hex")
          .toLowerCase()
        if (safeEqualText(sha, expectedLower)) {
          return true
        }
      }
    }

    return false
  } catch {
    return false
  }
}

export function signOtpToken(email: string, otp: string, expiresAt: number) {
  const data = `${normalizeEmail(email)}:${otp.trim()}:${expiresAt}`
  const signature = createHmac("sha256", getSessionSecret())
    .update(data)
    .digest("hex")
  return `${expiresAt}.${signature}`
}

export function verifySignedOtpToken(
  email: string,
  otp: string,
  tokenValue: string | undefined
) {
  if (!tokenValue || !tokenValue.includes("."))
    return { valid: false, expired: false }
  const [expiresStr, signature] = tokenValue.split(".")
  const expiresAt = Number(expiresStr)

  if (!expiresAt || Number.isNaN(expiresAt))
    return { valid: false, expired: false }
  if (Date.now() > expiresAt) return { valid: false, expired: true }

  const expectedToken = signOtpToken(email, otp, expiresAt)
  const expectedSig = expectedToken.split(".")[1]

  if (signature.length !== expectedSig.length)
    return { valid: false, expired: false }
  const isMatch = timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expectedSig)
  )
  return { valid: isMatch, expired: false }
}

export async function setUserSessionCookie(
  userId: string,
  passwordHash?: string | null
) {
  const cookieStore = await cookies()
  const isProd = process.env.NODE_ENV === "production"
  const token = createSignedSessionToken(userId, passwordHash)

  cookieStore.set("user_session", token, {
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
    sameSite: "lax",
    secure: isProd,
    httpOnly: true,
  })
  cookieStore.set("session_hint", "1", {
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
    sameSite: "lax",
    secure: isProd,
  })
}

export async function sendSystemEmail({
  to,
  subject,
  html,
  senderName,
}: {
  to: string
  subject: string
  html: string
  senderName?: string
}) {
  return sendEmail({
    to,
    subject,
    html,
    senderName: senderName || "DualDealz",
  })
}

export async function verifyTurnstileOnServer(
  token?: string | null
): Promise<boolean> {
  const isProd = process.env.NODE_ENV === "production"
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim()
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()

  // منع تعطّل التحقق بصمت في الإنتاج إذا فُقدت مفاتيح Turnstile
  if (!secretKey || !siteKey) {
    return !isProd
  }

  const cleanToken = String(token || "").trim()

  // منع تجاوز Cloudflare Turnstile في الإنتاج نهائياً
  if (!cleanToken || cleanToken === "dev-bypass-token") {
    return !isProd
  }

  try {
    const formData = new URLSearchParams()
    formData.append("secret", secretKey)
    formData.append("response", cleanToken)

    const res = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: formData,
      }
    )
    const data = await res.json()
    return Boolean(data.success)
  } catch {
    return !isProd
  }
}

export async function getAdminActionsDict() {
  const { dict, dir, locale } = await getServerI18n()
  const t = (dict as Record<string, any>)?.serverActions?.admin || {}
  return { t, dir, locale }
}

export async function getAuthActionsDict() {
  const { dict, dir, locale } = await getServerI18n()
  const t = (dict as Record<string, any>)?.serverActions?.auth || {}
  return { t, dir, locale }
}

export async function requireAdminAuth(
  allowedRoles: StaffRoleCode[] = ["owner", "admin", "moderator", "sales"]
) {
  const { t: msg } = await getAdminActionsDict()
  const cookieStore = await cookies()
  const rawSession = cookieStore.get("user_session")?.value
  const candidateUserId = extractUserIdFromCookie(rawSession)
  if (!rawSession || !candidateUserId) {
    throw new Error(msg.unauthorizedLogin)
  }

  const supabase = await getSupabase()

  const { data: user } = await supabase
    .from("users")
    .select("id, name, email, role, status, otp_code, password_hash")
    .eq("id", candidateUserId)
    .maybeSingle()

  if (!user) {
    throw new Error(msg.unauthorizedNotFound)
  }

  const sessionCheck = parseAndVerifySessionCookie(
    rawSession,
    user.password_hash
  )
  if (!sessionCheck.valid) {
    cookieStore.delete("user_session")
    cookieStore.delete("session_hint")
    throw new Error(msg.sessionExpiredPassword)
  }

  const cleanStatus = String(user.status || "active").trim().toLowerCase()
  if (cleanStatus === "suspended" || cleanStatus === "deletion_pending") {
    throw new Error(msg.adminSuspended)
  }

  const cleanRole = String(user.role || "user")
    .replace(/[\r\n\s]+/g, "")
    .toLowerCase() as StaffRoleCode | "user"

  const effectiveAllowed = new Set<string>(allowedRoles)
  if (effectiveAllowed.has("admin")) {
    effectiveAllowed.add("owner")
  }

  if (!effectiveAllowed.has(cleanRole)) {
    throw new Error(msg.insufficientRole)
  }

  return { supabase, adminUser: user, role: cleanRole as StaffRoleCode, msg }
}

export function revalidateAdminAll() {
  revalidatePath("/", "layout")
  revalidatePath("/admin", "layout")
  revalidatePath("/admin")
  revalidatePath("/admin/offers")
  revalidatePath("/admin/deals")
  revalidatePath("/admin/properties")
  revalidatePath("/admin/promotions")
  revalidatePath("/admin/leads")
  revalidatePath("/admin/users")
  revalidatePath("/admin/settings")
  revalidatePath("/admin/profile")
  revalidatePath("/account")
  revalidatePath("/account/offers")
  revalidatePath("/account/documents")
  revalidatePath("/opportunities")
  revalidatePath("/contact")
  revalidatePath("/sell")
  revalidatePath("/buy")
  revalidatePath("/calculator")
  revalidatePath("/exit")
}