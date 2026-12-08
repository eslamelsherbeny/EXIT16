"use server"

import { cookies } from "next/headers"
import { randomBytes } from "node:crypto"
import { revalidatePath } from "next/cache"
import { createSignedSessionToken } from "@/lib/auth/session"
import {
  getServerI18n,
  type GlobalSiteSettings,
} from "@/lib/i18n/server-dictionary"
import { validateInternationalE164Phone } from "@/lib/utils/phone-validation"
import { upsertUserVerificationMeta } from "@/lib/utils/form-helpers"
import {
  DEFAULT_FALLBACK_LOCALE,
  resolveUserPreferredLocale,
} from "@/lib/i18n/user-locale"
import {
  DEFAULT_SITE_URL,
  formatPrimaryPhone,
  getAdminActionsDict,
  hashPassword,
  requireAdminAuth,
  resolveOwnerUserIds,
  revalidateAdminAll,
  sanitizeText,
  sendSystemEmail,
  verifyPassword,
  type StaffRoleCode,
} from "@/lib/auth/admin-auth"
import {
  getBuyerActiveClosingDeal,
  syncUnitOfferStatusAfterOfferChange,
} from "@/lib/offers/lifecycle"
import {
  adminUpdatePropertyDataService,
  adminUploadUnitDocumentService,
  approveBoostRequestByAdminService,
  deletePropertyService,
  escapeEmailHtml,
  getAdminI18nForLocale,
  isValidUuid,
  managePropertyPromotionService,
  PENDING_ADMIN_TAG,
  purgeSellerDeletedPropertiesService,
  rejectBoostRequestByAdminService,
  sanitizeSafeHttpUrl,
  savePropertyAdminNoteService,
  updatePropertyStatusService,
  verifyUnitDocsViaWhatsAppService,
  type AdminUpdatePropertyPayload,
} from "@/lib/properties/admin-service"

export type { StaffRoleCode }

const SAFE_EMAIL_REGEX = /^[^\s@%*]+@[^\s@%*]+\.[^\s@%*]+$/

const ALLOWED_USER_ROLES = new Set([
  "owner",
  "admin",
  "moderator",
  "sales",
  "user",
])
const ALLOWED_USER_STATUSES = new Set([
  "active",
  "suspended",
  "deletion_pending",
])
const ALLOWED_MANUAL_LEAD_STATUSES = new Set([
  "new",
  "contacted",
  "matched",
  "archived",
])

function sanitizePercentString(raw: unknown, fallback: string): string {
  const num = Number(String(raw ?? "").trim())
  if (!Number.isFinite(num) || num < 0 || num > 100) return fallback
  return String(Math.round(num * 100) / 100)
}

function sanitizeTrackingId(val: unknown): string {
  return String(val || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 40)
}

