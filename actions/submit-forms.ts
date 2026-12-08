'use server'

import { cookies } from 'next/headers'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import {
  ACTIVE_COUNTRY_CODE,
  formatPrimaryPhone,
  generateOrderRef,
  getFormsDict,
  getSecret,
  getSupabase,
  getVerifiedSellerSession,
  normalizeEmail,
  stripExtendedSellColumns,
  stripToCoreSellColumns,
  text,
} from '@/lib/utils/form-helpers'
import { getCoordinatesForArea } from '@/lib/geo/data/coordinates'
import {
  buildUnitPayloadWithMetaBackup,
  checkUnitHasCompleteMediaAndDetails,
  type DocOwnershipContext,
} from '@/lib/properties/sell-payload'
import { getUnitActiveClosingDeal } from '@/lib/offers/lifecycle'
import { geocodeGeorgiaBuildingAction } from './georgia-geocode-action'
import { googleFetchNearbyPlacesAction } from './google-places-actions'
import {
  getCurrentSellerProfileAction as _getCurrentSellerProfileAction,
  getUsersVerificationMapAction as _getUsersVerificationMapAction,
  markUserPhoneVerifiedAction as _markUserPhoneVerifiedAction,
  processSellerStep2Action as _processSellerStep2Action,
  sendSellerRecoveryLinkAction as _sendSellerRecoveryLinkAction,
  sendSellerReviewOtpAction as _sendSellerReviewOtpAction,
  setNewPasswordFromTokenAction as _setNewPasswordFromTokenAction,
  verifyExistingEmailPasswordAction as _verifyExistingEmailPasswordAction,
  verifyMagicTokenAction as _verifyMagicTokenAction,
  verifySellerReviewOtpAction as _verifySellerReviewOtpAction,
  type Step2AuthResponse,
} from './seller-auth-actions'
import {
  processBuyerStep3Action as _processBuyerStep3Action,
  submitBuyRequest as _submitBuyRequest,
  submitInvestorLead as _submitInvestorLead,
  type BuyRequestPayload,
} from './buyer-actions'

export type { BuyRequestPayload, Step2AuthResponse }

export type SubmitResult = {
  success: boolean
  error?: string
  unitId?: string
  orderRef?: string
}

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const DRAFT_COOKIE_NAME = 'sell_draft_upload_id'

function isStaffRole(role?: string | null): boolean {
  const clean = String(role || 'user').trim().toLowerCase()
  return (
    clean === 'owner' ||
    clean === 'admin' ||
    clean === 'moderator' ||
    clean === 'sales'
  )
}

function isUserPhoneVerified(user: any): boolean {
  return (
    Boolean(user?.phone_verified) ||
    String(user?.otp_code || '').includes('PHONE_OK')
  )
}

function parseSignedDraftFolderCookie(raw?: string): string | null {
  if (!raw || !raw.includes('.')) return null
  const [folderId, sig] = raw.split('.')
  if (!folderId || !folderId.startsWith('draft_') || !sig) return null
  const expected = createHmac('sha256', getSecret())
    .update(`draft_folder:${folderId}`)
    .digest('hex')
    .slice(0, 24)
  if (
    sig.length !== expected.length ||
    !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null
  }
  return folderId
}

async function buildDocOwnershipContext(
  sessionUser: any,
  unitId?: string | null
): Promise<DocOwnershipContext> {
  const isStaff = isStaffRole(sessionUser?.role)
  const allowedDocFolders = new Set<string>()

  if (sessionUser?.id) {
    allowedDocFolders.add(
      `user_${String(sessionUser.id).replace(/-/g, '').slice(0, 16)}`
    )
  }
  if (unitId && UUID_REGEX.test(String(unitId).trim())) {
    allowedDocFolders.add(String(unitId).trim())
  }

  try {
    const cookieStore = await cookies()
    const draftFolder = parseSignedDraftFolderCookie(
      cookieStore.get(DRAFT_COOKIE_NAME)?.value
    )
    if (draftFolder) allowedDocFolders.add(draftFolder)
  } catch {}

  return { isStaff, allowedDocFolders }
}

function isValidGeorgiaCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 40.9 &&
    lat <= 43.7 &&
    lng >= 39.8 &&
    lng <= 46.9
  )
}

