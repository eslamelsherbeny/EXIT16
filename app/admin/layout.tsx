import { cookies } from "next/headers"
import { createServerClient } from "@supabase/ssr"
import { ShieldAlert, LogIn, Home } from "lucide-react"
import {
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from "@/lib/session-security"
import { getServerI18n } from "@/lib/get-server-dictionary"
import { isSelfDealOffer } from "@/lib/offer-helpers"
import { isUnitCompleteForReview } from "@/lib/unit-display-helpers"
import AdminShell, {
  type AdminNotificationItem,
  type StaffRole,
} from "../../components/layouts/admin-shell"

export const dynamic = "force-dynamic"
export const revalidate = 0

const PENDING_ADMIN_TAG = "__PENDING_ADMIN_VERIFICATION__"
const ADMIN_SEEN_COOKIE = "admin_tab_seen"

function sanitizeAdminHref(rawLink: unknown): string {
  const clean = String(rawLink || "").trim()
  if (
    clean.startsWith("/") &&
    !clean.startsWith("//") &&
    !clean.startsWith("/\\")
  ) {
    return clean
  }
  return "/admin/properties"
}

function normalizeStatus(rawStatus?: string | null): string {
  const clean = String(rawStatus || "pending").trim().toLowerCase()
  if (clean === "approved" || clean === "published") return "active"
  return clean
}

function normalizeOfferStatus(raw: any): string {
  const rawDiffs = Array.isArray(raw?.diff_reasons) ? raw.diff_reasons : []
  if (
    raw?.status === "pending_admin" ||
    (raw?.status === "recommended" &&
      (raw?.initiated_by === "buyer" || rawDiffs.includes(PENDING_ADMIN_TAG)))
  ) {
    return "pending_admin"
  }
  return String(raw?.status || "pending_admin")
}

function isLegacyPureUnitInquiry(lead: any): boolean {
  const areasList = Array.isArray(lead?.preferred_areas)
    ? lead.preferred_areas.filter(Boolean)
    : lead?.preferred_areas
      ? [String(lead.preferred_areas)]
      : []
  const areasRaw = areasList.join(", ")
  const planRaw = String(lead?.payment_plan || "")
  return (
    areasRaw.includes("🎯") ||
    areasRaw.includes("U-") ||
    planRaw.includes("مهتم بوحدة")
  )
}

function isOfferLinkedToLead(offer: any, lead: any): boolean {
  if (!offer || !lead) return false
  if (String(offer.lead_id || "") === String(lead.id)) return true
  if (
    lead.user_id &&
    offer.buyer_user_id &&
    String(offer.buyer_user_id) === String(lead.user_id)
  ) {
    return true
  }
  const leadPhoneDigits = String(lead.phone || "").replace(/\D/g, "")
  const offerPhoneDigits = String(offer.buyer_phone || "").replace(/\D/g, "")
  if (
    leadPhoneDigits.length >= 8 &&
    offerPhoneDigits.length >= 8 &&
    leadPhoneDigits.slice(-8) === offerPhoneDigits.slice(-8)
  ) {
    return true
  }
  return false
}

function readSeenTabTimestamp(
  rawCookieValue: string | undefined,
  href: string
): number {
  if (!rawCookieValue) return 0
  try {
    const parsed = JSON.parse(decodeURIComponent(rawCookieValue))
    const ts = Number(parsed?.[href] || 0)
    return Number.isFinite(ts) && ts > 0 ? ts : 0
  } catch {
    return 0
  }
}

function AdminAuthRequiredScreen({
  dir,
  title,
  desc,
  email,
  staffLoginBtn,
  backHomeBtn,
}: {
  dir: "rtl" | "ltr"
  title: string
  desc: string
  email?: string | null
  staffLoginBtn: string
  backHomeBtn: string
}) {
  return (
    <main
      dir={dir}
      className="flex min-h-screen items-center justify-center bg-[#0a1122] px-4 py-12 text-white"
    >
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-[#121d33] p-8 text-center shadow-2xl">
        <span className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-red-500/15 text-red-400">
          <ShieldAlert className="size-8" />
        </span>
        <h1 className="mt-5 text-2xl font-extrabold text-white">{title}</h1>
        <p className="mt-2.5 text-xs leading-relaxed text-gray-300 sm:text-sm">
          {desc}
          {email ? (
            <>
              <br />
              <span
                dir="ltr"
                className="mt-1 inline-block font-mono text-emerald-300"
              >
                {email}
              </span>
            </>
          ) : null}
        </p>
        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
          <a
            href="/login?next=/admin"
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-[#007a5a] px-5 text-xs font-bold text-white transition hover:bg-[#006248]"
          >
            <LogIn className="size-4" />
            <span>{staffLoginBtn}</span>
          </a>
          <a
            href="/"
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 text-xs font-bold text-white transition hover:bg-white/10"
          >
            <Home className="size-4" />
            <span>{backHomeBtn}</span>
          </a>
        </div>
      </div>
    </main>
  )
}

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { dict, dir } = await getServerI18n()
  const t = dict.admin.accessDenied
  const shellDict = dict.admin.shell
  const cookieStore = await cookies()

  let user: any = null
  let supabase: any = null

  try {
    const rawSession = cookieStore.get("user_session")?.value
    const candidateUserId = extractUserIdFromCookie(rawSession)

    if (!rawSession || !candidateUserId) {
      return (
        <AdminAuthRequiredScreen
          dir={dir}
          title={t.loginRequiredTitle}
          desc={t.loginRequiredDesc}
          staffLoginBtn={t.staffLoginBtn}
          backHomeBtn={t.backHomeBtn}
        />
      )
    }

    supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
      }
    )

    const { data: fetchedUser } = await supabase
      .from("users")
      .select("id, name, email, role, status, password_hash")
      .eq("id", candidateUserId)
      .maybeSingle()

    user = fetchedUser

    if (!user) {
      return (
        <AdminAuthRequiredScreen
          dir={dir}
          title={t.loginRequiredTitle}
          desc={t.loginRequiredDesc}
          staffLoginBtn={t.staffLoginBtn}
          backHomeBtn={t.backHomeBtn}
        />
      )
    }

    const sessionCheck = parseAndVerifySessionCookie(
      rawSession,
      user.password_hash
    )
    if (!sessionCheck.valid) {
      return (
        <AdminAuthRequiredScreen
          dir={dir}
          title={t.loginRequiredTitle}
          desc={t.loginRequiredDesc}
          staffLoginBtn={t.staffLoginBtn}
          backHomeBtn={t.backHomeBtn}
        />
      )
    }
  } catch (err) {
    console.error("Auth check error in AdminLayout:", err)
    return (
      <AdminAuthRequiredScreen
        dir={dir}
        title={t.loginRequiredTitle}
        desc={t.loginRequiredDesc}
        staffLoginBtn={t.staffLoginBtn}
        backHomeBtn={t.backHomeBtn}
      />
    )
  }

  const cleanRole = String(user.role || "user")
    .replace(/[\r\n\s]+/g, "")
    .toLowerCase()
  const cleanStatus = String(user.status || "active")
    .replace(/[\r\n\s]+/g, "")
    .toLowerCase()

  const isAuthorizedStaff =
    (cleanRole === "owner" ||
      cleanRole === "admin" ||
      cleanRole === "moderator" ||
      cleanRole === "sales") &&
    cleanStatus !== "suspended" &&
    cleanStatus !== "deletion_pending"

  if (!isAuthorizedStaff) {
    return (
      <AdminAuthRequiredScreen
        dir={dir}
        title={t.title}
        desc={t.desc}
        email={user.email}
        staffLoginBtn={t.staffLoginBtn}
        backHomeBtn={t.backHomeBtn}
      />
    )
  }

  const adminName = user.name || shellDict.defaultAdminName
  const staffRole: StaffRole =
    cleanRole === "owner"
      ? "OWNER"
      : cleanRole === "admin"
        ? "ADMIN"
        : cleanRole === "moderator"
          ? "MODERATOR"
          : "SALES"

  const rawSeenCookie = cookieStore.get(ADMIN_SEEN_COOKIE)?.value
  const leadsLastSeenMs = readSeenTabTimestamp(rawSeenCookie, "/admin/leads")
  const propertiesLastSeenMs = readSeenTabTimestamp(
    rawSeenCookie,
    "/admin/properties"
  )
  const dealsLastSeenMs = readSeenTabTimestamp(rawSeenCookie, "/admin/deals")
  const promotionsLastSeenMs = readSeenTabTimestamp(
    rawSeenCookie,
    "/admin/promotions"
  )
  const offersLastSeenMs = readSeenTabTimestamp(rawSeenCookie, "/admin/offers")

  let notifications: AdminNotificationItem[] = []
  let unreadCount = 0
  const navBadges: Record<string, number> = {
    "/admin/offers": 0,
    "/admin/deals": 0,
    "/admin/properties": 0,
    "/admin/promotions": 0,
    "/admin/leads": 0,
    "/admin/users": 0,
  }

  try {
    const [
      notifsRes,
      unreadCountRes,
      propsRes,
      offersRes,
      leadsRes,
      boostsRes,
      deletionUsersRes,
    ] = await Promise.all([
      supabase
        .from("notifications")
        .select("id, title, message, link, type, is_read, created_at")
        .is("user_id", null)
        .neq("title", "__GLOBAL_SITE_CONFIG__")
        .neq("title", "__USER_VERIFICATION_META__")
        .order("created_at", { ascending: false })
        .limit(30),
      supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .is("user_id", null)
        .neq("title", "__GLOBAL_SITE_CONFIG__")
        .neq("title", "__USER_VERIFICATION_META__")
        .eq("is_read", false),
      supabase
        .from("sell_requests")
        .select("*")
        .not("status", "in", '("deleted_by_seller","draft_unverified")'),
      supabase
        .from("property_offers")
        .select(
          "id, property_id, lead_id, buyer_user_id, buyer_phone, status, initiated_by, diff_reasons, created_at, updated_at"
        ),
      supabase
        .from("buy_requests")
        .select(
          "id, user_id, phone, preferred_areas, payment_plan, status, created_at"
        ),
      supabase
        .from("boost_requests")
        .select("id, unit_id, status, created_at")
        .in("status", ["paid_pending_approval", "pending_admin_approval"]),
      supabase
        .from("users")
        .select("id", { count: "exact", head: true })
        .or("deletion_requested.eq.true,status.eq.deletion_pending"),
    ])

    const dbNotifs = notifsRes.data || []
    if (dbNotifs.length > 0) {
      notifications = dbNotifs.map((n: any) => {
        const rawType = String(n.type || "property")
        const mappedType: "property" | "lead" | "investor" =
          rawType === "lead" || rawType === "property_match"
            ? "lead"
            : rawType === "investor"
              ? "investor"
              : "property"

        return {
          id: String(n.id),
          title: String(n.title || ""),
          subtitle: String(n.message || ""),
          href: sanitizeAdminHref(n.link),
          type: mappedType,
          isRead: Boolean(n.is_read),
          createdAt: n.created_at
            ? new Date(n.created_at).toLocaleDateString("en-GB")
            : shellDict.nowLabel,
        }
      })
    }

    unreadCount =
      typeof unreadCountRes.count === "number"
        ? unreadCountRes.count
        : notifications.filter((n) => !n.isRead).length

    const props = (propsRes.data || [])
      .filter(
        (p: any) =>
          p.status !== "deleted_by_seller" && p.status !== "draft_unverified"
      )
      .map((p: any) => {
        const meta =
          p.documents && typeof p.documents === "object"
            ? p.documents.__unit_meta || {}
            : {}
        return {
          ...p,
          id: String(p.id),
          area: p.area || meta.area || null,
          exact_street: p.exact_street || meta.exact_street || null,
          unit_type: p.unit_type || meta.unit_type || null,
          size: p.size ?? meta.size ?? null,
          rooms: p.rooms ?? meta.rooms ?? null,
        }
      })
    const propsMap = new Map<string, any>(
      props.map((p: any) => [String(p.id), p])
    )

    // 1. طلبات البيع: الوحدات المكتملة بانتظار المراجعة غير المشاهَدة منذ آخر فتح للتاب
    navBadges["/admin/properties"] = props.filter((p: any) => {
      const st = normalizeStatus(p.status)
      const isPendingReview =
        st === "under_review" || (st === "pending" && isUnitCompleteForReview(p))
      if (!isPendingReview) return false
      if (propertiesLastSeenMs > 0) {
        const createdMs = new Date(p.created_at || 0).getTime()
        const editedMs = new Date(p.last_seller_edit_at || 0).getTime()
        const latestActivityMs = Math.max(
          Number.isFinite(createdMs) ? createdMs : 0,
          Number.isFinite(editedMs) ? editedMs : 0
        )
        if (latestActivityMs > 0 && latestActivityMs <= propertiesLastSeenMs) {
          return false
        }
      }
      return true
    }).length

    // 2. العروض والصفقات
    const validOffers = (offersRes.data || [])
      .map((o: any) => ({
        ...o,
        status: normalizeOfferStatus(o),
      }))
      .filter((o: any) => {
        if (o.status === "recommended" || o.status === "rejected") return false
        const unit = propsMap.get(String(o.property_id))
        if (!unit || isSelfDealOffer(o, unit)) return false
        const uSt = normalizeStatus(unit.status)
        return (
          uSt === "active" ||
          uSt === "offer_received" ||
          uSt === "transferring" ||
          uSt === "sold"
        )
      })

    const unitsWithAccepted = new Set(
      validOffers
        .filter((o: any) => o.status === "accepted")
        .map((o: any) => String(o.property_id))
    )

    // الصفقات الجارية غير المشاهَدة منذ آخر فتح لتاب الصفقات
    navBadges["/admin/deals"] = validOffers.filter((o: any) => {
      if (o.status !== "accepted") return false
      const unit = propsMap.get(String(o.property_id))
      if (!unit || normalizeStatus(unit.status) === "sold") return false
      if (dealsLastSeenMs > 0) {
        const updatedMs = new Date(o.updated_at || o.created_at || 0).getTime()
        if (
          Number.isFinite(updatedMs) &&
          updatedMs > 0 &&
          updatedMs <= dealsLastSeenMs
        ) {
          return false
        }
      }
      return true
    }).length

    // العروض والتفاوض غير المشاهَدة منذ آخر فتح لتاب العروض
    navBadges["/admin/offers"] = validOffers.filter((o: any) => {
      if (o.status !== "pending_admin" && o.status !== "counter_offered") {
        return false
      }
      if (unitsWithAccepted.has(String(o.property_id))) return false
      const unit = propsMap.get(String(o.property_id))
      if (!unit || normalizeStatus(unit.status) === "sold") return false
      if (offersLastSeenMs > 0) {
        const updatedMs = new Date(o.updated_at || o.created_at || 0).getTime()
        if (
          Number.isFinite(updatedMs) &&
          updatedMs > 0 &&
          updatedMs <= offersLastSeenMs
        ) {
          return false
        }
      }
      return true
    }).length

    // 3. طلبات الشراء الجديدة غير المشاهَدة منذ آخر فتح للتاب
    const statusOverridingOffers = validOffers.filter(
      (o: any) =>
        o.status === "pending_admin" ||
        o.status === "pending_seller" ||
        o.status === "counter_offered" ||
        o.status === "accepted"
    )

    navBadges["/admin/leads"] = (leadsRes.data || []).filter((l: any) => {
      if (isLegacyPureUnitInquiry(l)) return false
      const st = String(l.status || "new").trim().toLowerCase()
      if (st !== "new" && st !== "" && st !== "pending") return false
      const hasOverridingOffer = statusOverridingOffers.some((o: any) =>
        isOfferLinkedToLead(o, l)
      )
      if (hasOverridingOffer) return false
      if (leadsLastSeenMs > 0) {
        const createdMs = new Date(l.created_at || 0).getTime()
        if (Number.isFinite(createdMs) && createdMs <= leadsLastSeenMs) {
          return false
        }
      }
      return true
    }).length

    // 4. طلبات الإعلان بانتظار التفعيل غير المشاهَدة منذ آخر فتح للتاب
    const pendingBoostUnitIds = new Set<string>()
    const unseenBoostUnitIds = new Set<string>()
    for (const b of boostsRes.data || []) {
      if (b.unit_id && propsMap.has(String(b.unit_id))) {
        const uid = String(b.unit_id)
        pendingBoostUnitIds.add(uid)
        const createdMs = new Date(b.created_at || 0).getTime()
        const isSeen =
          promotionsLastSeenMs > 0 &&
          Number.isFinite(createdMs) &&
          createdMs > 0 &&
          createdMs <= promotionsLastSeenMs
        if (!isSeen) {
          unseenBoostUnitIds.add(uid)
        }
      }
    }
    const legacyUnseenPromos = props.filter((p: any) => {
      if (
        p.is_featured ||
        p.featured_status !== "pending_payment" ||
        pendingBoostUnitIds.has(String(p.id))
      ) {
        return false
      }
      if (promotionsLastSeenMs > 0) {
        const createdMs = new Date(p.created_at || 0).getTime()
        const editedMs = new Date(p.last_seller_edit_at || 0).getTime()
        const latestMs = Math.max(
          Number.isFinite(createdMs) ? createdMs : 0,
          Number.isFinite(editedMs) ? editedMs : 0
        )
        if (latestMs > 0 && latestMs <= promotionsLastSeenMs) {
          return false
        }
      }
      return true
    }).length
    navBadges["/admin/promotions"] =
      unseenBoostUnitIds.size + legacyUnseenPromos

    // 5. طلبات حذف الحسابات في المستخدمين
    navBadges["/admin/users"] = Number(deletionUsersRes.count) || 0
  } catch (error) {
    console.error("Supabase Error in AdminLayout:", error)
  }

  return (
    <AdminShell
      adminName={adminName}
      adminRole={staffRole}
      notifications={notifications}
      initialUnreadCount={unreadCount}
      navBadges={navBadges}
    >
      {children}
    </AdminShell>
  )
}