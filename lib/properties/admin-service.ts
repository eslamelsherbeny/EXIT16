import { getI18nForLocale } from "@/lib/i18n/server-dictionary"
import {
  DEFAULT_FALLBACK_LOCALE,
  resolveUserPreferredLocale,
} from "@/lib/i18n/user-locale"
import {
  DEFAULT_SITE_URL,
  getAdminActionsDict,
  requireAdminAuth,
  revalidateAdminAll,
  sanitizeText,
  sendSystemEmail,
} from "@/lib/auth/admin-auth"
import {
  closeOtherOffersOnUnitSold,
  getActiveClosingDealSets,
  getUnitActiveClosingDeal,
  notifyEligibleWaitlistOnReopen,
} from "@/lib/offers/lifecycle"
import { evaluateGeorgiaAreaProximity } from "@/lib/properties/matcher"
import {
  getUnifiedUnitCode,
  getUnitImagesCount,
  getUnitMetaObject,
  getUnitUploadedDocsCount,
  isUnitDocsSatisfied,
  type UnitDocKey,
} from "@/lib/properties/unit-display-helpers"

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

const ALLOWED_PROPERTY_STATUSES = new Set([
  "pending",
  "under_review",
  "active",
  "offer_received",
  "transferring",
  "sold",
  "rejected",
  "paused_by_seller",
  "paused_by_admin",
  "deleted_by_seller",
])

const ALLOWED_UPLOAD_EXTS = new Set(["jpg", "jpeg", "png", "webp", "pdf"])
const ALLOWED_UPLOAD_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "application/pdf",
])
const EXT_TO_SAFE_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
}
const MAX_DOC_UPLOAD_BYTES = 10 * 1024 * 1024 // 10 MB

const SAFE_PRIVATE_DOC_PATH_REGEX =
  /^documents\/[a-zA-Z0-9_-]{4,64}\/[a-zA-Z0-9._-]{4,120}$/

export const PENDING_ADMIN_TAG = "__PENDING_ADMIN_VERIFICATION__"

export type AdminUpdatePropertyPayload = {
  propertyId: string
  project_name?: string
  developer_name?: string
  area?: string
  exact_street?: string
  house_number?: string
  cadastral_code?: string
  unit_type?: string
  size?: number | null
  rooms?: number | null
  bedrooms?: number | null
  bathrooms?: number | null
  floor_number?: number | null
  total_floors?: number | null
  finishing?: string
  delivery_status?: string
  contract_price?: number | null
  paid_amount?: number | null
  market_price?: number | null
  installment_amount?: number | null
  installment_frequency?: string
  years_left?: number | null
  description?: string
}

export function isValidUuid(val: unknown): boolean {
  return UUID_REGEX.test(String(val || "").trim())
}

