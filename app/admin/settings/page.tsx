import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { createServerClient } from "@supabase/ssr"
import { getServerI18n } from "@/lib/get-server-dictionary"
import {
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from "@/lib/session-security"
import SettingsClient from "./settings-client"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function SettingsPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>
}) {
  const resolvedParams = searchParams ? await searchParams : {}
  const initialTab = resolvedParams.tab === "system" ? "system" : "general"

  const cookieStore = await cookies()
  const rawSession = cookieStore.get("user_session")?.value
  const candidateId = extractUserIdFromCookie(rawSession)

  if (!rawSession || !candidateId) {
    redirect("/login?next=/admin/settings")
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
    }
  )

  const { data: currentStaff } = await supabase
    .from("users")
    .select("id, role, status, password_hash")
    .eq("id", candidateId)
    .maybeSingle()

  if (
    !currentStaff ||
    currentStaff.status === "suspended" ||
    !parseAndVerifySessionCookie(rawSession, currentStaff.password_hash).valid
  ) {
    redirect("/login?next=/admin/settings")
  }

  const role = String(currentStaff.role || "user").trim().toLowerCase()
  if (role !== "admin" && role !== "owner") {
    redirect("/admin/leads")
  }

  const { dict, siteSettings: runtimeSettings } = await getServerI18n()
  const rt = (runtimeSettings || {}) as Record<string, any>

  const savedSettings = {
    siteName: rt.siteName || dict.admin?.shell?.brand || "DualDealz",
    whatsappNumber: rt.whatsappNumber || dict.footer?.phone || "+995",
    supportEmail:
      rt.supportEmail || dict.footer?.email || "info@dualdealz.com",
    buyerCommission: rt.buyerCommission || "3",
    developerPenaltyMin: rt.developerPenaltyMin || "10",
    developerPenaltyMax: rt.developerPenaltyMax || "15",
    vipPlusDailyGel: rt.vipPlusDailyGel || "5",
    superVipDailyGel: rt.superVipDailyGel || "10",
    fbPixelId: rt.fbPixelId || "",
    gaMeasurementId: rt.gaMeasurementId || "",
    gtmId: rt.gtmId || "",
    facebookUrl: rt.facebookUrl || "",
    instagramUrl: rt.instagramUrl || "",
    telegramUrl: rt.telegramUrl || "",
    tiktokUrl: rt.tiktokUrl || "",
    youtubeUrl: rt.youtubeUrl || "",
    showFacebook: Boolean(rt.showFacebook),
    showInstagram: Boolean(rt.showInstagram),
    showWhatsapp: rt.showWhatsapp ?? true,
    showTelegram: Boolean(rt.showTelegram),
    showTiktok: Boolean(rt.showTiktok),
    showYoutube: Boolean(rt.showYoutube),
    maintenanceMode: Boolean(rt.maintenanceMode),
    allowNewSells: rt.allowNewSells ?? true,
    allowNewBuys: rt.allowNewBuys ?? true,
    emailNotifications: rt.emailNotifications ?? true,
  }

  const hasSupabase = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )
  const hasEmail = Boolean(
    process.env.RESEND_API_KEY ||
      (process.env.EMAIL_USER && process.env.EMAIL_PASS)
  )

  const flittMerchantId = process.env.FLITT_MERCHANT_ID?.trim() || ""
  const flittSecretKey = process.env.FLITT_SECRET_KEY?.trim() || ""
  const flittMode: "live" | "sandbox" | "missing" =
    !flittMerchantId || !flittSecretKey
      ? "missing"
      : flittMerchantId === "1549901" || flittSecretKey === "test"
        ? "sandbox"
        : "live"

  return (
    <div className="mx-auto max-w-5xl">
      <SettingsClient
        initialTab={initialTab}
        initialSettings={savedSettings}
        hasSupabase={hasSupabase}
        hasEmail={hasEmail}
        flittMode={flittMode}
      />
    </div>
  )
}