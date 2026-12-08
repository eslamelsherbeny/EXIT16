import { createHash, timingSafeEqual } from "node:crypto"
import { revalidatePath } from "next/cache"
import { NextResponse } from "next/server"
import { createServerClient } from "@supabase/ssr"
import { getI18nForLocale } from "@/lib/i18n/server-dictionary"
import { getUnitActiveClosingDeal } from "@/lib/offers/lifecycle"
import { getUnitMetaObject } from "@/lib/properties/unit-display-helpers"
import {
  DEFAULT_FALLBACK_LOCALE,
  resolveUserPreferredLocale,
} from "@/lib/i18n/user-locale"

function verifyFlittWebhookSignature(
  payload: Record<string, any>,
  secretKey: string
): boolean {
  const receivedSig =
    typeof payload.signature === "string"
      ? payload.signature.trim().toLowerCase()
      : ""
  if (!receivedSig || !secretKey) return false

  const ignoredKeys = new Set(["signature", "response_signature_string"])
  const orderedValues = Object.keys(payload)
    .filter((k) => !ignoredKeys.has(k))
    .sort()
    .map((k) => {
      const v = payload[k]
      if (v === null || v === undefined) return ""
      return typeof v === "object" ? JSON.stringify(v) : String(v)
    })
    .filter((v) => v.length > 0)

  const expectedSig = createHash("sha1")
    .update([secretKey, ...orderedValues].join("|"), "utf8")
    .digest("hex")
    .toLowerCase()

  if (receivedSig.length !== expectedSig.length) return false
  return timingSafeEqual(
    Buffer.from(receivedSig, "utf8"),
    Buffer.from(expectedSig, "utf8")
  )
}

async function parseFlittBody(req: Request): Promise<Record<string, any>> {
  const contentType = String(req.headers.get("content-type") || "").toLowerCase()
  try {
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const text = await req.text()
      const params = new URLSearchParams(text)
      const obj: Record<string, any> = {}
      params.forEach((value, key) => {
        obj[key] = value
      })
      return obj
    }
    return (await req.json()) as Record<string, any>
  } catch {
    return {}
  }
}

function revalidateAfterBoost(unitId?: string | null) {
  try {
    revalidatePath("/")
    revalidatePath("/opportunities")
    revalidatePath("/account")
    revalidatePath("/admin")
    revalidatePath("/admin/promotions")
    revalidatePath("/admin/properties")
    if (unitId) {
      revalidatePath(`/opportunities/${unitId}`)
    }
  } catch {}
}

