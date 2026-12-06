import { Suspense } from "react"
import { cookies } from "next/headers"
import { createServerClient } from "@supabase/ssr"
import arDict from "@/dictionaries/ar.json"
import enDict from "@/dictionaries/en.json"
import ruDict from "@/dictionaries/ru.json"
import kaDict from "@/dictionaries/ka.json"
import { getUsersVerificationMapAction } from "@/actions/submit-forms"
import { getServerI18n } from "@/lib/i18n/server-dictionary"
import { sanitizeGeorgiaProjectTitle } from "@/lib/offers/helpers"
import LeadsClientTable, {
  type BuyerLead,
  type LinkedUnitSummary,
} from "./leads-table"

export const dynamic = "force-dynamic"
export const revalidate = 0

const UPDATED_BUY_TITLES = [arDict, enDict, ruDict, kaDict]
  .map(
    (d) =>
      (d as Record<string, any>)?.serverActions?.forms
        ?.updatedBuyRequestAdminTitle
  )
  .filter((v): v is string => typeof v === "string" && v.trim().length > 0)

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

function normalizeUnitStatusForMatcher(rawStatus?: string | null): string {
  const clean = String(rawStatus || "pending").trim().toLowerCase()
  if (clean === "approved" || clean === "published") return "active"
  return clean
}

export default async function LeadsPage() {
  const cookieStore = await cookies()
  const { dict, dir } = await getServerI18n()
  const t = dict.admin?.leadsAdmin

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
    }
  )

  const [
    { data: leads, error },
    { data: units },
    { data: offersData },
    { data: leadUpdateNotifs },
  ] = await Promise.all([
    supabase
      .from("buy_requests")
      .select("*")
      .order("created_at", { ascending: false }),
    supabase
      .from("sell_requests")
      .select("*")
      .not("status", "in", '("deleted_by_seller","draft_unverified")'),
    supabase
      .from("property_offers")
      .select("*")
      .order("updated_at", { ascending: false }),
    supabase
      .from("notifications")
      .select("title, link, created_at, is_read")
      .is("user_id", null)
      .eq("type", "lead")
      .ilike("link", "%/admin/leads?leadId=%")
      .order("created_at", { ascending: false })
      .limit(300),
  ])

  if (error) {
    return (
      <div dir={dir} className="mx-auto max-w-7xl text-start">
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm font-bold text-red-700">
          {t?.loadError}
        </div>
      </div>
    )
  }

  const leadsList = (leads ?? []) as BuyerLead[]
  const buyerUserIds = Array.from(
    new Set(leadsList.map((l) => l.user_id).filter(Boolean) as string[])
  )
  const verificationMap = await getUsersVerificationMapAction(buyerUserIds)

  // نعتمد حصراً على إشعارات تحديث المشتري (وليس updated_at) حتى لا تظهر الشارة بالخطأ عند تعديل الأدمن للحالة
  const leadUpdatedMap: Record<string, string> = {}
  const nowMs = Date.now()

  for (const notif of (leadUpdateNotifs ?? []) as Array<{
    title?: string | null
    link?: string | null
    created_at?: string | null
    is_read?: boolean | null
  }>) {
    const titleStr = String(notif.title || "")
    const isUpdateNotif = UPDATED_BUY_TITLES.some((kw) =>
      titleStr.includes(kw)
    )
    if (!isUpdateNotif || !notif.created_at) continue

    const nextTs = new Date(notif.created_at).getTime()
    if (!Number.isFinite(nextTs)) continue

    const isRecentOrUnread =
      !Boolean(notif.is_read) || nowMs - nextTs <= SEVEN_DAYS_MS
    if (!isRecentOrUnread) continue

    const match = String(notif.link || "").match(
      /leadId=([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/
    )
    if (!match?.[1]) continue

    const lid = match[1]
    const prevTs = leadUpdatedMap[lid]
      ? new Date(leadUpdatedMap[lid]).getTime()
      : 0
    if (nextTs > prevTs) {
      leadUpdatedMap[lid] = notif.created_at
    }
  }

  const normalizedUnits = ((units ?? []) as any[])
    .filter((u) => String(u.status || "").toLowerCase() !== "draft_unverified")
    .map((u) => {
      const meta =
        u.documents && typeof pMeta(u) === "object" ? pMeta(u) : {}
      return {
        ...u,
        code: u.code || meta.code || null,
        status: normalizeUnitStatusForMatcher(u.status),
        project_name: sanitizeGeorgiaProjectTitle(u.project_name),
        area: u.area || meta.area || null,
        unit_type: u.unit_type || meta.unit_type || null,
        rooms: u.rooms ?? meta.rooms ?? null,
        bedrooms: u.bedrooms ?? meta.bedrooms ?? null,
        delivery_status: u.delivery_status || meta.delivery_status || null,
        installment_amount:
          u.installment_amount ?? meta.installment_amount ?? null,
        installment_frequency:
          u.installment_frequency || meta.installment_frequency || null,
      } as LinkedUnitSummary
    })

  return (
    <div className="mx-auto max-w-7xl">
      <Suspense fallback={null}>
        <LeadsClientTable
          leads={leadsList}
          units={normalizedUnits}
          offers={offersData ?? []}
          verificationMap={verificationMap}
          leadUpdatedMap={leadUpdatedMap}
        />
      </Suspense>
    </div>
  )
}

function pMeta(u: any) {
  return u?.documents && typeof u.documents === "object"
    ? u.documents.__unit_meta || {}
    : {}
}