function sanitizeSocialUrl(rawUrl: unknown): string {
  const clean = String(rawUrl || "").trim()
  if (!clean) return ""
  const normalized = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`
  return sanitizeSafeHttpUrl(normalized) || ""
}

function resolveRawOfferStatus(offer: any): string {
  const diffs = Array.isArray(offer?.diff_reasons) ? offer.diff_reasons : []
  if (
    offer?.status === "pending_admin" ||
    (offer?.status === "recommended" &&
      (offer?.initiated_by === "buyer" || diffs.includes(PENDING_ADMIN_TAG)))
  ) {
    return "pending_admin"
  }
  return String(offer?.status || "")
}

async function getCycleOffersForLead(
  supabase: any,
  lead: { id: string; user_id?: string | null; created_at?: string | null }
) {
  let offerQuery = supabase
    .from("property_offers")
    .select(
      "id, property_id, lead_id, status, initiated_by, diff_reasons, created_at"
    )

  if (lead.user_id) {
    offerQuery = offerQuery.or(
      `lead_id.eq.${lead.id},buyer_user_id.eq.${lead.user_id}`
    )
  } else {
    offerQuery = offerQuery.eq("lead_id", lead.id)
  }

  const { data: rawOffers } = await offerQuery
  const leadTs = new Date(lead.created_at || 0).getTime()

  const cycleOffers = (rawOffers || []).filter((o: any) => {
    if (o.lead_id) {
      return String(o.lead_id) === String(lead.id)
    }
    const offerTs = new Date(o.created_at || 0).getTime()
    if (
      Number.isFinite(leadTs) &&
      Number.isFinite(offerTs) &&
      offerTs < leadTs - 10 * 60 * 1000
    ) {
      return false
    }
    return true
  })

  const acceptedOffers = cycleOffers.filter(
    (o: any) => resolveRawOfferStatus(o) === "accepted"
  )

  const openAcceptedOffers: any[] = []
  const soldAcceptedOffers: any[] = []

  if (acceptedOffers.length > 0) {
    const propIds = Array.from(
      new Set(acceptedOffers.map((o: any) => o.property_id).filter(Boolean))
    )
    const { data: propRows } = await supabase
      .from("sell_requests")
      .select("id, status")
      .in("id", propIds)

    const statusByProp = new Map(
      (propRows || []).map((p: any) => [
        String(p.id),
        String(p.status || "").trim().toLowerCase(),
      ])
    )

    for (const o of acceptedOffers) {
      if (statusByProp.get(String(o.property_id)) === "sold") {
        soldAcceptedOffers.push(o)
      } else {
        openAcceptedOffers.push(o)
      }
    }
  }

  const activePendingOffers = cycleOffers.filter((o: any) =>
    ["pending_admin", "pending_seller", "counter_offered"].includes(
      resolveRawOfferStatus(o)
    )
  )

  return {
    cycleOffers,
    openAcceptedOffers,
    soldAcceptedOffers,
    activePendingOffers,
  }
}

export async function getPublicSiteRuntimeConfigAction(): Promise<{
  siteSettings: GlobalSiteSettings
  isStaff: boolean
}> {
  const { siteSettings, isStaff } = await getServerI18n()
  return { siteSettings, isStaff }
}

export async function logoutAdminAction() {
  const cookieStore = await cookies()
  cookieStore.delete("user_session")
  cookieStore.delete("session_hint")
  revalidatePath("/", "layout")
  return { success: true }
}

export async function verifyUserContactByAdminAction(payload: {
  userId: string
  type: "email" | "phone" | "both"
}) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth([
      "admin",
      "moderator",
      "sales",
    ])
    if (!isValidUuid(payload.userId)) {
      return { success: false, error: msg.unauthorizedAction }
    }

    const { data: user } = await supabase
      .from("users")
      .select("id, otp_code, is_verified")
      .eq("id", payload.userId)
      .maybeSingle()

    if (!user) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    const updates: Record<string, any> = {}
    const metaUpdates: { emailVerified?: boolean; phoneVerified?: boolean } = {}

    if (payload.type === "email" || payload.type === "both") {
      updates.is_verified = true
      metaUpdates.emailVerified = true
    }

    if (payload.type === "phone" || payload.type === "both") {
      const currentOtp = String(user.otp_code || "").trim()
      updates.otp_code = currentOtp.includes("PHONE_OK")
        ? currentOtp
        : currentOtp
          ? `PHONE_OK|${currentOtp}`
          : "PHONE_OK"
      updates.phone_verified = true
      metaUpdates.phoneVerified = true
    }

    const { error } = await supabase
      .from("users")
      .update(updates)
      .eq("id", payload.userId)

    if (error && updates.phone_verified !== undefined) {
      delete updates.phone_verified
      await supabase.from("users").update(updates).eq("id", payload.userId)
    }

    await upsertUserVerificationMeta(supabase, payload.userId, metaUpdates)

    revalidateAdminAll()
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function updateBuyerLeadStatusAction(
  leadId: string,
  status: string
) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth([
      "admin",
      "moderator",
      "sales",
    ])
    if (!isValidUuid(leadId)) {
      return { success: false, error: msg.updateLeadFailed }
    }

    const cleanStatus = sanitizeText(status, 40).toLowerCase()

    if (!ALLOWED_MANUAL_LEAD_STATUSES.has(cleanStatus)) {
      return {
        success: false,
        error: msg.leadManualClosedNotAllowed,
      }
    }

    const { data: lead } = await supabase
      .from("buy_requests")
      .select("id, user_id, email, name, status, created_at")
      .eq("id", leadId)
      .maybeSingle()

    if (!lead) {
      return { success: false, error: msg.updateLeadFailed }
    }

    const currentStatus = String(lead.status || "new").trim().toLowerCase()

    if (currentStatus === "closed") {
      return {
        success: false,
        error: msg.leadClosedLocked,
      }
    }

    const { openAcceptedOffers, soldAcceptedOffers, activePendingOffers } =
      await getCycleOffersForLead(supabase, lead)

    if (soldAcceptedOffers.length > 0) {
      return {
        success: false,
        error: msg.leadClosedLocked,
      }
    }

    if (openAcceptedOffers.length > 0) {
      return {
        success: false,
        error: msg.leadHasActiveDealBlocked,
      }
    }

    if (activePendingOffers.length > 0) {
      return {
        success: false,
        error: String(msg.leadHasActiveOffersBlocked || "").replace(
          "{count}",
          String(activePendingOffers.length)
        ),
      }
    }

    const { error } = await supabase
      .from("buy_requests")
      .update({ status: cleanStatus })
      .eq("id", leadId)

    if (error) {
      return {
        success: false,
        error: msg.updateLeadFailed,
      }
    }

    if (lead?.user_id) {
      const buyerLocale = await resolveUserPreferredLocale(supabase, {
        userId: lead.user_id,
        email: lead.email || null,
        fallbackLocale: DEFAULT_FALLBACK_LOCALE,
      })
      const bMsg = getAdminI18nForLocale(buyerLocale).msg
      const buyerStatusText: Record<string, string> = {
        contacted: bMsg.leadContactedNotifMsg,
        qualified: bMsg.leadQualifiedNotifMsg,
        matched: bMsg.leadQualifiedNotifMsg,
      }
      if (buyerStatusText[cleanStatus]) {
        try {
          await supabase.from("notifications").insert({
            user_id: lead.user_id,
            role: "client",
            title: bMsg.leadUpdateNotifTitle,
            message: buyerStatusText[cleanStatus],
            type: "status_update",
            link: "/account?view=buyer",
            is_read: false,
          })
        } catch {}
      }
    }

    revalidateAdminAll()
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function deleteBuyerLeadAction(leadId: string) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth(["admin"])
    if (!isValidUuid(leadId)) {
      return { success: false, error: msg.deleteLeadFailed }
    }

    const { data: lead } = await supabase
      .from("buy_requests")
      .select("id, user_id, created_at")
      .eq("id", leadId)
      .maybeSingle()

    if (!lead) {
      return { success: true }
    }

    const { openAcceptedOffers, soldAcceptedOffers } =
      await getCycleOffersForLead(supabase, lead)

    if (openAcceptedOffers.length > 0) {
      return {
        success: false,
        error: msg.leadHasActiveDealBlocked,
      }
    }

    if (soldAcceptedOffers.length > 0) {
      await supabase
        .from("property_offers")
        .update({ lead_id: null })
        .in(
          "id",
          soldAcceptedOffers.map((o: any) => o.id)
        )
    }

    const { data: linkedOffersToDelete } = await supabase
      .from("property_offers")
      .select("id, property_id")
      .eq("lead_id", leadId)

    const affectedPropIds = Array.from(
      new Set(
        (linkedOffersToDelete || [])
          .map((o: any) => String(o.property_id || ""))
          .filter(Boolean)
      )
    )

    if (linkedOffersToDelete && linkedOffersToDelete.length > 0) {
      const offerIds = linkedOffersToDelete.map((o: any) => String(o.id))
      await supabase.from("property_offers").delete().in("id", offerIds)

      for (const oId of offerIds) {
        try {
          await supabase
            .from("notifications")
            .delete()
            .ilike("link", `%offerId=${oId}%`)
        } catch {}
      }

      for (const propId of affectedPropIds) {
        await syncUnitOfferStatusAfterOfferChange(supabase, propId)
      }
    }

    const { error } = await supabase
      .from("buy_requests")
      .delete()
      .eq("id", leadId)
    if (error) return { success: false, error: msg.deleteLeadFailed }
    revalidateAdminAll()
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function updateUserRoleAndStatusAction(
  userId: string,
  role: string,
  status: string
) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase, adminUser } = await requireAdminAuth(["admin"])
    if (!isValidUuid(userId)) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    const cleanRoleRaw = sanitizeText(role || "user", 20).toLowerCase()
    const cleanStatusRaw = sanitizeText(status || "active", 20).toLowerCase()

    const cleanRole = ALLOWED_USER_ROLES.has(cleanRoleRaw)
      ? cleanRoleRaw
      : "user"
    const cleanStatus = ALLOWED_USER_STATUSES.has(cleanStatusRaw)
      ? cleanStatusRaw
      : "active"

    if (
      String(userId) === String(adminUser.id) &&
      ((cleanRole !== "admin" && cleanRole !== "owner") ||
        cleanStatus === "suspended")
    ) {
      return {
        success: false,
        error: msg.cannotDeleteSelf,
      }
    }

    const ownerIds = await resolveOwnerUserIds(supabase)
    const isCallerOwner = ownerIds.has(String(adminUser.id))
    const isTargetOwner = ownerIds.has(String(userId))

    if (isTargetOwner && (cleanStatus === "suspended" || !isCallerOwner)) {
      return {
        success: false,
        error: msg.cannotModifyOwnerAdmin || msg.unauthorizedAction,
      }
    }

    const { data: targetUser } = await supabase
      .from("users")
      .select("id, role")
      .eq("id", userId)
      .maybeSingle()

    if (!targetUser) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    const targetCurrentRole = String(targetUser.role || "user")
      .trim()
      .toLowerCase()

    if (
      !isCallerOwner &&
      (targetCurrentRole === "admin" ||
        targetCurrentRole === "owner" ||
        cleanRole === "admin" ||
        cleanRole === "owner")
    ) {
      return {
        success: false,
        error: msg.onlyOwnerCanManageAdmins || msg.unauthorizedAction,
      }
    }

    const { error } = await supabase
      .from("users")
      .update({
        role: cleanRole,
        status: cleanStatus,
      })
      .eq("id", userId)

    if (error) {
      return {
        success: false,
        error: msg.updateRoleFailed,
      }
    }

    revalidateAdminAll()
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function createAdminOrUserAction(formData: FormData) {
  const [{ t: msg }, { locale, dict }] = await Promise.all([
    getAdminActionsDict(),
    getServerI18n(),
  ])
  try {
    const { supabase, adminUser } = await requireAdminAuth(["admin"])

    const name = sanitizeText(formData.get("name"), 120)
    const email = sanitizeText(formData.get("email"), 160).toLowerCase()
    const rawPhone = sanitizeText(formData.get("phone"), 30)
    const password = String(formData.get("password") || "").slice(0, 128)
    const rawRole = sanitizeText(
      formData.get("role") || "sales",
      20
    ).toLowerCase()
    const role = ALLOWED_USER_ROLES.has(rawRole) ? rawRole : "sales"

    if (
      !name ||
      !email ||
      !SAFE_EMAIL_REGEX.test(email) ||
      !rawPhone ||
      password.length < 8
    ) {
      return {
        success: false,
        error: msg.fillAllUserFields,
      }
    }

    const rawFormattedPhone = formatPrimaryPhone(rawPhone)
    const phoneCheck = validateInternationalE164Phone(
      rawFormattedPhone,
      undefined,
      locale,
      (dict.common as Record<string, any>)?.phoneValidation
    )
    if (!phoneCheck.valid) {
      return {
        success: false,
        error: phoneCheck.error || msg.fillAllUserFields,
      }
    }

    const ownerIds = await resolveOwnerUserIds(supabase)
    const isCallerOwner = ownerIds.has(String(adminUser.id))
    if (!isCallerOwner && (role === "admin" || role === "owner")) {
      return {
        success: false,
        error: msg.onlyOwnerCanManageAdmins || msg.unauthorizedAction,
      }
    }

    const formattedPhone = phoneCheck.e164
    const hash = hashPassword(password)

    const { data: insertedUser, error } = await supabase
      .from("users")
      .insert({
        name,
        email,
        phone: formattedPhone,
        password_hash: hash,
        country: "GE",
        role,
        status: "active",
        is_verified: true,
        otp_code: "PHONE_OK",
      })
      .select("id")
      .maybeSingle()

    if (error) {
      return {
        success: false,
        error: msg.emailOrPhoneTaken,
      }
    }

    if (insertedUser?.id) {
      await upsertUserVerificationMeta(supabase, String(insertedUser.id), {
        emailVerified: true,
        phoneVerified: true,
      })
    }

    revalidateAdminAll()
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function deleteUserByAdminAction(userId: string) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase, adminUser } = await requireAdminAuth(["admin"])
    if (!isValidUuid(userId)) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    if (String(userId) === String(adminUser.id)) {
      return { success: false, error: msg.cannotDeleteSelf }
    }

    const ownerIds = await resolveOwnerUserIds(supabase)
    const isCallerOwner = ownerIds.has(String(adminUser.id))
    const isTargetOwner = ownerIds.has(String(userId))

    if (isTargetOwner) {
      return {
        success: false,
        error: msg.cannotModifyOwnerAdmin || msg.unauthorizedAction,
      }
    }

    const { data: targetUser } = await supabase
      .from("users")
      .select("id, role")
      .eq("id", userId)
      .maybeSingle()

    if (!targetUser) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    const targetRole = String(targetUser.role || "user").trim().toLowerCase()

    if ((targetRole === "admin" || targetRole === "owner") && !isCallerOwner) {
      return {
        success: false,
        error: msg.onlyOwnerCanManageAdmins || msg.unauthorizedAction,
      }
    }

    // 1. حماية الصفقات الجارية كمشتري أو كبائع قبل الحذف
    const buyerActiveDeal = await getBuyerActiveClosingDeal(supabase, {
      buyerUserId: userId,
    })
    if (buyerActiveDeal) {
      return {
        success: false,
        error: msg.leadHasActiveDealBlocked || msg.deleteUserFailed,
      }
    }

    const { data: sellerUnits } = await supabase
      .from("sell_requests")
      .select("id, status")
      .eq("user_id", userId)

    const nonSoldSellerUnitIds = (sellerUnits || [])
      .filter((u: any) => String(u.status || "").trim().toLowerCase() !== "sold")
      .map((u: any) => String(u.id))

    const soldSellerUnitIds = (sellerUnits || [])
      .filter((u: any) => String(u.status || "").trim().toLowerCase() === "sold")
      .map((u: any) => String(u.id))

    const hasTransferringSellerUnit = (sellerUnits || []).some(
      (u: any) => String(u.status || "").trim().toLowerCase() === "transferring"
    )
    if (hasTransferringSellerUnit) {
      return {
        success: false,
        error: msg.unitHasActiveDealBlocked || msg.deleteUserFailed,
      }
    }

    if (nonSoldSellerUnitIds.length > 0) {
      const { data: sellerActiveDeal } = await supabase
        .from("property_offers")
        .select("id")
        .in("property_id", nonSoldSellerUnitIds)
        .eq("status", "accepted")
        .limit(1)
        .maybeSingle()

      if (sellerActiveDeal) {
        return {
          success: false,
          error: msg.unitHasActiveDealBlocked || msg.deleteUserFailed,
        }
      }
    }

    // 2. الحفاظ على أرشيف المبيعات المكتملة وفك ارتباطها بالمستخدم فقط، وتنظيف العروض النشطة الأخرى ومزامنة حالة وحداتها
    const { data: allUserOffers } = await supabase
      .from("property_offers")
      .select("id, property_id, status, buyer_user_id, seller_user_id")
      .or(`buyer_user_id.eq.${userId},seller_user_id.eq.${userId}`)

    const offerPropIds = Array.from(
      new Set(
        (allUserOffers || [])
          .map((o: any) => String(o.property_id || ""))
          .filter(Boolean)
      )
    )
    const soldPropSet = new Set<string>(soldSellerUnitIds)

    if (offerPropIds.length > 0) {
      const { data: propStatuses } = await supabase
        .from("sell_requests")
        .select("id, status")
        .in("id", offerPropIds)
      for (const p of propStatuses || []) {
        if (String(p.status || "").trim().toLowerCase() === "sold") {
          soldPropSet.add(String(p.id))
        }
      }
    }

    const offerIdsToDelete: string[] = []
    const affectedOtherPropIds = new Set<string>()

    for (const o of allUserOffers || []) {
      const pid = String(o.property_id || "")
      const isHistoricalSoldDeal =
        o.status === "accepted" && soldPropSet.has(pid)

      if (isHistoricalSoldDeal) {
        const detach: Record<string, any> = {}
        if (String(o.buyer_user_id || "") === String(userId)) {
          detach.buyer_user_id = null
        }
        if (String(o.seller_user_id || "") === String(userId)) {
          detach.seller_user_id = null
        }
        if (Object.keys(detach).length > 0) {
          await supabase.from("property_offers").update(detach).eq("id", o.id)
        }
      } else {
        offerIdsToDelete.push(String(o.id))
        if (pid && !nonSoldSellerUnitIds.includes(pid)) {
          affectedOtherPropIds.add(pid)
        }
      }
    }

    if (offerIdsToDelete.length > 0) {
      await supabase
        .from("property_offers")
        .delete()
        .in("id", offerIdsToDelete)

      for (const oId of offerIdsToDelete) {
        try {
          await supabase
            .from("notifications")
            .delete()
            .ilike("link", `%offerId=${oId}%`)
        } catch {}
      }
    }

    if (nonSoldSellerUnitIds.length > 0) {
      await supabase
        .from("property_offers")
        .delete()
        .in("property_id", nonSoldSellerUnitIds)
      await supabase
        .from("sell_requests")
        .delete()
        .in("id", nonSoldSellerUnitIds)
    }

    if (soldSellerUnitIds.length > 0) {
      await supabase
        .from("sell_requests")
        .update({ user_id: null })
        .in("id", soldSellerUnitIds)
    }

    for (const pid of affectedOtherPropIds) {
      await syncUnitOfferStatusAfterOfferChange(supabase, pid)
    }

    try {
      await supabase.from("notifications").delete().eq("user_id", userId)
    } catch {}

    await supabase
      .from("buy_requests")
      .update({ user_id: null })
      .eq("user_id", userId)
      .eq("status", "closed")

    await supabase
      .from("buy_requests")
      .delete()
      .eq("user_id", userId)
      .neq("status", "closed")

    const { error } = await supabase.from("users").delete().eq("id", userId)

    if (error) return { success: false, error: msg.deleteUserFailed }
    revalidateAdminAll()
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function updateAdminProfileDataAction(formData: FormData) {
  const [{ t: msg, dir }, { locale, dict }] = await Promise.all([
    getAdminActionsDict(),
    getServerI18n(),
  ])
  try {
    const { supabase, adminUser } = await requireAdminAuth([
      "admin",
      "moderator",
      "sales",
    ])

    const name = sanitizeText(formData.get("name"), 120)
    const email = sanitizeText(formData.get("email"), 160).toLowerCase()
    const rawPhone = sanitizeText(formData.get("phone"), 30)
    const currentPassword = String(formData.get("currentPassword") || "").trim()

    if (
      !name ||
      !email ||
      !SAFE_EMAIL_REGEX.test(email) ||
      !rawPhone ||
      !currentPassword
    ) {
      return {
        success: false,
        error: msg.completeProfileFields,
      }
    }

    if (!verifyPassword(currentPassword, adminUser.password_hash)) {
      return {
        success: false,
        error: msg.wrongCurrentPassword,
      }
    }

    const rawFormattedPhone = formatPrimaryPhone(rawPhone)
    const phoneCheck = validateInternationalE164Phone(
      rawFormattedPhone,
      undefined,
      locale,
      (dict.common as Record<string, any>)?.phoneValidation
    )
    if (!phoneCheck.valid) {
      return {
        success: false,
        error: phoneCheck.error || msg.completeProfileFields,
      }
    }

    const formattedPhone = phoneCheck.e164

    const updateData: Record<string, any> = {
      name,
      phone: formattedPhone,
    }

    let successMessage = msg.profileUpdatedSuccess

    if (email !== adminUser.email) {
      updateData.email = email
      updateData.is_verified = false

      const verifyToken = randomBytes(24).toString("hex")
      const hadPhoneOk = String((adminUser as any).otp_code || "").includes(
        "PHONE_OK"
      )
      updateData.otp_code = hadPhoneOk
        ? `PHONE_OK|${verifyToken}`
        : verifyToken
      updateData.otp_expiry = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000
      ).toISOString()

      const verifyLink = `${DEFAULT_SITE_URL}/login?verified=1&email=${encodeURIComponent(email)}&token=${verifyToken}`
      const comma = dir === "rtl" ? "،" : ","

      await sendSystemEmail({
        to: email,
        senderName: "DualDealz",
        subject: msg.confirmNewEmailSubject,
        html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.6;">
                <h2 style="color: #101A2B;">${msg.greetingWord} ${escapeEmailHtml(name)}${comma}</h2>
                <p>${msg.confirmNewEmailBody}</p>
                <div style="margin: 20px 0;">
                  <a href="${verifyLink}" style="display: inline-block; background-color: #105C50; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 10px; font-weight: bold;">
                    ${msg.confirmNewEmailBtn}
                  </a>
                </div>
               </div>`,
      })

      successMessage = msg.profileUpdatedCheckEmail
    }

    const { error } = await supabase
      .from("users")
      .update(updateData)
      .eq("id", adminUser.id)

    if (error) {
      return {
        success: false,
        error: msg.emailOrPhoneTaken,
      }
    }

    if (formData.get("clearAdminRequests") === "1") {
      await supabase.from("sell_requests").delete().eq("user_id", adminUser.id)
      await supabase.from("buy_requests").delete().eq("user_id", adminUser.id)
    }

    revalidateAdminAll()
    return { success: true, message: successMessage }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function changeAdminPasswordAction(formData: FormData) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase, adminUser } = await requireAdminAuth([
      "admin",
      "moderator",
      "sales",
    ])

    const currentPassword = String(formData.get("currentPassword") || "").trim()
    const newPassword = String(formData.get("newPassword") || "").trim()

    if (!currentPassword || !newPassword || newPassword.length < 8) {
      return {
        success: false,
        error: msg.enterCurrentAndNewPass,
      }
    }

    if (!verifyPassword(currentPassword, adminUser.password_hash)) {
      return { success: false, error: msg.wrongCurrentPassword }
    }

    const newHash = hashPassword(newPassword)
    const { error } = await supabase
      .from("users")
      .update({ password_hash: newHash })
      .eq("id", adminUser.id)

    if (error) return { success: false, error: msg.changePassFailed }

    const cookieStore = await cookies()
    const isProd = process.env.NODE_ENV === "production"
    const newToken = createSignedSessionToken(adminUser.id, newHash)
    cookieStore.set("user_session", newToken, {
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
      sameSite: "lax",
      secure: isProd,
      httpOnly: true,
    })

    revalidateAdminAll()
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function saveSiteSettingsAction(formData: FormData) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth(["admin"])
    const cookieStore = await cookies()

    const vipPlusNum = Math.max(
      1,
      Math.min(500, Math.round(Number(formData.get("vipPlusDailyGel")) || 5))
    )
    const superVipNum = Math.max(
      vipPlusNum + 1,
      Math.min(
        1000,
        Math.round(Number(formData.get("superVipDailyGel")) || 10)
      )
    )

    const ge7 = String(superVipNum * 2)
    const ge14 = String(superVipNum * 5)
    const ge30 = String(superVipNum * 10)

    const safeBoostPaymentUrl =
      sanitizeSafeHttpUrl(formData.get("boostPaymentUrl")) || ""

    const settingsPayload: GlobalSiteSettings & Record<string, any> = {
      siteName: sanitizeText(formData.get("siteName") || "DualDealz", 80),
      whatsappNumber: sanitizeText(
        formData.get("whatsappNumber") || "+995",
        30
      ),
      supportEmail: sanitizeText(
        formData.get("supportEmail") || "info@dualdealz.com",
        120
      ),
      buyerCommission: sanitizePercentString(
        formData.get("buyerCommission"),
        "3"
      ),
      developerPenaltyMin: sanitizePercentString(
        formData.get("developerPenaltyMin"),
        "10"
      ),
      developerPenaltyMax: sanitizePercentString(
        formData.get("developerPenaltyMax"),
        "15"
      ),
      boostPaymentUrl: safeBoostPaymentUrl,
      bankIbanGe: sanitizeText(
        formData.get("bankIbanGe") || "GE00TB0000000000000000",
        60
      ),
      bankNameGe: sanitizeText(
        formData.get("bankNameGe") || "TBC Bank / Bank of Georgia",
        80
      ),
      vipPlusDailyGel: String(vipPlusNum),
      superVipDailyGel: String(superVipNum),
      fbPixelId: sanitizeTrackingId(formData.get("fbPixelId")),
      gaMeasurementId: sanitizeTrackingId(formData.get("gaMeasurementId")),
      gtmId: sanitizeTrackingId(formData.get("gtmId")),
      facebookUrl: sanitizeSocialUrl(formData.get("facebookUrl")),
      instagramUrl: sanitizeSocialUrl(formData.get("instagramUrl")),
      telegramUrl: sanitizeSocialUrl(formData.get("telegramUrl")),
      tiktokUrl: sanitizeSocialUrl(formData.get("tiktokUrl")),
      youtubeUrl: sanitizeSocialUrl(formData.get("youtubeUrl")),
      showFacebook: formData.get("showFacebook") === "on",
      showInstagram: formData.get("showInstagram") === "on",
      showWhatsapp: formData.get("showWhatsapp") === "on",
      showTelegram: formData.get("showTelegram") === "on",
      showTiktok: formData.get("showTiktok") === "on",
      showYoutube: formData.get("showYoutube") === "on",
      promo7Price: ge7,
      promo14Price: ge14,
      promo30Price: ge30,
      promo_RU_7: sanitizeText(formData.get("promo_RU_7") || "2500", 12),
      promo_RU_14: sanitizeText(formData.get("promo_RU_14") || "4200", 12),
      promo_RU_30: sanitizeText(formData.get("promo_RU_30") || "5900", 12),
      promo_GE_7: ge7,
      promo_GE_14: ge14,
      promo_GE_30: ge30,
      promo_AE_7: sanitizeText(formData.get("promo_AE_7") || "99", 12),
      promo_AE_14: sanitizeText(formData.get("promo_AE_14") || "179", 12),
      promo_AE_30: sanitizeText(formData.get("promo_AE_30") || "249", 12),
      maintenanceMode: formData.get("maintenanceMode") === "on",
      allowNewSells: formData.get("allowNewSells") === "on",
      allowNewBuys: formData.get("allowNewBuys") === "on",
      emailNotifications: formData.get("emailNotifications") === "on",
    }

    cookieStore.delete("darak_site_settings")

    try {
      const { error: upsertErr } = await supabase.from("site_settings").upsert({
        id: "global",
        ...settingsPayload,
        updated_at: new Date().toISOString(),
      })
      if (upsertErr) {
        await supabase.from("site_settings").upsert({
          id: "global",
          siteName: settingsPayload.siteName,
          whatsappNumber: settingsPayload.whatsappNumber,
          supportEmail: settingsPayload.supportEmail,
          buyerCommission: settingsPayload.buyerCommission,
          maintenanceMode: settingsPayload.maintenanceMode,
          allowNewSells: settingsPayload.allowNewSells,
          allowNewBuys: settingsPayload.allowNewBuys,
          emailNotifications: settingsPayload.emailNotifications,
          updated_at: new Date().toISOString(),
        })
      }
    } catch {}

    try {
      await supabase
        .from("notifications")
        .delete()
        .eq("type", "system")
        .eq("title", "__GLOBAL_SITE_CONFIG__")

      await supabase.from("notifications").insert({
        user_id: null,
        role: "admin",
        title: "__GLOBAL_SITE_CONFIG__",
        message: JSON.stringify(settingsPayload),
        type: "system",
        link: "/admin/settings",
        is_read: true,
      })
    } catch {}

    revalidateAdminAll()
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function updatePropertyStatusAction(
  propertyId: string,
  status: string,
  reason?: string,
  options?: { allowWhatsAppDocsVerify?: boolean }
) {
  return updatePropertyStatusService(propertyId, status, reason, options)
}