export async function POST(req: Request) {
  try {
    const secretKey = process.env.FLITT_SECRET_KEY?.trim()
    const configuredMerchantId = process.env.FLITT_MERCHANT_ID?.trim()
    if (!secretKey) {
      return NextResponse.json(
        { error: "FLITT_SECRET_NOT_CONFIGURED" },
        { status: 503 }
      )
    }

    const rawBody = await parseFlittBody(req)
    const payload =
      rawBody?.response && typeof rawBody.response === "object"
        ? rawBody.response
        : rawBody

    if (!verifyFlittWebhookSignature(payload, secretKey)) {
      return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 403 })
    }

    if (
      configuredMerchantId &&
      String(payload.merchant_id ?? "").trim() !== configuredMerchantId
    ) {
      return NextResponse.json({ error: "MERCHANT_MISMATCH" }, { status: 403 })
    }

    const orderRef = String(payload.order_id || "").trim()
    const orderStatus = String(payload.order_status || "").toLowerCase()
    const reversalAmount = Number(payload.reversal_amount || 0)
    if (!orderRef) {
      return NextResponse.json({ error: "MISSING_ORDER_ID" }, { status: 400 })
    }

    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { cookies: { getAll: () => [], setAll: () => {} } }
    )

    const { data: reqRow } = await supabase
      .from("boost_requests")
      .select("*")
      .eq("order_ref", orderRef)
      .maybeSingle()

    if (!reqRow) {
      return NextResponse.json({ ok: true })
    }

    if (orderStatus === "approved" && reversalAmount <= 0) {
      if (
        reqRow.status === "approved" ||
        reqRow.status === "paid_pending_approval"
      ) {
        return NextResponse.json({ ok: true })
      }

      // التحقق الصارم من مطابقة المبلغ والعملة (بدون أي قيمة افتراضية للعملة)
      const paidAmountCents = Number(
        payload.actual_amount ?? payload.amount ?? 0
      )
      const expectedAmountCents = Math.round(
        Number(reqRow.amount_gel || 0) * 100
      )
      const paidCurrency = String(
        payload.actual_currency || payload.currency || ""
      )
        .trim()
        .toUpperCase()

      if (
        paidCurrency !== "GEL" ||
        !Number.isFinite(paidAmountCents) ||
        expectedAmountCents <= 0 ||
        paidAmountCents < expectedAmountCents
      ) {
        return NextResponse.json(
          { error: "AMOUNT_OR_CURRENCY_MISMATCH" },
          { status: 400 }
        )
      }

      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()

      // حجز الطلب ذرياً (Atomic Claim) لمنع تكرار التفعيل أو مضاعفة الأيام عند وصول Webhook مزدوج
      const { data: claimedRows, error: claimErr } = await supabase
        .from("boost_requests")
        .update({
          status: "paid_pending_approval",
          payment_method: "flitt",
        })
        .eq("id", reqRow.id)
        .in("status", ["awaiting_payment", "expired", "failed"])
        .select("id")

      if (claimErr || !claimedRows || claimedRows.length === 0) {
        return NextResponse.json({ ok: true })
      }

      const requestedTier: "super_vip" | "vip_plus" = String(
        reqRow.package_tier || ""
      )
        .toUpperCase()
        .includes("VIP+")
        ? "vip_plus"
        : "super_vip"

      const addDays = Math.max(
        1,
        Math.min(365, Math.round(Number(reqRow.duration_days) || 1))
      )
      const resolvedAmountGel = Math.max(0, Number(reqRow.amount_gel) || 0)

      let autoActivated = false

      if (reqRow.unit_id) {
        const [{ data: unitRow }, activeDealOnUnit] = await Promise.all([
          supabase
            .from("sell_requests")
            .select(
              "id, code, user_id, email, status, project_name, name, is_featured, featured_days, featured_price, featured_until, boost_tier, views_count, documents"
            )
            .eq("id", reqRow.unit_id)
            .maybeSingle(),
          getUnitActiveClosingDeal(supabase, String(reqRow.unit_id)),
        ])

        if (unitRow) {
          const unitSt = String(unitRow.status || "").trim().toLowerCase()
          const isUnitLive =
            ["active", "approved", "published", "offer_received"].includes(
              unitSt
            ) && !Boolean(activeDealOnUnit)

          const currentDocs =
            unitRow.documents && typeof unitRow.documents === "object"
              ? { ...unitRow.documents }
              : {}
          const currentMeta = getUnitMetaObject(currentDocs)

          const existingUntilMs = unitRow.featured_until
            ? new Date(unitRow.featured_until).getTime()
            : 0
          const isExtendingActive =
            Boolean(unitRow.is_featured) && existingUntilMs > nowMs

          if (isUnitLive) {
            // التفعيل الفوري والتلقائي طالما الوحدة معتمدة ومنشورة وليست في صفقة قائمة
            const baseMs = isExtendingActive ? existingUntilMs : nowMs
            const untilIso = new Date(
              baseMs + addDays * 24 * 60 * 60 * 1000
            ).toISOString()

            const resolvedTier: "super_vip" | "vip_plus" =
              isExtendingActive && unitRow.boost_tier === "super_vip"
                ? "super_vip"
                : requestedTier

            const totalDays = isExtendingActive
              ? (Number(unitRow.featured_days) || 0) + addDays
              : addDays

            const existingActiveMeta =
              currentMeta.boost_active &&
              typeof currentMeta.boost_active === "object"
                ? currentMeta.boost_active
                : null

            const currentViews = Math.max(0, Number(unitRow.views_count) || 0)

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
                order_ref: orderRef,
                amount_gel: resolvedAmountGel,
                payment_method: "flitt",
                auto_activated: true,
              },
            }

            const { error: activateErr } = await supabase
              .from("sell_requests")
              .update({
                is_featured: true,
                boost_tier: resolvedTier,
                featured_days: totalDays,
                featured_price: resolvedAmountGel,
                featured_fawry_code: orderRef,
                featured_status: "active",
                featured_until: untilIso,
                documents: currentDocs,
              })
              .eq("id", unitRow.id)

            if (!activateErr) {
              autoActivated = true

              await supabase
                .from("boost_requests")
                .update({
                  status: "approved",
                  approved_at: nowIso,
                  payment_method: "flitt",
                })
                .eq("id", reqRow.id)

              if (unitRow.user_id) {
                try {
                  const sellerLocale = await resolveUserPreferredLocale(
                    supabase,
                    {
                      userId: unitRow.user_id,
                      email: unitRow.email || null,
                      fallbackLocale: DEFAULT_FALLBACK_LOCALE,
                    }
                  )
                  const { dict } = getI18nForLocale(sellerLocale)
                  const sMsg = ((dict as Record<string, any>)?.serverActions
                    ?.admin || {}) as Record<string, string>
                  const tierDisplay =
                    resolvedTier === "vip_plus" ? "VIP+" : "SUPER VIP"
                  const projectWord =
                    unitRow.project_name || sMsg.defaultProjectWord || ""

                  const notifTitle = isExtendingActive
                    ? `⭐ ${sMsg.boostExtendedNotifTitle || sMsg.promoActivatedNotifTitle} (+${addDays}d)`
                    : `⭐ ${sMsg.promoActivatedNotifTitle} (${tierDisplay} · ${addDays}d)`
                  const notifBody = isExtendingActive
                    ? `${sMsg.boostExtendedNotifMsg || sMsg.promoActivatedNotifMsg} (${projectWord})`
                    : `${sMsg.promoActivatedNotifMsg} (${projectWord})`

                  await supabase.from("notifications").insert({
                    user_id: unitRow.user_id,
                    role: "client",
                    title: notifTitle,
                    message: notifBody,
                    type: "status_update",
                    link: `/account?view=seller&unitId=${unitRow.id}`,
                    is_read: false,
                  })
                } catch {}
              }
            }
          }

          // صمام أمان: إذا لم تعد الوحدة منشورة أو دخلت صفقة وقت الدفع، يظل الطلب معلقاً لمراجعة الأدمن (أو الاسترجاع)
          if (!autoActivated) {
            currentDocs.__unit_meta = {
              ...currentMeta,
              boost_pending: {
                order_ref: orderRef,
                paid_via: "flitt",
                paid_at: nowIso,
                tier: requestedTier,
                days: addDays,
                amount_gel: resolvedAmountGel,
                is_renewal: isExtendingActive,
              },
              boost_last_rejected: null,
            }

            const unitUpdate: Record<string, any> = {
              documents: currentDocs,
            }

            if (!isExtendingActive) {
              unitUpdate.featured_status = "pending_payment"
              unitUpdate.boost_tier = requestedTier
              unitUpdate.featured_days = addDays
              unitUpdate.featured_price = resolvedAmountGel
              unitUpdate.featured_fawry_code = orderRef
            }

            await supabase
              .from("sell_requests")
              .update(unitUpdate)
              .eq("id", unitRow.id)
          }
        }
      }

      try {
        await supabase.from("notifications").insert({
          user_id: null,
          role: "admin",
          title: autoActivated
            ? `⚡ Flitt Auto-Activated (${resolvedAmountGel} ₾ · ${addDays}d) — ${reqRow.package_tier}`
            : `💳 Flitt Paid — Needs Review (${resolvedAmountGel} ₾ · ${addDays}d) — ${reqRow.package_tier}`,
          message: `${reqRow.unit_code || reqRow.unit_id || ""} · Ref: ${orderRef}`,
          type: "property",
          link: "/admin/promotions",
          is_read: false,
        })
      } catch {}

      revalidateAfterBoost(reqRow.unit_id)
    } else if (
      (orderStatus === "declined" ||
        orderStatus === "expired" ||
        orderStatus === "reversed") &&
      reqRow.status !== "approved" &&
      reqRow.status !== "paid_pending_approval"
    ) {
      await supabase
        .from("boost_requests")
        .update({ status: "rejected" })
        .eq("id", reqRow.id)
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error("Flitt webhook error:", err)
    return NextResponse.json({ error: "WEBHOOK_ERROR" }, { status: 500 })
  }
}