function parseNearbyPlacesFromForm(formData: FormData): any[] | null {
  const raw = text(formData, 'nearby_places_json')
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.slice(0, 150)
    }
  } catch {}
  return null
}

async function enrichUnitPayloadWithLocationAndNearbyCache(
  formData: FormData,
  payload: Record<string, any>,
  existingDocs?: any
) {
  try {
    const existingMeta =
      existingDocs && typeof existingDocs === 'object'
        ? existingDocs.__unit_meta || {}
        : {}
    const currentMeta = payload.documents?.__unit_meta || {}

    const rawLat = Number(
      text(formData, 'lat') || currentMeta.lat || existingMeta.lat
    )
    const rawLng = Number(
      text(formData, 'lng') || currentMeta.lng || existingMeta.lng
    )

    let finalLat = isValidGeorgiaCoord(rawLat, rawLng) ? rawLat : NaN
    let finalLng = isValidGeorgiaCoord(rawLat, rawLng) ? rawLng : NaN

    const street = String(
      payload.exact_street || currentMeta.exact_street || ''
    ).trim()
    const house = String(
      payload.house_number || currentMeta.house_number || ''
    ).trim()
    const areaId = String(payload.area || currentMeta.area || '').trim()
    const locDisplay = String(
      text(formData, 'location_display') ||
        currentMeta.location_display ||
        existingMeta.location_display ||
        areaId
    ).trim()

    if (!isValidGeorgiaCoord(finalLat, finalLng) && street.length >= 2) {
      const cityPart = locDisplay.includes(',')
        ? locDisplay.split(',').pop()!.trim()
        : locDisplay.split(/[-—]/)[0].trim() || 'Tbilisi'

      const geocoded = await Promise.race([
        geocodeGeorgiaBuildingAction({
          streetEn: street,
          houseNumber: house,
          city: cityPart,
        }),
        new Promise<null>((r) => setTimeout(() => r(null), 2000)),
      ])

      if (geocoded && isValidGeorgiaCoord(geocoded.lat, geocoded.lng)) {
        finalLat = geocoded.lat
        finalLng = geocoded.lng
      }
    }

    if (!isValidGeorgiaCoord(finalLat, finalLng)) {
      const fallback = getCoordinatesForArea(areaId || 'Tbilisi - Saburtalo')
      finalLat = fallback.lat
      finalLng = fallback.lng
    }

    const hideCadastralRaw = text(formData, 'hide_cadastral')
    const hideCadastral =
      hideCadastralRaw === 'true'
        ? true
        : hideCadastralRaw === 'false'
          ? false
          : Boolean(currentMeta.hide_cadastral ?? existingMeta.hide_cadastral)

    const prevLat = Number(existingMeta.lat)
    const prevLng = Number(existingMeta.lng)
    const coordsChangedSignificantly =
      Number.isFinite(prevLat) &&
      Number.isFinite(prevLng) &&
      (Math.abs(prevLat - finalLat) > 0.0005 ||
        Math.abs(prevLng - finalLng) > 0.0005)

    const parsedNearby = parseNearbyPlacesFromForm(formData)
    let resolvedNearby: any[] | null =
      parsedNearby ||
      (!coordsChangedSignificantly &&
      Array.isArray(currentMeta.nearby_places) &&
      currentMeta.nearby_places.length > 0
        ? currentMeta.nearby_places
        : !coordsChangedSignificantly &&
            Array.isArray(existingMeta.nearby_places) &&
            existingMeta.nearby_places.length > 0
          ? existingMeta.nearby_places
          : null)

    if (
      (!resolvedNearby || resolvedNearby.length < 5) &&
      isValidGeorgiaCoord(finalLat, finalLng)
    ) {
      const fetched = await Promise.race([
        googleFetchNearbyPlacesAction({
          lat: finalLat,
          lng: finalLng,
          radiusMeters: 3000,
        }),
        new Promise<{ places: any[] }>((r) =>
          setTimeout(() => r({ places: [] }), 4500)
        ),
      ])
      if (Array.isArray(fetched?.places) && fetched.places.length > 0) {
        resolvedNearby = fetched.places.slice(0, 150)
      }
    }

    payload.documents = {
      ...(payload.documents || {}),
      __unit_meta: {
        ...existingMeta,
        ...currentMeta,
        lat: Number(finalLat.toFixed(6)),
        lng: Number(finalLng.toFixed(6)),
        ...(locDisplay ? { location_display: locDisplay } : {}),
        hide_cadastral: hideCadastral,
        ...(resolvedNearby ? { nearby_places: resolvedNearby } : {}),
      },
    }
  } catch {}
}