export function escapeEmailHtml(val: unknown): string {
  return String(val || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function sanitizeSafeHttpUrl(rawUrl: unknown): string | null {
  const clean = String(rawUrl || "").trim()
  if (!clean || clean.length > 2000) return null
  try {
    const parsed = new URL(clean)
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null
    }
    if (
      process.env.NODE_ENV === "production" &&
      parsed.protocol !== "https:"
    ) {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

export function getAdminI18nForLocale(targetLocale?: string | null) {
  const { dict, locale, dir } = getI18nForLocale(targetLocale)
  const msg = ((dict as Record<string, any>)?.serverActions?.admin ||
    {}) as Record<string, string>
  const oDict = ((dict as Record<string, any>)?.accountPages?.offers ||
    {}) as Record<string, string>
  return { msg, oDict, locale, dir }
}

// فحص البصمة الثنائية الحقيقية للملف (Magic Bytes) لمنع رفع ملفات HTML/SVG متنكرة بامتداد صورة أو PDF
function matchesExpectedMagicBytes(bytes: Uint8Array, ext: string): boolean {
  if (!bytes || bytes.length < 12) return false
  if (ext === "jpg" || ext === "jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (ext === "png") {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    )
  }
  if (ext === "webp") {
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    )
  }
  if (ext === "pdf") {
    return (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    )
  }
  return false
}

function sanitizeAdminDirectDocUrl(rawUrl: unknown): string | null {
  const clean = String(rawUrl || "").trim()
  if (!clean) return null

  if (clean.startsWith("/api/storage/document?")) {
    try {
      const parsed = new URL(clean, "https://dualdealz.com")
      if (parsed.pathname !== "/api/storage/document") return null
      const docPath = String(parsed.searchParams.get("path") || "").trim()
      if (
        !docPath ||
        docPath.includes("..") ||
        docPath.includes("\\") ||
        !SAFE_PRIVATE_DOC_PATH_REGEX.test(docPath)
      ) {
        return null
      }
      return `/api/storage/document?path=${encodeURIComponent(docPath)}`
    } catch {
      return null
    }
  }

  return sanitizeSafeHttpUrl(clean)
}

async function closeOpenOffersForRemovedOrPausedUnit(
  supabase: any,
  propertyId: string,
  projectName?: string | null
) {
  const { data: unitOffers } = await supabase
    .from("property_offers")
    .select("id, buyer_user_id, status, initiated_by, diff_reasons")
    .eq("property_id", propertyId)
    .in("status", [
      "pending_admin",
      "pending_seller",
      "counter_offered",
      "unit_locked",
      "recommended",
    ])

  const pureRecIds: string[] = []
  const realOfferRows: any[] = []
  for (const o of unitOffers || []) {
    const diffs = Array.isArray(o.diff_reasons) ? o.diff_reasons : []
    const isCompatPendingAdmin =
      o.status === "recommended" &&
      (o.initiated_by === "buyer" || diffs.includes(PENDING_ADMIN_TAG))
    if (o.status === "recommended" && !isCompatPendingAdmin) {
      pureRecIds.push(String(o.id))
    } else {
      realOfferRows.push(o)
    }
  }

  if (pureRecIds.length > 0) {
    await supabase.from("property_offers").delete().in("id", pureRecIds)
  }

  const nowIso = new Date().toISOString()
  for (const o of realOfferRows) {
    const cleanedDiffs = (
      Array.isArray(o.diff_reasons) ? o.diff_reasons : []
    ).filter((d: string) => d !== PENDING_ADMIN_TAG)
    await supabase
      .from("property_offers")
      .update({
        status: "rejected",
        diff_reasons: cleanedDiffs,
        updated_at: nowIso,
      })
      .eq("id", o.id)
  }

  const buyerIds = Array.from(
    new Set(realOfferRows.map((o: any) => o.buyer_user_id).filter(Boolean))
  ) as string[]

  if (buyerIds.length > 0) {
    const notifsPayload = await Promise.all(
      buyerIds.map(async (bId) => {
        const bLocale = await resolveUserPreferredLocale(supabase, {
          userId: bId,
          fallbackLocale: DEFAULT_FALLBACK_LOCALE,
        })
        const bI18n = getAdminI18nForLocale(bLocale)
        const bProject = projectName || bI18n.msg.defaultProjectWord
        return {
          user_id: bId,
          role: "client",
          title: `ℹ️ ${bI18n.oDict.unitWithdrawnBuyerNotifTitle || bI18n.msg.notifPausedAdminTitle} (${bProject})`,
          message:
            bI18n.oDict.unitWithdrawnBuyerNotifMsg ||
            bI18n.msg.notifPausedAdminMsg,
          type: "status_update",
          link: "/account/offers?role=buyer",
          is_read: false,
        }
      })
    )
    await supabase.from("notifications").insert(notifsPayload)
  }
}

export async function updatePropertyStatusService(
  propertyId: string,
  status: string,
  reason?: string,
  options?: { allowWhatsAppDocsVerify?: boolean }
) {
  const { t: msg } = await getAdminActionsDict()

  try {
    const { supabase, adminUser } = await requireAdminAuth([
      "admin",
      "moderator",
      "sales",
    ])
    if (!isValidUuid(propertyId)) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    const cleanReason =
      reason !== undefined ? sanitizeText(reason, 600) : undefined

    const cleanStatus = sanitizeText(status, 40).toLowerCase()
    if (!ALLOWED_PROPERTY_STATUSES.has(cleanStatus)) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    const { data: prop } = await supabase
      .from("sell_requests")
      .select(
        "id, code, user_id, status, project_name, area, unit_type, paid_amount, contract_price, name, email, documents, images"
      )
      .eq("id", propertyId)
      .maybeSingle()

    if (!prop) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    const currentUnitStatus = String(prop?.status || "").trim().toLowerCase()
    const unitCode = getUnifiedUnitCode(prop.id, prop.code)

    if (currentUnitStatus === "sold" && cleanStatus !== "sold") {
      return {
        success: false,
        error: msg.unitSoldLocked,
      }
    }

    // حماية الصفقة القائمة: أي وحدة عليها عرض accepted غير مباع تُدار حصراً من قسم الصفقات
    const activeDeal = await getUnitActiveClosingDeal(
      supabase,
      String(propertyId)
    )
    if (activeDeal && cleanStatus !== currentUnitStatus) {
      return {
        success: false,
        error: msg.unitHasActiveDealBlocked,
      }
    }

    const currentDocsObj =
      prop.documents && typeof prop.documents === "object"
        ? { ...prop.documents }
        : {}

    if (cleanStatus === "active") {
      const docsSatisfied = isUnitDocsSatisfied(prop)
      if (!docsSatisfied && !options?.allowWhatsAppDocsVerify) {
        return {
          success: false,
          code: "DOCS_INCOMPLETE",
          uploadedDocsCount: getUnitUploadedDocsCount(prop.documents),
          error: msg.docsIncompletePublishBlocked,
        }
      }
    }

    const updatePayload: Record<string, any> = {
      status: cleanStatus,
    }

    if (cleanStatus === "active") {
      updatePayload.docs_verified = true
      updatePayload.approved_at = new Date().toISOString()
      updatePayload.admin_note = null

      if (options?.allowWhatsAppDocsVerify) {
        currentDocsObj.__unit_meta = {
          ...getUnitMetaObject(currentDocsObj),
          whatsapp_docs_verified: true,
          whatsapp_docs_verified_at: new Date().toISOString(),
          whatsapp_docs_verified_by:
            adminUser.name || adminUser.email || "Admin",
          ready_for_admin_review: true,
        }
        updatePayload.documents = currentDocsObj
      }
    } else if (cleanStatus === "sold") {
      updatePayload.admin_note = null
    } else if (cleanReason !== undefined) {
      updatePayload.admin_note = cleanReason || null
    }

    const { error } = await supabase
      .from("sell_requests")
      .update(updatePayload)
      .eq("id", propertyId)

    if (error) {
      const fallbackPayload: Record<string, any> = { status: cleanStatus }
      if (cleanStatus === "active" || cleanStatus === "sold") {
        fallbackPayload.admin_note = null
      } else if (cleanReason !== undefined) {
        fallbackPayload.admin_note = cleanReason || null
      }
      const { error: fallbackError } = await supabase
        .from("sell_requests")
        .update(fallbackPayload)
        .eq("id", propertyId)

      if (fallbackError) {
        return {
          success: false,
          error: msg.updatePropertyFailed,
        }
      }
    }

    const sellerLocale = await resolveUserPreferredLocale(supabase, {
      userId: prop?.user_id || null,
      email: prop?.email || null,
      fallbackLocale: DEFAULT_FALLBACK_LOCALE,
    })
    const sellerI18n = getAdminI18nForLocale(sellerLocale)
    const sMsg = sellerI18n.msg
    const sDir = sellerI18n.dir

    const projectLabelForSeller = prop?.project_name || sMsg.defaultProjectWord
    const resolvedArea =
      prop?.area || prop?.documents?.__unit_meta?.area || ""

    try {
      if (
        cleanStatus === "pending" ||
        cleanStatus === "under_review" ||
        cleanStatus === "rejected" ||
        cleanStatus === "paused_by_seller" ||
        cleanStatus === "paused_by_admin" ||
        cleanStatus === "deleted_by_seller"
      ) {
        await closeOpenOffersForRemovedOrPausedUnit(
          supabase,
          String(propertyId),
          prop?.project_name
        )
      } else if (cleanStatus === "active") {
        await notifyEligibleWaitlistOnReopen(supabase, {
          unitId: String(propertyId),
          projectTitle: projectLabelForSeller,
          sendEmails: false,
        })
      } else if (cleanStatus === "sold") {
        await closeOtherOffersOnUnitSold(supabase, {
          unitId: String(propertyId),
          winningOfferId: null,
          projectTitle: projectLabelForSeller,
        })
      }
    } catch {}

    if (prop?.user_id) {
      const sellerNotifMap: Record<
        string,
        { title: string; message: string; type: string }
      > = {
        active: {
          title: sMsg.notifActiveTitle,
          message: `${sMsg.notifActiveMsg} (${projectLabelForSeller} · ${unitCode})`,
          type: "status_update",
        },
        under_review: {
          title: `${sMsg.notifUnderReviewTitle} (${projectLabelForSeller})`,
          message: cleanReason
            ? `${sMsg.reasonWord}: ${cleanReason}`
            : `${sMsg.notifUnderReviewMsg} (${projectLabelForSeller} · ${unitCode})`,
          type: "status_update",
        },
        pending: {
          title: `${sMsg.notifPendingTitle} (${projectLabelForSeller})`,
          message: cleanReason
            ? `${sMsg.reasonWord}: ${cleanReason}`
            : `${sMsg.notifPendingMsg} (${projectLabelForSeller} · ${unitCode})`,
          type: "status_update",
        },
        paused_by_admin: {
          title: `${sMsg.notifPausedAdminTitle} (${projectLabelForSeller})`,
          message: cleanReason
            ? `${sMsg.reasonWord}: ${cleanReason}`
            : `${sMsg.notifPausedAdminMsg} (${projectLabelForSeller} · ${unitCode})`,
          type: "status_update",
        },
        offer_received: {
          title: sMsg.notifOfferTitle,
          message: `${sMsg.notifOfferMsg} (${projectLabelForSeller})`,
          type: "new_offer",
        },
        transferring: {
          title: sMsg.notifTransferTitle,
          message: `${sMsg.notifTransferMsg} (${projectLabelForSeller})`,
          type: "status_update",
        },
        sold: {
          title: sMsg.notifSoldTitle,
          message: `${sMsg.notifSoldMsg} (${projectLabelForSeller})`,
          type: "status_update",
        },
        rejected: {
          title: sMsg.notifRejectedTitle,
          message: cleanReason
            ? `${sMsg.notifRejectedReasonPrefix}: ${cleanReason}`
            : `${sMsg.notifRejectedMsg} (${projectLabelForSeller})`,
          type: "status_update",
        },
      }

      const sellerNotif = sellerNotifMap[cleanStatus]
      if (sellerNotif) {
        try {
          await supabase.from("notifications").insert({
            user_id: prop.user_id,
            role: "client",
            title: sellerNotif.title,
            message: sellerNotif.message,
            type: sellerNotif.type,
            link: `/account?view=seller&unitId=${prop.id}`,
            is_read: false,
          })
        } catch {}
      }
    }

    if (cleanStatus === "active" && prop) {
      try {
        const unitCash = Number(prop.paid_amount || 0)
        const unitArea = String(resolvedArea).trim()

        const [{ data: buyers }, dealSets] = await Promise.all([
          supabase
            .from("buy_requests")
            .select(
              "id, user_id, available_cash, budget, preferred_areas, status"
            )
            .not("user_id", "is", null),
          getActiveClosingDealSets(supabase),
        ])

        const matchedBuyerIds = new Set<string>()

        ;(buyers || []).forEach((b: any) => {
          const bStatus = String(b.status || "new").trim().toLowerCase()
          if (bStatus === "closed" || bStatus === "archived") return
          if (!b.user_id || String(b.user_id) === String(prop.user_id)) return
          if (
            dealSets.activeDealBuyerUserIds.has(String(b.user_id)) ||
            dealSets.activeDealLeadIds.has(String(b.id))
          ) {
            return
          }

          const buyerMaxCash = Number(b.available_cash || b.budget || 0)
          const areas: string[] = Array.isArray(b.preferred_areas)
            ? b.preferred_areas
            : []

          const cashMatches =
            buyerMaxCash === 0 ||
            unitCash === 0 ||
            unitCash <= buyerMaxCash * 1.25
          const areaEval = evaluateGeorgiaAreaProximity(unitArea, areas)
          const areaMatches =
            areas.length === 0 ||
            !unitArea ||
            areaEval.relation === "exact" ||
            areaEval.relation === "nearby" ||
            areaEval.relation === "same_city"

          if (cashMatches && areaMatches) {
            matchedBuyerIds.add(String(b.user_id))
          }
        })

        if (matchedBuyerIds.size > 0) {
          const cashFormatted = unitCash.toLocaleString("en-US")
          const buyerNotifs = await Promise.all(
            Array.from(matchedBuyerIds).map(async (buyerUserId) => {
              const bLocale = await resolveUserPreferredLocale(supabase, {
                userId: buyerUserId,
                fallbackLocale: DEFAULT_FALLBACK_LOCALE,
              })
              const bI18n = getAdminI18nForLocale(bLocale)
              const bProject =
                prop?.project_name || bI18n.msg.defaultProjectWord
              return {
                user_id: buyerUserId,
                role: "client",
                title: `${bI18n.msg.matchBuyerTitle} ${unitArea} 🎯`,
                message: `(${bProject}) — $${cashFormatted}`,
                type: "property_match",
                link: `/opportunities/${prop.id}`,
                is_read: false,
              }
            })
          )

          await supabase.from("notifications").insert(buyerNotifs)
        }
      } catch (e) {
        console.error("Smart Match Notification Error:", e)
      }
    }

    if (prop?.email) {
      const accountUrl = `${DEFAULT_SITE_URL}/account?view=seller&unitId=${encodeURIComponent(prop.id)}`
      const safeProjectHtml = escapeEmailHtml(projectLabelForSeller)
      const safeUnitCodeHtml = escapeEmailHtml(unitCode)
      const safeNameHtml = escapeEmailHtml(prop.name || sMsg.dearClient)
      const reasonBlock = cleanReason
        ? `<div style="margin: 14px 0; padding: 12px 16px; background: #fffbeb; border: 1px solid #fcd34d; border-radius: 10px; color: #78350f;"><strong>${sMsg.reasonWord}:</strong> ${escapeEmailHtml(cleanReason)}</div>`
        : ""

      const statusMessages: Record<string, { subject: string; body: string }> =
        {
          active: {
            subject: sMsg.emailActiveSubject,
            body: `${sMsg.emailActiveBody} <strong>${safeProjectHtml} (${safeUnitCodeHtml})</strong>.`,
          },
          under_review: {
            subject: `${sMsg.emailUnderReviewSubject} (${projectLabelForSeller})`,
            body: `${sMsg.emailUnderReviewBody} <strong>${safeProjectHtml} (${safeUnitCodeHtml})</strong>.${reasonBlock}`,
          },
          pending: {
            subject: `${sMsg.emailPendingSubject} (${projectLabelForSeller})`,
            body: `${sMsg.emailPendingBody} <strong>${safeProjectHtml} (${safeUnitCodeHtml})</strong>.${reasonBlock}`,
          },
          paused_by_admin: {
            subject: `${sMsg.emailPausedAdminSubject} (${projectLabelForSeller})`,
            body: `${sMsg.emailPausedAdminBody} <strong>${safeProjectHtml} (${safeUnitCodeHtml})</strong>.${reasonBlock}`,
          },
          offer_received: {
            subject: sMsg.emailOfferSubject,
            body: `${sMsg.emailOfferBody} <strong>${safeProjectHtml} (${safeUnitCodeHtml})</strong>.`,
          },
          transferring: {
            subject: sMsg.emailTransferSubject,
            body: `${sMsg.emailTransferBody} <strong>${safeProjectHtml} (${safeUnitCodeHtml})</strong>.`,
          },
          sold: {
            subject: sMsg.emailSoldSubject,
            body: `${sMsg.emailSoldBody} <strong>${safeProjectHtml} (${safeUnitCodeHtml})</strong>.`,
          },
          rejected: {
            subject: sMsg.emailRejectedSubject,
            body: `${sMsg.emailRejectedBody} <strong>${safeProjectHtml} (${safeUnitCodeHtml})</strong>.${reasonBlock}`,
          },
        }

      const emailObj = statusMessages[cleanStatus]
      if (emailObj) {
        await sendSystemEmail({
          to: prop.email,
          senderName: "DualDealz",
          subject: emailObj.subject,
          html: `<div dir="${sDir}" style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 14px; overflow: hidden; background: #ffffff; color: #0f1d40;">
                  <div style="background: #0f1d40; padding: 16px 22px; color: #ffffff; font-weight: bold; font-size: 16px;">DualDealz</div>
                  <div style="padding: 22px; line-height: 1.8; font-size: 14px;">
                    <h2 style="margin-top: 0; color: #0f1d40; font-size: 17px;">${sMsg.greetingWord} ${safeNameHtml}</h2>
                    <p>${emailObj.body}</p>
                    <div style="margin-top: 20px; text-align: center;">
                      <a href="${accountUrl}" style="display: inline-block; background: #007a5a; color: #ffffff; text-decoration: none; font-weight: bold; padding: 11px 24px; border-radius: 10px; font-size: 13px;">${sMsg.emailTrackUnitBtn}</a>
                    </div>
                  </div>
                 </div>`,
        })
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

export async function verifyUnitDocsViaWhatsAppService(payload: {
  propertyId: string
  verified?: boolean
  publishImmediately?: boolean
}) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase, adminUser } = await requireAdminAuth([
      "admin",
      "moderator",
      "sales",
    ])
    if (!isValidUuid(payload.propertyId)) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    const { data: prop } = await supabase
      .from("sell_requests")
      .select(
        "id, code, user_id, email, project_name, status, documents, images"
      )
      .eq("id", payload.propertyId)
      .maybeSingle()

    if (!prop) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    const markVerified = payload.verified !== false
    const currentDocs =
      prop.documents && typeof prop.documents === "object"
        ? { ...prop.documents }
        : {}
    const currentMeta = getUnitMetaObject(currentDocs)

    currentDocs.__unit_meta = {
      ...currentMeta,
      whatsapp_docs_verified: markVerified,
      whatsapp_docs_verified_at: markVerified ? new Date().toISOString() : null,
      whatsapp_docs_verified_by: markVerified
        ? adminUser.name || adminUser.email || "Admin"
        : null,
      ready_for_admin_review:
        markVerified || getUnitUploadedDocsCount(currentDocs) >= 4,
    }

    const { error } = await supabase
      .from("sell_requests")
      .update({
        documents: currentDocs,
        docs_verified:
          markVerified || getUnitUploadedDocsCount(currentDocs) >= 4,
      })
      .eq("id", payload.propertyId)

    if (error) {
      const { error: fbErr } = await supabase
        .from("sell_requests")
        .update({ documents: currentDocs })
        .eq("id", payload.propertyId)
      if (fbErr) return { success: false, error: msg.updatePropertyFailed }
    }

    if (markVerified && payload.publishImmediately) {
      return updatePropertyStatusService(
        payload.propertyId,
        "active",
        undefined,
        { allowWhatsAppDocsVerify: true }
      )
    }

    if (markVerified && prop.user_id) {
      try {
        const sellerLocale = await resolveUserPreferredLocale(supabase, {
          userId: prop.user_id,
          email: prop.email || null,
          fallbackLocale: DEFAULT_FALLBACK_LOCALE,
        })
        const sMsg = getAdminI18nForLocale(sellerLocale).msg
        await supabase.from("notifications").insert({
          user_id: prop.user_id,
          role: "client",
          title: `${sMsg.notifWaDocsVerifiedTitle} (${prop.project_name || sMsg.defaultProjectWord})`,
          message: `${sMsg.notifWaDocsVerifiedMsg} (${getUnifiedUnitCode(prop.id, prop.code)})`,
          type: "status_update",
          link: `/account?view=seller&unitId=${prop.id}`,
          is_read: false,
        })
      } catch {}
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

export async function adminUploadUnitDocumentService(formData: FormData) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase, adminUser } = await requireAdminAuth([
      "admin",
      "moderator",
      "sales",
    ])

    const propertyId = sanitizeText(formData.get("propertyId"), 120)
    const rawDocKey = sanitizeText(formData.get("docKey"), 40)
    const docKey: UnitDocKey =
      rawDocKey === "contract" ||
      rawDocKey === "receipts" ||
      rawDocKey === "statement" ||
      rawDocKey === "passport"
        ? rawDocKey
        : "contract"

    const rawDirectUrl = String(formData.get("fileUrl") || "").trim()
    const directUrl = rawDirectUrl
      ? sanitizeAdminDirectDocUrl(rawDirectUrl)
      : null
    const file = formData.get("file") as File | null

    if (!isValidUuid(propertyId)) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    if (rawDirectUrl && !directUrl) {
      return { success: false, error: msg.missingFileOrUrlError }
    }

    const { data: prop } = await supabase
      .from("sell_requests")
      .select("id, user_id, project_name, documents, images")
      .eq("id", propertyId)
      .maybeSingle()

    if (!prop) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    let finalUrl = directUrl || ""
    let finalFileName = sanitizeText(
      formData.get("fileName") || `${docKey}.pdf`,
      180
    )

    if (!finalUrl && file && file.size > 0) {
      if (file.size > MAX_DOC_UPLOAD_BYTES) {
        return {
          success: false,
          error: msg.fileTooLargeError,
        }
      }

      finalFileName = sanitizeText(file.name || finalFileName, 180)
      const ext = (file.name.split(".").pop() || "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
      const mime = String(file.type || "").toLowerCase().trim()

      if (
        !ALLOWED_UPLOAD_EXTS.has(ext) ||
        (mime && !ALLOWED_UPLOAD_MIMES.has(mime))
      ) {
        return {
          success: false,
          error: msg.storageUploadError,
        }
      }

      const arrayBuffer = await file.arrayBuffer()
      const fileBytes = new Uint8Array(arrayBuffer)

      if (!matchesExpectedMagicBytes(fileBytes, ext)) {
        return {
          success: false,
          error: msg.storageUploadError,
        }
      }

      const safeContentType =
        EXT_TO_SAFE_MIME[ext] || "application/octet-stream"
      const safeFolderId = String(prop.id).replace(/[^a-zA-Z0-9_-]/g, "")
      const storagePath = `documents/${safeFolderId}/${docKey}-${Date.now()}.${ext}`

      try {
        const { data: existingBucket } = await supabase.storage.getBucket(
          "unit-documents"
        )
        if (!existingBucket) {
          await supabase.storage.createBucket("unit-documents", {
            public: false,
            fileSizeLimit: MAX_DOC_UPLOAD_BYTES,
            allowedMimeTypes: [
              "image/jpeg",
              "image/jpg",
              "image/png",
              "image/webp",
              "application/pdf",
            ],
          })
        }
      } catch {}

      const { error: upErr } = await supabase.storage
        .from("unit-documents")
        .upload(storagePath, fileBytes, {
          contentType: safeContentType,
          upsert: true,
        })

      if (upErr) {
        return {
          success: false,
          error: msg.storageUploadError,
        }
      }

      finalUrl = `/api/storage/document?path=${encodeURIComponent(storagePath)}`
    }

    if (!finalUrl) {
      return { success: false, error: msg.missingFileOrUrlError }
    }

    const currentDocs =
      prop.documents && typeof prop.documents === "object"
        ? { ...prop.documents }
        : {}

    currentDocs[docKey] = {
      url: finalUrl,
      name: finalFileName,
      uploaded_at: new Date().toLocaleDateString("en-GB"),
      uploaded_by: adminUser.name || "Admin",
      status: "verified",
    }
    if (docKey === "passport") delete currentDocs.national_id

    const docsReady =
      getUnitUploadedDocsCount(currentDocs) >= 4 ||
      Boolean(getUnitMetaObject(currentDocs).whatsapp_docs_verified)
    const hasPhotos = getUnitImagesCount(prop) > 0

    currentDocs.__unit_meta = {
      ...getUnitMetaObject(currentDocs),
      ready_for_admin_review: docsReady && hasPhotos,
    }

    const { error } = await supabase
      .from("sell_requests")
      .update({
        documents: currentDocs,
        docs_verified: docsReady,
      })
      .eq("id", propertyId)

    if (error) {
      await supabase
        .from("sell_requests")
        .update({ documents: currentDocs })
        .eq("id", propertyId)
    }

    revalidateAdminAll()
    return {
      success: true,
      url: finalUrl,
      documents: currentDocs,
    }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function adminUpdatePropertyDataService(
  payload: AdminUpdatePropertyPayload
) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth([
      "admin",
      "moderator",
      "sales",
    ])
    if (!isValidUuid(payload.propertyId)) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    const { data: prop } = await supabase
      .from("sell_requests")
      .select("id, documents")
      .eq("id", payload.propertyId)
      .maybeSingle()

    if (!prop) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    const numOrNull = (val: unknown) => {
      if (val === "" || val === null || val === undefined) return null
      const n = Number(val)
      return Number.isFinite(n) && n >= 0 ? n : null
    }

    const floorOrNull = (val: unknown) => {
      if (val === "" || val === null || val === undefined) return null
      const n = Number(val)
      return Number.isFinite(n)
        ? Math.max(-3, Math.min(120, Math.round(n)))
        : null
    }

    const contractPriceVal = numOrNull(payload.contract_price)
    const rawPaidVal = numOrNull(payload.paid_amount)
    const paidAmountVal =
      contractPriceVal !== null &&
      rawPaidVal !== null &&
      contractPriceVal > 0 &&
      rawPaidVal > contractPriceVal
        ? contractPriceVal
        : rawPaidVal

    const cleanProject = sanitizeText(payload.project_name || "", 160)
    const cleanDeveloper = sanitizeText(payload.developer_name || "", 140)
    const cleanArea = sanitizeText(payload.area || "", 140)
    const cleanStreet = sanitizeText(payload.exact_street || "", 180)
    const cleanHouse = sanitizeText(payload.house_number || "", 40)
    const cleanCadastral = sanitizeText(payload.cadastral_code || "", 80)
    const cleanUnitType = sanitizeText(payload.unit_type || "", 80)
    const cleanFinishing = sanitizeText(payload.finishing || "", 80)
    const cleanDelivery = sanitizeText(payload.delivery_status || "", 80)
    const cleanFreq = sanitizeText(payload.installment_frequency || "", 60)
    const cleanDesc = sanitizeText(payload.description || "", 2000)

    const currentDocs =
      prop.documents && typeof prop.documents === "object"
        ? { ...prop.documents }
        : {}

    const floorVal = floorOrNull(payload.floor_number)

    const nextMeta = {
      ...getUnitMetaObject(currentDocs),
      developer_name: cleanDeveloper || null,
      area: cleanArea || null,
      exact_street: cleanStreet || null,
      house_number: cleanHouse || null,
      cadastral_code: cleanCadastral || null,
      unit_type: cleanUnitType || null,
      size: numOrNull(payload.size),
      rooms: numOrNull(payload.rooms),
      bedrooms: numOrNull(payload.bedrooms),
      bathrooms: numOrNull(payload.bathrooms),
      floor_number: floorVal,
      total_floors: numOrNull(payload.total_floors),
      finishing: cleanFinishing || null,
      delivery_status: cleanDelivery || null,
      installment_amount: numOrNull(payload.installment_amount),
      installment_frequency: cleanFreq || null,
      years_left: numOrNull(payload.years_left),
    }

    currentDocs.__unit_meta = nextMeta

    const fullUpdate: Record<string, any> = {
      project_name: cleanProject || null,
      developer_name: cleanDeveloper || null,
      area: cleanArea || null,
      exact_street: cleanStreet || null,
      house_number: cleanHouse || null,
      cadastral_code: cleanCadastral || null,
      unit_type: cleanUnitType || null,
      size: numOrNull(payload.size),
      rooms: numOrNull(payload.rooms),
      bedrooms: numOrNull(payload.bedrooms),
      bathrooms: numOrNull(payload.bathrooms),
      floor_number: floorVal,
      total_floors: numOrNull(payload.total_floors),
      finishing: cleanFinishing || null,
      delivery_status: cleanDelivery || null,
      contract_price: contractPriceVal,
      paid_amount: paidAmountVal,
      market_price: numOrNull(payload.market_price),
      installment_amount: numOrNull(payload.installment_amount),
      installment_frequency: cleanFreq || null,
      years_left: numOrNull(payload.years_left),
      description: cleanDesc || null,
      documents: currentDocs,
    }

    const { error } = await supabase
      .from("sell_requests")
      .update(fullUpdate)
      .eq("id", payload.propertyId)

    if (error) {
      const coreUpdate: Record<string, any> = {
        project_name: cleanProject || null,
        developer_name: cleanDeveloper || null,
        area: cleanArea || null,
        unit_type: cleanUnitType || null,
        size: numOrNull(payload.size),
        rooms: numOrNull(payload.rooms),
        bathrooms: numOrNull(payload.bathrooms),
        finishing: cleanFinishing || null,
        delivery_status: cleanDelivery || null,
        contract_price: contractPriceVal,
        paid_amount: paidAmountVal,
        market_price: numOrNull(payload.market_price),
        installment_amount: numOrNull(payload.installment_amount),
        installment_frequency: cleanFreq || null,
        years_left: numOrNull(payload.years_left),
        description: cleanDesc || null,
        documents: currentDocs,
      }
      const { error: fbErr } = await supabase
        .from("sell_requests")
        .update(coreUpdate)
        .eq("id", payload.propertyId)

      if (fbErr) {
        return { success: false, error: msg.updatePropertyFailed }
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

export async function savePropertyAdminNoteService(payload: {
  propertyId: string
  adminNote: string
}) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth([
      "admin",
      "moderator",
      "sales",
    ])
    if (!isValidUuid(payload.propertyId)) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    const cleanNote = sanitizeText(payload.adminNote || "", 600)

    const { data: prop } = await supabase
      .from("sell_requests")
      .select("id, code, user_id, project_name, name, email")
      .eq("id", payload.propertyId)
      .maybeSingle()

    const { error } = await supabase
      .from("sell_requests")
      .update({ admin_note: cleanNote || null })
      .eq("id", payload.propertyId)

    if (error) {
      return { success: false, error: msg.updatePropertyFailed }
    }

    if (cleanNote && (prop?.user_id || prop?.email)) {
      const sellerLocale = await resolveUserPreferredLocale(supabase, {
        userId: prop.user_id || null,
        email: prop.email || null,
        fallbackLocale: DEFAULT_FALLBACK_LOCALE,
      })
      const sellerI18n = getAdminI18nForLocale(sellerLocale)
      const sMsg = sellerI18n.msg
      const sDir = sellerI18n.dir
      const projectLabel = prop.project_name || sMsg.defaultProjectWord

      if (prop.user_id) {
        try {
          await supabase.from("notifications").insert({
            user_id: prop.user_id,
            role: "client",
            title: `📝 ${sMsg.notifAdminNoteTitle || sMsg.notifRejectedTitle} (${projectLabel})`,
            message: cleanNote,
            type: "status_update",
            link: `/account?view=seller&unitId=${prop.id}`,
            is_read: false,
          })
        } catch {}
      }

      if (prop.email) {
        const unitCode = getUnifiedUnitCode(prop.id, prop.code)
        const accountUrl = `${DEFAULT_SITE_URL}/account?view=seller&unitId=${encodeURIComponent(prop.id)}`
        await sendSystemEmail({
          to: prop.email,
          senderName: "DualDealz",
          subject: `${sMsg.emailAdminNoteSubject} (${projectLabel})`,
          html: `<div dir="${sDir}" style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 14px; overflow: hidden; background: #ffffff; color: #0f1d40;">
                  <div style="background: #0f1d40; padding: 16px 22px; color: #ffffff; font-weight: bold; font-size: 16px;">DualDealz</div>
                  <div style="padding: 22px; line-height: 1.8; font-size: 14px;">
                    <h2 style="margin-top: 0; color: #0f1d40; font-size: 17px;">${sMsg.greetingWord} ${escapeEmailHtml(prop.name || sMsg.dearClient)}</h2>
                    <p>${sMsg.emailAdminNoteIntro} <strong>${escapeEmailHtml(projectLabel)} (${escapeEmailHtml(unitCode)})</strong></p>
                    <div style="margin: 14px 0; padding: 12px 16px; background: #fffbeb; border: 1px solid #fcd34d; border-radius: 10px; color: #78350f;">${escapeEmailHtml(cleanNote)}</div>
                    <div style="margin-top: 20px; text-align: center;">
                      <a href="${accountUrl}" style="display: inline-block; background: #007a5a; color: #ffffff; text-decoration: none; font-weight: bold; padding: 11px 24px; border-radius: 10px; font-size: 13px;">${sMsg.emailReviewEditBtn}</a>
                    </div>
                  </div>
                 </div>`,
        })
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

export async function deletePropertyService(propertyId: string) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth(["admin"])
    if (!isValidUuid(propertyId)) {
      return { success: false, error: msg.deletePropertyFailed }
    }

    const { data: prop } = await supabase
      .from("sell_requests")
      .select("id, status, project_name")
      .eq("id", propertyId)
      .maybeSingle()

    if (!prop) {
      return { success: true, softDeleted: false }
    }

    const st = String(prop.status || "").trim().toLowerCase()
    if (st === "sold") {
      return { success: false, error: msg.unitSoldLocked }
    }

    const activeDeal = await getUnitActiveClosingDeal(
      supabase,
      String(propertyId)
    )
    if (st === "transferring" || Boolean(activeDeal)) {
      return { success: false, error: msg.unitHasActiveDealBlocked }
    }

    // المرحلة 1 (حذف آمن لسلة المحذوفات): إذا لم تكن الوحدة في خانة "محذوفة" بعد، تُنقل إليها أولاً
    if (st !== "deleted_by_seller") {
      const nowIso = new Date().toISOString()

      const { error: softErr } = await supabase
        .from("sell_requests")
        .update({
          previous_status: prop.status || "pending",
          status: "deleted_by_seller",
          submission_type: "deleted_by_admin",
          is_featured: false,
          boost_tier: null,
          featured_status: "none",
          featured_until: null,
          last_seller_edit_at: nowIso,
        })
        .eq("id", propertyId)

      if (softErr) {
        const { error: fbErr } = await supabase
          .from("sell_requests")
          .update({
            status: "deleted_by_seller",
            is_featured: false,
          })
          .eq("id", propertyId)
        if (fbErr) {
          return { success: false, error: msg.deletePropertyFailed }
        }
      }

      try {
        await closeOpenOffersForRemovedOrPausedUnit(
          supabase,
          String(propertyId),
          prop.project_name
        )
      } catch {}

      revalidateAdminAll()
      return { success: true, softDeleted: true }
    }

    // المرحلة 2 (الحذف النهائي من داخل خانة "محذوفة"): مسح دائم من قاعدة البيانات
    try {
      const { data: linkedOffers } = await supabase
        .from("property_offers")
        .select("id")
        .eq("property_id", propertyId)

      const offerIds = (linkedOffers || []).map((o: any) => String(o.id))
      if (offerIds.length > 0) {
        await supabase.from("property_offers").delete().in("id", offerIds)
        for (const oId of offerIds) {
          try {
            await supabase
              .from("notifications")
              .delete()
              .ilike("link", `%offerId=${oId}%`)
          } catch {}
        }
      }
    } catch {}

    const { error } = await supabase
      .from("sell_requests")
      .delete()
      .eq("id", propertyId)
    if (error) return { success: false, error: msg.deletePropertyFailed }
    revalidateAdminAll()
    return { success: true, softDeleted: false }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function managePropertyPromotionService(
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
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth(["admin", "moderator"])
    if (!isValidUuid(propertyId)) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    const { data: prop } = await supabase
      .from("sell_requests")
      .select(
        "id, code, user_id, email, status, project_name, name, is_featured, featured_days, featured_price, featured_until, boost_tier, views_count, documents"
      )
      .eq("id", propertyId)
      .maybeSingle()

    if (!prop) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    const currentDocs =
      prop.documents && typeof prop.documents === "object"
        ? { ...prop.documents }
        : {}
    const currentMeta = getUnitMetaObject(currentDocs)

    if (action === "activate") {
      const unitSt = String(prop.status || "").trim().toLowerCase()
      const activeDealOnUnit = await getUnitActiveClosingDeal(
        supabase,
        String(propertyId)
      )
      if (
        Boolean(activeDealOnUnit) ||
        (unitSt !== "active" &&
          unitSt !== "approved" &&
          unitSt !== "published" &&
          unitSt !== "offer_received")
      ) {
        return {
          success: false,
          code: "UNIT_NOT_PUBLISHED",
          error: msg.boostUnitNotPublishedError,
        }
      }

      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()

      if (options?.boostRequestId && isValidUuid(options.boostRequestId)) {
        const { data: claimedRows, error: claimErr } = await supabase
          .from("boost_requests")
          .update({
            status: "approved",
            approved_at: nowIso,
          })
          .eq("id", options.boostRequestId)
          .in("status", ["pending_admin_approval", "paid_pending_approval"])
          .select("id")

        if (claimErr || !claimedRows || claimedRows.length === 0) {
          return { success: false, error: msg.unauthorizedAction }
        }
      }

      const addDays = Math.max(
        1,
        Math.min(365, Math.round(Number(days || prop.featured_days) || 7))
      )

      const existingUntilMs = prop.featured_until
        ? new Date(prop.featured_until).getTime()
        : 0
      const isExtendingActive =
        Boolean(prop.is_featured) && existingUntilMs > nowMs

      const baseMs = isExtendingActive ? existingUntilMs : nowMs
      const untilIso = new Date(
        baseMs + addDays * 24 * 60 * 60 * 1000
      ).toISOString()

      const requestedTier: "super_vip" | "vip_plus" =
        tier || (prop.boost_tier === "vip_plus" ? "vip_plus" : "super_vip")

      const resolvedTier: "super_vip" | "vip_plus" =
        isExtendingActive && prop.boost_tier === "super_vip"
          ? "super_vip"
          : requestedTier

      const totalDays = isExtendingActive
        ? (Number(prop.featured_days) || 0) + addDays
        : addDays

      const existingActiveMeta =
        currentMeta.boost_active && typeof currentMeta.boost_active === "object"
          ? currentMeta.boost_active
          : null

      const currentViews = Math.max(0, Number(prop.views_count) || 0)
      const unitCode = getUnifiedUnitCode(prop.id, prop.code)
      const isManualActivation = !options?.boostRequestId
      const resolvedPaymentMethod =
        options?.paymentMethod ||
        (isManualActivation ? "cash_manual" : "flitt")

      const generatedManualRef = `MN-${Date.now().toString(36).toUpperCase().slice(-5)}-${String(prop.id).slice(0, 4).toUpperCase()}`
      const resolvedOrderRef =
        options?.orderRef ||
        currentMeta.boost_pending?.order_ref ||
        (isManualActivation
          ? generatedManualRef
          : existingActiveMeta?.order_ref) ||
        generatedManualRef

      const resolvedAmountGel =
        options?.amountGel !== undefined && options?.amountGel !== null
          ? Math.max(0, Number(options.amountGel) || 0)
          : currentMeta.boost_pending?.amount_gel ?? prop.featured_price ?? 0

      currentDocs.__unit_meta = {
        ...currentMeta,
        boost_pending: null,
        boost_last_rejected: null,
        boost_active: {
          started_at:
            isExtendingActive && existingActiveMeta?.started_at
              ? existingActiveMeta.started_at
              : nowIso,
          last_extended_at: isExtendingActive ? nowIso : null,
          ends_at: untilIso,
          total_days: totalDays,
          last_added_days: addDays,
          tier: resolvedTier,
          views_baseline:
            isExtendingActive &&
            typeof existingActiveMeta?.views_baseline === "number"
              ? existingActiveMeta.views_baseline
              : currentViews,
          order_ref: resolvedOrderRef,
          amount_gel: resolvedAmountGel,
          payment_method: resolvedPaymentMethod,
        },
      }

      const { error } = await supabase
        .from("sell_requests")
        .update({
          is_featured: true,
          boost_tier: resolvedTier,
          featured_days: totalDays,
          featured_price: resolvedAmountGel,
          featured_fawry_code: resolvedOrderRef,
          featured_status: "active",
          featured_until: untilIso,
          documents: currentDocs,
        })
        .eq("id", propertyId)

      if (error) {
        return {
          success: false,
          error: msg.promoColumnsMissing,
        }
      }

      if (!options?.boostRequestId) {
        try {
          const { data: updatedPending } = await supabase
            .from("boost_requests")
            .update({
              status: "approved",
              approved_at: nowIso,
            })
            .eq("unit_id", propertyId)
            .in("status", ["pending_admin_approval", "paid_pending_approval"])
            .select("id")

          if (!updatedPending || updatedPending.length === 0) {
            await supabase.from("boost_requests").insert({
              unit_id: prop.id,
              unit_code: unitCode,
              user_id: prop.user_id || null,
              package_tier:
                resolvedTier === "vip_plus" ? "VIP+" : "SUPER VIP",
              duration_days: addDays,
              amount_gel: resolvedAmountGel,
              payment_method: resolvedPaymentMethod,
              status: "approved",
              order_ref: resolvedOrderRef,
              approved_at: nowIso,
            })
          }
        } catch {}
      }

      if (prop.user_id) {
        try {
          const sellerLocale = await resolveUserPreferredLocale(supabase, {
            userId: prop.user_id,
            email: prop.email || null,
            fallbackLocale: DEFAULT_FALLBACK_LOCALE,
          })
          const sMsg = getAdminI18nForLocale(sellerLocale).msg
          const notifTitle = isExtendingActive
            ? `⭐ ${sMsg.boostExtendedNotifTitle || sMsg.promoActivatedNotifTitle} (+${addDays}d)`
            : `⭐ ${sMsg.promoActivatedNotifTitle} (${resolvedTier === "vip_plus" ? "VIP+" : "SUPER VIP"} · ${addDays}d)`
          const notifBody = isExtendingActive
            ? `${sMsg.boostExtendedNotifMsg || sMsg.promoActivatedNotifMsg} (${prop.project_name || sMsg.defaultProjectWord})`
            : `${sMsg.promoActivatedNotifMsg} (${prop.project_name || sMsg.defaultProjectWord})`

          await supabase.from("notifications").insert({
            user_id: prop.user_id,
            role: "client",
            title: notifTitle,
            message: notifBody,
            type: "status_update",
            link: `/account?view=seller&unitId=${prop.id}`,
            is_read: false,
          })
        } catch {}
      }
    } else {
      currentDocs.__unit_meta = {
        ...currentMeta,
        boost_pending: null,
        boost_active: null,
      }

      const { error } = await supabase
        .from("sell_requests")
        .update({
          is_featured: false,
          boost_tier: null,
          featured_status: "none",
          featured_until: null,
          documents: currentDocs,
        })
        .eq("id", propertyId)

      if (error) {
        return { success: false, error: msg.cancelPromoFailed }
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

export async function approveBoostRequestByAdminService(
  boostRequestId: string
) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth(["admin", "moderator"])
    if (!isValidUuid(boostRequestId)) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    const { data: reqRow } = await supabase
      .from("boost_requests")
      .select("*")
      .eq("id", boostRequestId)
      .maybeSingle()

    if (!reqRow) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    const reqStatus = String(reqRow.status || "").trim().toLowerCase()
    if (
      reqStatus !== "pending_admin_approval" &&
      reqStatus !== "paid_pending_approval"
    ) {
      return { success: false, error: msg.unauthorizedAction }
    }

    if (!reqRow.unit_id) {
      return { success: false, error: msg.boostUnitNotPublishedError }
    }

    const tierCode: "super_vip" | "vip_plus" = String(
      reqRow.package_tier || ""
    )
      .toUpperCase()
      .includes("VIP+")
      ? "vip_plus"
      : "super_vip"

    return managePropertyPromotionService(
      String(reqRow.unit_id),
      "activate",
      Number(reqRow.duration_days) || 1,
      tierCode,
      {
        orderRef: reqRow.order_ref || null,
        amountGel: Number(reqRow.amount_gel) || null,
        boostRequestId: String(reqRow.id),
        paymentMethod: reqRow.payment_method || "flitt",
      }
    )
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : msg.unauthorizedAction,
    }
  }
}

export async function rejectBoostRequestByAdminService(
  boostRequestId: string,
  reason?: string
) {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth(["admin", "moderator"])
    if (!isValidUuid(boostRequestId)) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    const cleanReason = reason ? sanitizeText(reason, 600) : null

    const { data: reqRow } = await supabase
      .from("boost_requests")
      .select("*")
      .eq("id", boostRequestId)
      .maybeSingle()

    if (!reqRow) {
      return { success: false, error: msg.unauthorizedNotFound }
    }

    if (String(reqRow.status || "").trim().toLowerCase() === "approved") {
      return { success: false, error: msg.unauthorizedAction }
    }

    const rejectedAtIso = new Date().toISOString()

    await supabase
      .from("boost_requests")
      .update({
        status: "rejected",
        admin_note: cleanReason,
        rejected_at: rejectedAtIso,
      })
      .eq("id", boostRequestId)

    if (reqRow?.unit_id) {
      const { data: unitRow } = await supabase
        .from("sell_requests")
        .select("id, is_featured, featured_until, documents")
        .eq("id", reqRow.unit_id)
        .maybeSingle()

      const isCurrentlyActive =
        Boolean(unitRow?.is_featured) &&
        (!unitRow?.featured_until ||
          new Date(unitRow.featured_until) > new Date())

      const currentDocs =
        unitRow?.documents && typeof unitRow.documents === "object"
          ? { ...unitRow.documents }
          : {}
      const currentMeta = getUnitMetaObject(currentDocs)

      currentDocs.__unit_meta = {
        ...currentMeta,
        boost_pending: null,
        boost_last_rejected: {
          order_ref: reqRow.order_ref || null,
          rejected_at: rejectedAtIso,
          reason: cleanReason,
          paid_via: reqRow.payment_method || null,
        },
      }

      const unitUpdate: Record<string, any> = {
        documents: currentDocs,
      }

      if (!isCurrentlyActive) {
        unitUpdate.featured_status = "none"
        unitUpdate.boost_tier = null
      }

      await supabase
        .from("sell_requests")
        .update(unitUpdate)
        .eq("id", reqRow.unit_id)
    }

    if (reqRow?.user_id) {
      try {
        const sellerLocale = await resolveUserPreferredLocale(supabase, {
          userId: reqRow.user_id,
          email: reqRow.email || null,
          fallbackLocale: DEFAULT_FALLBACK_LOCALE,
        })
        const sMsg = getAdminI18nForLocale(sellerLocale).msg
        await supabase.from("notifications").insert({
          user_id: reqRow.user_id,
          role: "client",
          title: `${sMsg.boostRejectedNotifTitle || sMsg.notifRejectedTitle} (${reqRow.package_tier})`,
          message:
            cleanReason ||
            sMsg.boostRejectedDefaultReason ||
            sMsg.notifRejectedMsg,
          type: "status_update",
          link: reqRow.unit_id
            ? `/account?view=seller&unitId=${reqRow.unit_id}`
            : "/account?view=seller",
          is_read: false,
        })
      } catch {}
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

export async function purgeSellerDeletedPropertiesService() {
  const { t: msg } = await getAdminActionsDict()
  try {
    const { supabase } = await requireAdminAuth(["admin"])
    const { data: deletedRows } = await supabase
      .from("sell_requests")
      .select("id")
      .eq("status", "deleted_by_seller")

    const ids = (deletedRows || []).map((r: any) => String(r.id))
    if (ids.length > 0) {
      try {
        const { data: linkedOffers } = await supabase
          .from("property_offers")
          .select("id")
          .in("property_id", ids)

        const offerIds = (linkedOffers || []).map((o: any) => String(o.id))
        if (offerIds.length > 0) {
          await supabase.from("property_offers").delete().in("id", offerIds)
          for (const oId of offerIds) {
            try {
              await supabase
                .from("notifications")
                .delete()
                .ilike("link", `%offerId=${oId}%`)
            } catch {}
          }
        }
      } catch {}
    }

    const { error } = await supabase
      .from("sell_requests")
      .delete()
      .eq("status", "deleted_by_seller")

    if (error) {
      return { success: false, error: msg.purgeDeletedFailed }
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