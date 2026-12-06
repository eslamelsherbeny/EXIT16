"use server"

import { createServerClient } from "@supabase/ssr"
import { cookies } from "next/headers"
import { revalidatePath } from "next/cache"
import {
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from "@/lib/session-security"
import { getServerI18n } from "@/lib/get-server-dictionary"
import arDict from "@/dictionaries/ar.json"
import enDict from "@/dictionaries/en.json"
import ruDict from "@/dictionaries/ru.json"
import kaDict from "@/dictionaries/ka.json"

const ALL_DICTS = [arDict, enDict, ruDict, kaDict] as Record<string, any>[]
const RESERVED_SYSTEM_TITLES = new Set([
  "__GLOBAL_SITE_CONFIG__",
  "__USER_VERIFICATION_META__",
])
const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const ALLOWED_NOTIF_TYPES = new Set<NotificationType>([
  "property",
  "lead",
  "investor",
  "property_match",
  "new_offer",
  "status_update",
  "admin_alert",
  "system",
  "offer",
])

function sanitizeInternalLink(rawLink: unknown): string {
  const clean = String(rawLink || "/").trim()
  if (
    clean.startsWith("/") &&
    !clean.startsWith("//") &&
    !clean.startsWith("/\\")
  ) {
    return clean.slice(0, 400)
  }
  return "/"
}

async function getSupabase() {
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

async function getVerifiedNotifSession(supabase: any) {
  const cookieStore = await cookies()
  const rawSession = cookieStore.get("user_session")?.value
  const candidateId = extractUserIdFromCookie(rawSession)

  if (!rawSession || !candidateId) return null

  const { data: user } = await supabase
    .from("users")
    .select("id, role, status, password_hash")
    .eq("id", candidateId)
    .maybeSingle()

  if (!user) return null

  const check = parseAndVerifySessionCookie(rawSession, user.password_hash)
  const cleanStatus = String(user.status || "active").trim().toLowerCase()
  if (!check.valid || cleanStatus === "suspended") return null

  const role = String(user.role || "user")
    .replace(/[\r\n\s]+/g, "")
    .toLowerCase()
  const isAdmin =
    cleanStatus !== "deletion_pending" &&
    (role === "owner" ||
      role === "admin" ||
      role === "moderator" ||
      role === "sales")

  return { userId: String(user.id), role, isAdmin }
}

export type NotificationType =
  | "property"
  | "lead"
  | "investor"
  | "property_match"
  | "new_offer"
  | "status_update"
  | "admin_alert"
  | "system"
  | "offer"

export async function localizeNotificationItem(
  item: {
    title?: string | null
    message?: string | null
    link?: string | null
    type?: string | null
  },
  targetDict: Record<string, any>
): Promise<{ title: string; message: string }> {
  let title = String(item?.title || "").slice(0, 500)
  let message = String(item?.message || "").slice(0, 1500)

  const tAdmin = targetDict?.serverActions?.admin || {}
  const tOffersPage = targetDict?.accountPages?.offers || {}
  const tOffers = targetDict?.serverActions?.offers || {}
  const tAccount = targetDict?.serverActions?.account || {}
  const tForms = targetDict?.serverActions?.forms || {}

  const parenMatches = message.match(/\([^)]+\)/g) || []
  const lastParen = parenMatches[parenMatches.length - 1] || ""

  const titleKeys: Array<{
    getVal: (d: Record<string, any>) => string | undefined
    targetVal: string | undefined
  }> = [
    // Admin Actions
    { getVal: (d) => d?.serverActions?.admin?.notifActiveTitle, targetVal: tAdmin.notifActiveTitle },
    { getVal: (d) => d?.serverActions?.admin?.notifOfferTitle, targetVal: tAdmin.notifOfferTitle },
    { getVal: (d) => d?.serverActions?.admin?.notifTransferTitle, targetVal: tAdmin.notifTransferTitle },
    { getVal: (d) => d?.serverActions?.admin?.notifSoldTitle, targetVal: tAdmin.notifSoldTitle },
    { getVal: (d) => d?.serverActions?.admin?.notifRejectedTitle, targetVal: tAdmin.notifRejectedTitle },
    { getVal: (d) => d?.serverActions?.admin?.notifAdminNoteTitle, targetVal: tAdmin.notifAdminNoteTitle },
    { getVal: (d) => d?.serverActions?.admin?.leadUpdateNotifTitle, targetVal: tAdmin.leadUpdateNotifTitle },
    { getVal: (d) => d?.serverActions?.admin?.promoActivatedNotifTitle, targetVal: tAdmin.promoActivatedNotifTitle },
    { getVal: (d) => d?.serverActions?.admin?.boostApprovedNotifTitle, targetVal: tAdmin.boostApprovedNotifTitle },
    { getVal: (d) => d?.serverActions?.admin?.boostRejectedNotifTitle, targetVal: tAdmin.boostRejectedNotifTitle },
    { getVal: (d) => d?.serverActions?.admin?.matchBuyerTitle, targetVal: tAdmin.matchBuyerTitle },

    // Offer Actions (accountPages.offers)
    { getVal: (d) => d?.accountPages?.offers?.adminNewOfferNotifTitle, targetVal: tOffersPage.adminNewOfferNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.waitlistAdminNotifTitle, targetVal: tOffersPage.waitlistAdminNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.priorityBuyerReturnedAdminTitle, targetVal: tOffersPage.priorityBuyerReturnedAdminTitle },
    { getVal: (d) => d?.accountPages?.offers?.sellerNewOfferNotifTitle, targetVal: tOffersPage.sellerNewOfferNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.adminDealAcceptedNotifTitle, targetVal: tOffersPage.adminDealAcceptedNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.buyerOfferAcceptedNotifTitle, targetVal: tOffersPage.buyerOfferAcceptedNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.buyerCounterNotifTitle, targetVal: tOffersPage.buyerCounterNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.sellerCounterAcceptedNotifTitle, targetVal: tOffersPage.sellerCounterAcceptedNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.buyerAdminRecNotifTitle, targetVal: tOffersPage.buyerAdminRecNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.offerSubmittedSuccess, targetVal: tOffersPage.offerSubmittedSuccess },
    { getVal: (d) => d?.accountPages?.offers?.waitlistSubmittedSuccess, targetVal: tOffersPage.waitlistSubmittedSuccess },
    { getVal: (d) => d?.accountPages?.offers?.statusWaitingSellerBadge, targetVal: tOffersPage.statusWaitingSellerBadge },
    { getVal: (d) => d?.accountPages?.offers?.reopenedUnitBuyerNotifTitle, targetVal: tOffersPage.reopenedUnitBuyerNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.unitSoldToOtherNotifTitle, targetVal: tOffersPage.unitSoldToOtherNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.sellerDelayedNotifTitle, targetVal: tOffersPage.sellerDelayedNotifTitle },
    { getVal: (d) => d?.accountPages?.offers?.unitWithdrawnBuyerNotifTitle, targetVal: tOffersPage.unitWithdrawnBuyerNotifTitle },

    // Account Actions (serverActions.account)
    { getVal: (d) => d?.serverActions?.account?.deletionNotifTitle, targetVal: tAccount.deletionNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.buyerReqCancelledNotifTitle, targetVal: tAccount.buyerReqCancelledNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.unitPausedNotifTitle, targetVal: tAccount.unitPausedNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.unitResumedNotifTitle, targetVal: tAccount.unitResumedNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.unitDeletedNotifTitle, targetVal: tAccount.unitDeletedNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.allDocsReadyNotifTitle, targetVal: tAccount.allDocsReadyNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.docUploadedNotifTitle, targetVal: tAccount.docUploadedNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.promoUpdateNotifTitle, targetVal: tAccount.promoUpdateNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.promoNewNotifTitle, targetVal: tAccount.promoNewNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.promoStoppedNotifTitle, targetVal: tAccount.promoStoppedNotifTitle },
    { getVal: (d) => d?.serverActions?.account?.promoCancelledNotifTitle, targetVal: tAccount.promoCancelledNotifTitle },

    // Submit Forms Actions (serverActions.forms)
    { getVal: (d) => d?.serverActions?.forms?.newDraftUnitAdminTitle, targetVal: tForms.newDraftUnitAdminTitle },
    { getVal: (d) => d?.serverActions?.forms?.editedUnitAdminTitle, targetVal: tForms.editedUnitAdminTitle },
    { getVal: (d) => d?.serverActions?.forms?.completedUnitAdminTitle, targetVal: tForms.completedUnitAdminTitle },
    { getVal: (d) => d?.serverActions?.forms?.newUnitReviewAdminTitle, targetVal: tForms.newUnitReviewAdminTitle },
    { getVal: (d) => d?.serverActions?.forms?.newBuyRequestAdminTitle, targetVal: tForms.newBuyRequestAdminTitle },
    { getVal: (d) => d?.serverActions?.forms?.updatedBuyRequestAdminTitle, targetVal: tForms.updatedBuyRequestAdminTitle },
    { getVal: (d) => d?.serverActions?.forms?.radarActivatedBuyerTitle, targetVal: tForms.radarActivatedBuyerTitle },
    { getVal: (d) => d?.serverActions?.forms?.radarUpdatedBuyerTitle, targetVal: tForms.radarUpdatedBuyerTitle },

    // Legacy fallback keys
    { getVal: (d) => d?.serverActions?.offers?.newOfferSellerTitle, targetVal: tOffers.newOfferSellerTitle },
    { getVal: (d) => d?.serverActions?.offers?.newOfferAdminTitle, targetVal: tOffers.newOfferAdminTitle },
  ]

  for (const entry of titleKeys) {
    if (!entry.targetVal) continue
    for (const d of ALL_DICTS) {
      const candidate = entry.getVal(d)
      if (candidate && title.includes(candidate)) {
        title = title.replace(candidate, entry.targetVal)
        break
      }
    }
  }

  const messageKeys: Array<{
    getVal: (d: Record<string, any>) => string | undefined
    targetVal: string | undefined
    keepParen?: boolean
  }> = [
    { getVal: (d) => d?.serverActions?.admin?.notifActiveMsg, targetVal: tAdmin.notifActiveMsg, keepParen: true },
    { getVal: (d) => d?.serverActions?.admin?.notifOfferMsg, targetVal: tAdmin.notifOfferMsg, keepParen: true },
    { getVal: (d) => d?.serverActions?.admin?.notifTransferMsg, targetVal: tAdmin.notifTransferMsg, keepParen: true },
    { getVal: (d) => d?.serverActions?.admin?.notifSoldMsg, targetVal: tAdmin.notifSoldMsg, keepParen: true },
    { getVal: (d) => d?.serverActions?.admin?.notifRejectedMsg, targetVal: tAdmin.notifRejectedMsg, keepParen: true },
    { getVal: (d) => d?.serverActions?.admin?.notifRejectedReasonPrefix, targetVal: tAdmin.notifRejectedReasonPrefix },
    { getVal: (d) => d?.serverActions?.admin?.promoActivatedNotifMsg, targetVal: tAdmin.promoActivatedNotifMsg, keepParen: true },
    { getVal: (d) => d?.serverActions?.admin?.boostApprovedNotifMsg, targetVal: tAdmin.boostApprovedNotifMsg },
    { getVal: (d) => d?.serverActions?.admin?.boostRejectedDefaultReason, targetVal: tAdmin.boostRejectedDefaultReason },
    { getVal: (d) => d?.serverActions?.admin?.leadContactedNotifMsg, targetVal: tAdmin.leadContactedNotifMsg },
    { getVal: (d) => d?.serverActions?.admin?.leadQualifiedNotifMsg, targetVal: tAdmin.leadQualifiedNotifMsg },
    { getVal: (d) => d?.serverActions?.admin?.leadClosedNotifMsg, targetVal: tAdmin.leadClosedNotifMsg },
    { getVal: (d) => d?.accountPages?.offers?.buyerOfferAcceptedNotifMsg, targetVal: tOffersPage.buyerOfferAcceptedNotifMsg },
    { getVal: (d) => d?.accountPages?.offers?.reopenedUnitBuyerNotifMsg, targetVal: tOffersPage.reopenedUnitBuyerNotifMsg },
    { getVal: (d) => d?.accountPages?.offers?.unitSoldToOtherNotifMsg, targetVal: tOffersPage.unitSoldToOtherNotifMsg },
    { getVal: (d) => d?.accountPages?.offers?.sellerDelayedNotifMsg, targetVal: tOffersPage.sellerDelayedNotifMsg },
    { getVal: (d) => d?.accountPages?.offers?.unitWithdrawnBuyerNotifMsg, targetVal: tOffersPage.unitWithdrawnBuyerNotifMsg },
    { getVal: (d) => d?.serverActions?.forms?.radarActivatedBuyerMsg, targetVal: tForms.radarActivatedBuyerMsg, keepParen: true },
    { getVal: (d) => d?.serverActions?.forms?.radarUpdatedBuyerMsg, targetVal: tForms.radarUpdatedBuyerMsg, keepParen: true },
  ]

  for (const entry of messageKeys) {
    if (!entry.targetVal) continue
    for (const d of ALL_DICTS) {
      const candidate = entry.getVal(d)
      if (candidate && message.includes(candidate)) {
        if (entry.keepParen && lastParen) {
          message = `${entry.targetVal} ${lastParen}`
        } else {
          message = message.replace(candidate, entry.targetVal)
        }
        break
      }
    }
  }

  return { title, message }
}

export async function getUserNotificationsAction(
  context: "client" | "admin" = "client",
  limitCount: number = 60
) {
  try {
    const [{ dict }, supabase] = await Promise.all([
      getServerI18n(),
      getSupabase(),
    ])

    const session = await getVerifiedNotifSession(supabase)
    if (!session) {
      return { success: false, notifications: [], unreadCount: 0 }
    }

    const safeLimit = Math.max(
      25,
      Math.min(150, Math.round(Number(limitCount) || 60))
    )

    let listQuery = supabase
      .from("notifications")
      .select("id, user_id, title, message, type, link, is_read, created_at")
      .neq("title", "__GLOBAL_SITE_CONFIG__")
      .neq("title", "__USER_VERIFICATION_META__")
      .order("created_at", { ascending: false })
      .limit(safeLimit)

    let countQuery = supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .neq("title", "__GLOBAL_SITE_CONFIG__")
      .neq("title", "__USER_VERIFICATION_META__")
      .eq("is_read", false)

    if (context === "admin" && session.isAdmin) {
      listQuery = listQuery.is("user_id", null)
      countQuery = countQuery.is("user_id", null)
    } else {
      listQuery = listQuery.eq("user_id", session.userId)
      countQuery = countQuery.eq("user_id", session.userId)
    }

    const [{ data: notifications, error }, { count: exactUnreadCount }] =
      await Promise.all([listQuery, countQuery])

    if (error) {
      return { success: false, notifications: [], unreadCount: 0 }
    }

    const rawList = (notifications || []).filter(
      (n) => !RESERVED_SYSTEM_TITLES.has(String(n.title || ""))
    )

    const localizedList = await Promise.all(
      rawList.map(async (n) => {
        const localized = await localizeNotificationItem(n, dict)
        return {
          ...n,
          title: localized.title,
          message: localized.message,
          link: sanitizeInternalLink(n.link),
        }
      })
    )

    const unreadCount =
      typeof exactUnreadCount === "number"
        ? exactUnreadCount
        : localizedList.filter((n) => !n.is_read).length

    return {
      success: true,
      notifications: localizedList,
      unreadCount,
    }
  } catch {
    return { success: false, notifications: [], unreadCount: 0 }
  }
}

export async function markNotificationAsReadAction(notificationId: string) {
  try {
    const cleanId = String(notificationId || "").trim()
    if (!UUID_REGEX.test(cleanId)) return { success: false }

    const supabase = await getSupabase()
    const session = await getVerifiedNotifSession(supabase)
    if (!session) return { success: false }

    const { data: target } = await supabase
      .from("notifications")
      .select("id, user_id, title")
      .eq("id", cleanId)
      .maybeSingle()

    if (!target || RESERVED_SYSTEM_TITLES.has(String(target.title || ""))) {
      return { success: false }
    }

    const isOwner = target.user_id && String(target.user_id) === session.userId
    const isAdminNotif = target.user_id === null && session.isAdmin

    if (!isOwner && !isAdminNotif) {
      return { success: false }
    }

    const { error } = await supabase
      .from("notifications")
      .update({ is_read: true })
      .eq("id", cleanId)

    if (error) return { success: false }

    revalidatePath("/", "layout")
    revalidatePath("/admin", "layout")
    revalidatePath("/account", "layout")
    revalidatePath("/notifications")
    revalidatePath("/admin/notifications")
    return { success: true }
  } catch {
    return { success: false }
  }
}

export async function markAllNotificationsAsReadAction(
  context: "client" | "admin" = "client"
) {
  try {
    const supabase = await getSupabase()
    const session = await getVerifiedNotifSession(supabase)
    if (!session) return { success: false }

    let updateRes
    if (context === "admin" && session.isAdmin) {
      updateRes = await supabase
        .from("notifications")
        .update({ is_read: true })
        .is("user_id", null)
        .neq("title", "__GLOBAL_SITE_CONFIG__")
        .neq("title", "__USER_VERIFICATION_META__")
        .eq("is_read", false)
    } else {
      updateRes = await supabase
        .from("notifications")
        .update({ is_read: true })
        .eq("user_id", session.userId)
        .neq("title", "__GLOBAL_SITE_CONFIG__")
        .neq("title", "__USER_VERIFICATION_META__")
        .eq("is_read", false)
    }

    if (updateRes.error) return { success: false }

    revalidatePath("/", "layout")
    revalidatePath("/admin", "layout")
    revalidatePath("/account", "layout")
    revalidatePath("/notifications")
    revalidatePath("/admin/notifications")
    return { success: true }
  } catch {
    return { success: false }
  }
}

export async function deleteNotificationAction(notificationId: string) {
  return markNotificationAsReadAction(notificationId)
}

export async function clearAllNotificationsAction(
  context: "client" | "admin" = "client"
) {
  return markAllNotificationsAsReadAction(context)
}

export async function createNotification(payload: {
  userId?: string | null
  title: string
  message: string
  type: NotificationType
  link?: string
}) {
  try {
    const supabase = await getSupabase()
    const session = await getVerifiedNotifSession(supabase)
    if (!session || !session.isAdmin) {
      return { success: false }
    }

    const cleanTitle = String(payload.title || "").trim().slice(0, 240)
    const cleanMessage = String(payload.message || "").trim().slice(0, 1000)
    if (!cleanTitle || RESERVED_SYSTEM_TITLES.has(cleanTitle)) {
      return { success: false }
    }

    const targetUserId = payload.userId ? String(payload.userId).trim() : null
    if (targetUserId && !UUID_REGEX.test(targetUserId)) {
      return { success: false }
    }

    const safeType: NotificationType = ALLOWED_NOTIF_TYPES.has(payload.type)
      ? payload.type
      : "status_update"

    const safeLink = sanitizeInternalLink(payload.link)

    const { error } = await supabase.from("notifications").insert({
      user_id: targetUserId,
      title: cleanTitle,
      message: cleanMessage,
      type: safeType,
      link: safeLink,
      is_read: false,
    })

    if (error) {
      console.error("Notification Creation Error:", error)
      return { success: false }
    }

    return { success: true }
  } catch (e) {
    console.error("Notification Exception:", e)
    return { success: false }
  }
}