async function canModifySellUnit(
  supabase: any,
  unitId: string,
  sessionUser: any
): Promise<{ allowed: boolean; unit: any }> {
  if (
    !unitId ||
    !UUID_REGEX.test(String(unitId).trim()) ||
    !sessionUser?.id
  ) {
    return { allowed: false, unit: null }
  }

  const { data: unit } = await supabase
    .from('sell_requests')
    .select('*')
    .eq('id', unitId)
    .maybeSingle()

  if (!unit) return { allowed: false, unit: null }

  const isStaff = isStaffRole(sessionUser.role)

  if (
    !isStaff &&
    (unit.status === 'deleted_by_seller' ||
      unit.submission_type === 'deleted_by_account_closure')
  ) {
    return { allowed: false, unit: null }
  }

  if (unit.user_id) {
    return {
      allowed: Boolean(isStaff || unit.user_id === sessionUser.id),
      unit,
    }
  }

  const emailMatch =
    Boolean(sessionUser.is_verified) &&
    sessionUser.email &&
    unit.email &&
    String(sessionUser.email).trim().toLowerCase() ===
      String(unit.email).trim().toLowerCase()

  const phoneMatch =
    isUserPhoneVerified(sessionUser) &&
    sessionUser.phone &&
    unit.phone &&
    String(sessionUser.phone).trim() === String(unit.phone).trim()

  if (isStaff || emailMatch || phoneMatch) {
    if (!unit.user_id && (emailMatch || phoneMatch)) {
      await supabase
        .from('sell_requests')
        .update({ user_id: sessionUser.id })
        .eq('id', unit.id)
      unit.user_id = sessionUser.id
    }
    return { allowed: true, unit }
  }

  return { allowed: false, unit: null }
}

async function syncPendingOffersRequiredCash(
  supabase: any,
  unitId: string,
  newPaidAmount: number
) {
  if (!unitId || !Number.isFinite(newPaidAmount) || newPaidAmount <= 0) return
  try {
    await supabase
      .from('property_offers')
      .update({
        required_cash: Math.round(newPaidAmount),
        updated_at: new Date().toISOString(),
      })
      .eq('property_id', unitId)
      .in('status', ['pending_admin', 'unit_locked', 'recommended'])
  } catch {}
}

export async function getAuthorizedUnitForEditAction(unitId: string) {
  try {
    if (!unitId || !UUID_REGEX.test(String(unitId).trim())) {
      return { allowed: false, unit: null }
    }
    const supabase = await getSupabase()
    const sessionUser = await getVerifiedSellerSession(supabase)
    if (!sessionUser) return { allowed: false, unit: null }

    const { allowed, unit } = await canModifySellUnit(
      supabase,
      unitId,
      sessionUser
    )
    if (!allowed || !unit) return { allowed: false, unit: null }

    const isStaff = isStaffRole(sessionUser.role)
    const cleanSt = String(unit.status || '').trim().toLowerCase()
    const activeDeal = await getUnitActiveClosingDeal(supabase, String(unit.id))

    if (
      !isStaff &&
      (cleanSt === 'transferring' || cleanSt === 'sold' || Boolean(activeDeal))
    ) {
      return { allowed: false, unit: null }
    }

    return { allowed: true, unit }
  } catch {
    return { allowed: false, unit: null }
  }
}

async function resilientUpdateUnit(
  supabase: any,
  unitId: string,
  payload: Record<string, any>
) {
  let { error } = await supabase
    .from('sell_requests')
    .update(payload)
    .eq('id', unitId)

  if (error) {
    const res2 = await supabase
      .from('sell_requests')
      .update(stripExtendedSellColumns(payload))
      .eq('id', unitId)
    error = res2.error
  }

  if (error) {
    const res3 = await supabase
      .from('sell_requests')
      .update(stripToCoreSellColumns(payload))
      .eq('id', unitId)
    error = res3.error
  }

  return { error }
}