export async function verifyUnitDocsViaWhatsAppAction(payload: {
  propertyId: string
  verified?: boolean
  publishImmediately?: boolean
}) {
  return verifyUnitDocsViaWhatsAppService(payload)
}

export async function adminUploadUnitDocumentAction(formData: FormData) {
  return adminUploadUnitDocumentService(formData)
}

export async function adminUpdatePropertyDataAction(
  payload: AdminUpdatePropertyPayload
) {
  return adminUpdatePropertyDataService(payload)
}

export async function savePropertyAdminNoteAction(payload: {
  propertyId: string
  adminNote: string
}) {
  return savePropertyAdminNoteService(payload)
}

export async function deletePropertyAction(propertyId: string) {
  return deletePropertyService(propertyId)
}

export async function managePropertyPromotionAction(
  propertyId: string,
  action: "activate" | "cancel",
  days: number = 7,
  tier?: "super_vip" | "vip_plus",
  options?: {
    orderRef?: string | null
    amountGel?: number | null
    boostRequestId?: string | null
    paymentMethod?: "flitt" | "cash_manual" | string | null
  }
) {
  return managePropertyPromotionService(
    propertyId,
    action,
    days,
    tier,
    options
  )
}

export async function approveBoostRequestByAdminAction(boostRequestId: string) {
  return approveBoostRequestByAdminService(boostRequestId)
}

export async function rejectBoostRequestByAdminAction(
  boostRequestId: string,
  reason?: string
) {
  return rejectBoostRequestByAdminService(boostRequestId, reason)
}

export async function purgeSellerDeletedPropertiesAction() {
  return purgeSellerDeletedPropertiesService()
}