export async function saveSellProgress(
  formData: FormData
): Promise<SubmitResult> {
  const { t: msg } = await getFormsDict()
  try {
    const supabase = await getSupabase()
    const sessionUser = await getVerifiedSellerSession(supabase)
    const unitId = text(formData, 'unit_id')

    if (!sessionUser) {
      return { success: false, error: msg.sessionExpired }
    }

    let targetUnitId = unitId

    if (!targetUnitId) {
      const { data: recentEmptyDraft } = await supabase
        .from('sell_requests')
        .select('id, size, area, status, submission_type')
        .eq('user_id', sessionUser.id)
        .neq('status', 'deleted_by_seller')
        .in('submission_type', ['draft'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (
        recentEmptyDraft &&
        !recentEmptyDraft.size &&
        !recentEmptyDraft.area
      ) {
        targetUnitId = String(recentEmptyDraft.id)
      }
    }

    const rawLat = Number(text(formData, 'lat'))
    const rawLng = Number(text(formData, 'lng'))
    const locDisplay = text(formData, 'location_display')
    const hideCad = text(formData, 'hide_cadastral')
    const parsedNearby = parseNearbyPlacesFromForm(formData)

    if (!targetUnitId) {
      const docOwnership = await buildDocOwnershipContext(sessionUser, null)
      const newDraftPayload = buildUnitPayloadWithMetaBackup(
        formData,
        null,
        null,
        docOwnership
      )
      newDraftPayload.user_id = sessionUser.id
      newDraftPayload.name = text(formData, 'name') || sessionUser.name || ''
      newDraftPayload.phone =
        formatPrimaryPhone(text(formData, 'phone')) || sessionUser.phone || ''
      newDraftPayload.email =
        sessionUser.email || normalizeEmail(text(formData, 'email')) || null
      newDraftPayload.is_original_owner = true
      newDraftPayload.status = sessionUser.is_verified
        ? 'pending'
        : 'draft_unverified'
      newDraftPayload.submission_type = 'draft'
      newDraftPayload.documents.__unit_meta = {
        ...(newDraftPayload.documents.__unit_meta || {}),
        ready_for_admin_review: false,
        ...(isValidGeorgiaCoord(rawLat, rawLng)
          ? { lat: rawLat, lng: rawLng }
          : {}),
        ...(locDisplay ? { location_display: locDisplay } : {}),
        ...(hideCad ? { hide_cadastral: hideCad === 'true' } : {}),
        ...(parsedNearby ? { nearby_places: parsedNearby } : {}),
      }

      let { data: inserted, error: insErr } = await supabase
        .from('sell_requests')
        .insert(newDraftPayload)
        .select('id')
        .single()

      if (insErr || !inserted) {
        const fbIns = await supabase
          .from('sell_requests')
          .insert(stripToCoreSellColumns(newDraftPayload))
          .select('id')
          .single()
        inserted = fbIns.data
      }

      if (!inserted?.id) {
        return { success: false, error: msg.saveProgressFailed }
      }

      revalidatePath('/account', 'page')
      return { success: true, unitId: String(inserted.id) }
    }

    const { allowed, unit: existingUnit } = await canModifySellUnit(
      supabase,
      targetUnitId,
      sessionUser
    )
    if (!allowed || !existingUnit) {
      return { success: false, error: msg.sessionExpired }
    }

    const isStaff = isStaffRole(sessionUser.role)
    const prevCleanStatus = String(existingUnit?.status || '')
      .trim()
      .toLowerCase()

    const acceptedDealOnUnit = await getUnitActiveClosingDeal(
      supabase,
      targetUnitId
    )

    const isLockedByDeal =
      prevCleanStatus === 'transferring' ||
      prevCleanStatus === 'sold' ||
      Boolean(acceptedDealOnUnit)

    if (isLockedByDeal && !isStaff) {
      return {
        success: false,
        error: msg.unitLockedByDeal || msg.saveProgressFailed,
      }
    }

    const { data: activeOffersOnUnit } = await supabase
      .from('property_offers')
      .select('id')
      .eq('property_id', targetUnitId)
      .in('status', ['pending_seller', 'counter_offered'])
      .limit(1)

    const hasLiveOffersWithSeller = Boolean(
      activeOffersOnUnit && activeOffersOnUnit.length > 0
    )

    const docOwnership = await buildDocOwnershipContext(
      sessionUser,
      targetUnitId
    )
    const payload = buildUnitPayloadWithMetaBackup(
      formData,
      existingUnit?.documents,
      existingUnit?.code,
      docOwnership
    )
    payload.user_id = existingUnit?.user_id || sessionUser.id

    // حماية الشروط المالية للعروض الجارية عند البائع من التغيير أثناء الحفظ المؤقت
    if (hasLiveOffersWithSeller && !isStaff) {
      payload.paid_amount = existingUnit.paid_amount
      payload.contract_price = existingUnit.contract_price
      payload.willing_to_discount = existingUnit.willing_to_discount
      payload.discount_amount = existingUnit.discount_amount
    }

    const isAlreadyLiveOrReviewed = [
      'active',
      'approved',
      'published',
      'offer_received',
      'transferring',
      'sold',
    ].includes(prevCleanStatus)

    const completeness = checkUnitHasCompleteMediaAndDetails(payload)

    if (!sessionUser.is_verified && !isAlreadyLiveOrReviewed) {
      payload.status = 'draft_unverified'
    } else if (
      !isStaff &&
      ['active', 'approved', 'published'].includes(prevCleanStatus)
    ) {
      payload.status = 'pending'
      payload.submission_type = 'edited_by_seller'
      payload.last_seller_edit_at = new Date().toISOString()
    }

    payload.documents.__unit_meta = {
      ...(payload.documents.__unit_meta || {}),
      ready_for_admin_review:
        isAlreadyLiveOrReviewed || completeness.isFullyCompleteForAdmin,
      ...(isValidGeorgiaCoord(rawLat, rawLng)
        ? { lat: rawLat, lng: rawLng }
        : {}),
      ...(locDisplay ? { location_display: locDisplay } : {}),
      ...(hideCad ? { hide_cadastral: hideCad === 'true' } : {}),
      ...(parsedNearby ? { nearby_places: parsedNearby } : {}),
    }

    const { error } = await resilientUpdateUnit(
      supabase,
      targetUnitId,
      payload
    )

    if (
      !error &&
      !hasLiveOffersWithSeller &&
      Number(payload.paid_amount || 0) > 0 &&
      Number(payload.paid_amount || 0) !== Number(existingUnit.paid_amount || 0)
    ) {
      await syncPendingOffersRequiredCash(
        supabase,
        targetUnitId,
        Number(payload.paid_amount)
      )
    }

    try {
      await supabase
        .from('users')
        .update({ contact_messengers: payload.contact_messengers })
        .eq('id', sessionUser.id)
    } catch {}

    revalidatePath('/account', 'page')
    revalidatePath('/opportunities', 'page')
    revalidatePath(`/opportunities/${targetUnitId}`, 'page')
    return error
      ? { success: false, error: msg.saveProgressFailed }
      : { success: true, unitId: targetUnitId }
  } catch {
    return { success: false, error: msg.saveProgressFailed }
  }
}

export async function submitSellRequest(
  formData: FormData
): Promise<SubmitResult> {
  const { t: msg } = await getFormsDict()
  try {
    const supabase = await getSupabase()
    const sessionUser = await getVerifiedSellerSession(supabase)
    let existingUnitId = text(formData, 'unit_id')
    const projectName = text(formData, 'project_name')
    const unitCountry = ACTIVE_COUNTRY_CODE

    if (!sessionUser) {
      return { success: false, error: msg.sessionExpired }
    }

    const verMap = await _getUsersVerificationMapAction([sessionUser.id])
    const isSellerEmailVerified = Boolean(
      sessionUser.is_verified || verMap[sessionUser.id]?.emailVerified
    )

    if (!existingUnitId) {
      const { data: recentDraft } = await supabase
        .from('sell_requests')
        .select('id, size, area, project_name, status, submission_type')
        .eq('user_id', sessionUser.id)
        .neq('status', 'deleted_by_seller')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (
        recentDraft &&
        (recentDraft.status === 'draft_unverified' ||
          recentDraft.submission_type === 'draft') &&
        !recentDraft.size &&
        !recentDraft.area &&
        (!projectName || recentDraft.project_name === projectName)
      ) {
        existingUnitId = String(recentDraft.id)
      }
    }

    if (existingUnitId) {
      const { allowed, unit: prevUnit } = await canModifySellUnit(
        supabase,
        existingUnitId,
        sessionUser
      )

      if (!allowed || !prevUnit) {
        return { success: false, error: msg.sessionExpired }
      }

      const prevCleanStatus = String(prevUnit?.status || '')
        .trim()
        .toLowerCase()
      const isStaff = isStaffRole(sessionUser.role)

      const acceptedDealOnUnit = await getUnitActiveClosingDeal(
        supabase,
        existingUnitId
      )

      const isLockedByDeal =
        prevCleanStatus === 'transferring' ||
        prevCleanStatus === 'sold' ||
        Boolean(acceptedDealOnUnit)

      if (isLockedByDeal && !isStaff) {
        return {
          success: false,
          error: msg.unitLockedByDeal || msg.submitUnitFailed,
        }
      }

      const { data: activeOffersOnUnit } = await supabase
        .from('property_offers')
        .select('id, offered_cash, counter_cash, status')
        .eq('property_id', existingUnitId)
        .in('status', ['pending_seller', 'counter_offered'])

      const hasLiveOffersWithSeller = Boolean(
        activeOffersOnUnit && activeOffersOnUnit.length > 0
      )

      const docOwnership = await buildDocOwnershipContext(
        sessionUser,
        existingUnitId
      )
      const payload = buildUnitPayloadWithMetaBackup(
        formData,
        prevUnit?.documents,
        prevUnit?.code,
        docOwnership
      )

      // منع تغيير السعر الأساسي أو إلغاء التفاوض أثناء وجود عروض/تفاوض نشط أمام البائع
      if (hasLiveOffersWithSeller && !isStaff) {
        const prevPaid = Math.round(Number(prevUnit.paid_amount || 0))
        const nextPaid = Math.round(Number(payload.paid_amount || 0))
        const prevContract = Math.round(Number(prevUnit.contract_price || 0))
        const nextContract = Math.round(Number(payload.contract_price || 0))
        const prevNegotiable = Boolean(prevUnit.willing_to_discount)
        const nextNegotiable = Boolean(payload.willing_to_discount)

        if (
          nextPaid !== prevPaid ||
          nextContract !== prevContract ||
          (prevNegotiable && !nextNegotiable)
        ) {
          return {
            success: false,
            error: msg.unitLockedByDeal || msg.submitUnitFailed,
          }
        }
      }

      const completeness = checkUnitHasCompleteMediaAndDetails(payload)

      const effectiveEmailVerified = Boolean(
        isSellerEmailVerified ||
          isStaff ||
          prevUnit?.documents?.__unit_meta?.email_verified
      )

      payload.user_id = prevUnit.user_id || sessionUser.id
      payload.name =
        text(formData, 'name') || prevUnit.name || sessionUser.name
      payload.phone =
        formatPrimaryPhone(text(formData, 'phone')) ||
        prevUnit.phone ||
        sessionUser.phone
      payload.email =
        prevUnit.email ||
        sessionUser.email ||
        normalizeEmail(text(formData, 'email')) ||
        null
      payload.is_original_owner = true
      payload.status = isLockedByDeal
        ? prevUnit.status
        : !effectiveEmailVerified
          ? 'draft_unverified'
          : hasLiveOffersWithSeller
            ? 'offer_received'
            : 'pending'
      payload.docs_verified = Boolean(prevUnit.docs_verified)
      payload.documents.__unit_meta = {
        ...(payload.documents.__unit_meta || {}),
        email_verified: effectiveEmailVerified,
        ready_for_admin_review:
          effectiveEmailVerified && completeness.isFullyCompleteForAdmin,
      }

      await enrichUnitPayloadWithLocationAndNearbyCache(
        formData,
        payload,
        prevUnit?.documents
      )

      const wasPreviouslySubmitted =
        prevCleanStatus !== 'draft_unverified' &&
        prevUnit?.submission_type !== 'draft' &&
        Boolean(
          prevUnit?.area ||
            prevUnit?.size ||
            prevCleanStatus === 'active' ||
            prevCleanStatus === 'offer_received' ||
            prevCleanStatus === 'rejected' ||
            prevCleanStatus === 'paused_by_seller'
        )

      if (wasPreviouslySubmitted) {
        payload.submission_type = 'edited_by_seller'
        payload.last_seller_edit_at = new Date().toISOString()
      } else {
        payload.submission_type = completeness.isFullyCompleteForAdmin
          ? 'new'
          : 'incomplete_media'
      }

      const { error } = await resilientUpdateUnit(
        supabase,
        existingUnitId,
        payload
      )

      if (error) {
        return { success: false, error: msg.submitUnitFailed }
      }

      if (
        !hasLiveOffersWithSeller &&
        Number(payload.paid_amount || 0) > 0 &&
        Number(payload.paid_amount || 0) !== Number(prevUnit.paid_amount || 0)
      ) {
        await syncPendingOffersRequiredCash(
          supabase,
          existingUnitId,
          Number(payload.paid_amount)
        )
      }

      try {
        await supabase
          .from('users')
          .update({
            contact_messengers: payload.contact_messengers,
            ...(!sessionUser.phone && payload.phone
              ? { phone: payload.phone }
              : {}),
          })
          .eq('id', sessionUser.id)

        if (effectiveEmailVerified) {
          await supabase.from('notifications').insert({
            user_id: null,
            role: 'admin',
            title: completeness.isFullyCompleteForAdmin
              ? `✅ ${msg.completedUnitAdminTitle} (${unitCountry}): ${projectName || msg.unitWord}`
              : `📝 ${msg.newDraftUnitAdminTitle} (${unitCountry}): ${projectName || msg.unitWord}`,
            message: `${payload.name || ''} · (${payload.documents.__unit_meta?.location_display || payload.area || '—'})`,
            type: 'property',
            link: `/admin/properties?unitId=${existingUnitId}`,
            is_read: false,
          })
        }
      } catch {}

      revalidatePath('/account', 'page')
      revalidatePath('/account/offers', 'page')
      revalidatePath('/opportunities', 'page')
      revalidatePath(`/opportunities/${existingUnitId}`, 'page')
      revalidatePath(`/units/${existingUnitId}`, 'page')
      revalidatePath('/admin', 'layout')
      return {
        success: true,
        unitId: existingUnitId,
        orderRef: generateOrderRef(existingUnitId),
      }
    }

    const docOwnership = await buildDocOwnershipContext(sessionUser, null)
    const payload = buildUnitPayloadWithMetaBackup(
      formData,
      null,
      null,
      docOwnership
    )
    const completeness = checkUnitHasCompleteMediaAndDetails(payload)

    payload.name = text(formData, 'name') || sessionUser.name || ''
    payload.phone =
      formatPrimaryPhone(text(formData, 'phone')) || sessionUser.phone || ''
    payload.email =
      sessionUser.email || normalizeEmail(text(formData, 'email')) || null
    payload.is_original_owner = true
    payload.status = isSellerEmailVerified ? 'pending' : 'draft_unverified'
    payload.views_count = 1
    payload.docs_verified = false
    payload.documents.__unit_meta = {
      ...(payload.documents.__unit_meta || {}),
      email_verified: isSellerEmailVerified,
      ready_for_admin_review:
        isSellerEmailVerified && completeness.isFullyCompleteForAdmin,
    }

    await enrichUnitPayloadWithLocationAndNearbyCache(formData, payload, null)

    const insertPayload = {
      ...payload,
      user_id: sessionUser.id,
      submission_type: completeness.isFullyCompleteForAdmin
        ? 'new'
        : 'incomplete_media',
    }

    let { data: inserted, error } = await supabase
      .from('sell_requests')
      .insert(insertPayload)
      .select('id')
      .single()

    if (error) {
      const fallbackRes = await supabase
        .from('sell_requests')
        .insert(stripExtendedSellColumns(insertPayload))
        .select('id')
        .single()
      inserted = fallbackRes.data
      error = fallbackRes.error
    }

    if (error) {
      const fallbackCore = await supabase
        .from('sell_requests')
        .insert(stripToCoreSellColumns(insertPayload))
        .select('id')
        .single()
      inserted = fallbackCore.data
      error = fallbackCore.error
    }

    if (error || !inserted) {
      return { success: false, error: msg.submitUnitFailed }
    }

    const finalId = String(inserted.id)
    try {
      await supabase
        .from('users')
        .update({
          contact_messengers: payload.contact_messengers,
          ...(!sessionUser.phone && payload.phone
            ? { phone: payload.phone }
            : {}),
        })
        .eq('id', sessionUser.id)

      if (isSellerEmailVerified) {
        await supabase.from('notifications').insert({
          user_id: null,
          role: 'admin',
          title: completeness.isFullyCompleteForAdmin
            ? `✅ ${msg.newUnitReviewAdminTitle} (${unitCountry}): ${projectName || msg.unitWord}`
            : `📝 ${msg.newDraftUnitAdminTitle} (${unitCountry}): ${projectName || msg.unitWord}`,
          message: `${payload.name} · ${payload.documents.__unit_meta?.location_display || payload.area || '—'}`,
          type: 'property',
          link: `/admin/properties?unitId=${finalId}`,
          is_read: false,
        })
      }
    } catch {}

    revalidatePath('/account', 'page')
    revalidatePath('/opportunities', 'page')
    revalidatePath(`/opportunities/${finalId}`, 'page')
    revalidatePath(`/units/${finalId}`, 'page')
    revalidatePath('/admin', 'layout')
    return {
      success: true,
      unitId: finalId,
      orderRef: generateOrderRef(finalId),
    }
  } catch {
    return {
      success: false,
      error: msg.submitUnitFailed,
    }
  }
}

export async function submitSellRequestAction(formData: FormData) {
  return submitSellRequest(formData)
}

export async function createSellRequestAction(formData: FormData) {
  return submitSellRequest(formData)
}

export async function getUsersVerificationMapAction(userIds?: string[]) {
  return _getUsersVerificationMapAction(userIds)
}

export async function markUserPhoneVerifiedAction(
  payload: Parameters<typeof _markUserPhoneVerifiedAction>[0]
) {
  return _markUserPhoneVerifiedAction(payload)
}

export async function sendSellerReviewOtpAction(
  payload?: Parameters<typeof _sendSellerReviewOtpAction>[0]
) {
  return _sendSellerReviewOtpAction(payload)
}

export async function verifySellerReviewOtpAction(
  payload: Parameters<typeof _verifySellerReviewOtpAction>[0]
) {
  return _verifySellerReviewOtpAction(payload)
}

export async function verifyMagicTokenAction(token: string) {
  return _verifyMagicTokenAction(token)
}

export async function getCurrentSellerProfileAction() {
  return _getCurrentSellerProfileAction()
}

export async function processSellerStep2Action(
  payload: Parameters<typeof _processSellerStep2Action>[0]
) {
  return _processSellerStep2Action(payload)
}

export async function verifyExistingEmailPasswordAction(
  payload: Parameters<typeof _verifyExistingEmailPasswordAction>[0]
) {
  return _verifyExistingEmailPasswordAction(payload)
}

export async function sendSellerRecoveryLinkAction(
  payload: Parameters<typeof _sendSellerRecoveryLinkAction>[0]
) {
  return _sendSellerRecoveryLinkAction(payload)
}

export async function setNewPasswordFromTokenAction(
  payload: Parameters<typeof _setNewPasswordFromTokenAction>[0]
) {
  return _setNewPasswordFromTokenAction(payload)
}

export async function processBuyerStep3Action(
  payload: Parameters<typeof _processBuyerStep3Action>[0]
) {
  return _processBuyerStep3Action(payload)
}

export async function submitBuyRequest(input: BuyRequestPayload | FormData) {
  return _submitBuyRequest(input)
}

export async function submitBuyRequestAction(
  input: BuyRequestPayload | FormData
) {
  return _submitBuyRequest(input)
}

export async function createBuyRequestAction(
  input: BuyRequestPayload | FormData
) {
  return _submitBuyRequest(input)
}

export async function submitInvestorLead(formData: FormData) {
  return _submitInvestorLead(formData)
}