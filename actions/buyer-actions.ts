'use server'

import { createHmac } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { getServerI18n } from '@/lib/i18n/server-dictionary'
import { validateInternationalE164Phone } from '@/lib/utils/phone-validation'
import { saveUserPreferredLocale } from '@/lib/i18n/user-locale'
import { verifyTurnstileOnServer } from '@/lib/auth/admin-auth'
import {
  ACTIVE_COUNTRY_CODE,
  createMagicToken,
  DEFAULT_SITE_URL,
  formatPrimaryPhone,
  generateOrderRef,
  getFormsDict,
  getPhoneVariants,
  getSecret,
  getSupabase,
  getVerifiedSellerSession,
  hashPassword,
  integer,
  list,
  normalizeEmail,
  number,
  sendNotificationEmail,
  setUserSession,
  text,
  verifyPassword,
} from '@/lib/utils/form-helpers'
import type { Step2AuthResponse, SubmitResult } from './submit-forms'

export type BuyRequestPayload = {
  country?: string
  userCountry?: string
  available_cash: number
  max_installment: number
  payment_plan: string
  budget: number
  unit_types: string[]
  min_rooms: number
  delivery_status: string
  preferred_areas: string[]
  name: string
  phone: string
  email: string
  password: string
  contactMessengers?: string[]
  turnstileToken?: string
}

const SAFE_EMAIL_REGEX = /^[^\s@%*]+@[^\s@%*]+\.[^\s@%*]+$/
const BUYER_LOGIN_MAX_ATTEMPTS = 10

const CLOSED_BUY_STATUSES = new Set([
  'closed',
  'archived',
  'completed',
  'sold',
  'purchased',
  'cancelled',
  'deleted',
])

const buyerLoginAttemptsMap = new Map<
  string,
  { count: number; resetAt: number }
>()

function isSuspendedStatus(status?: string | null): boolean {
  return String(status || 'active').trim().toLowerCase() === 'suspended'
}

function isLegacyPureUnitInquiry(lead: any): boolean {
  const areasList = Array.isArray(lead?.preferred_areas)
    ? lead.preferred_areas.filter(Boolean)
    : lead?.preferred_areas
      ? [String(lead.preferred_areas)]
      : []
  const areasRaw = areasList.join(', ')
  const planRaw = String(lead?.payment_plan || '')
  return (
    areasRaw.includes('🎯') ||
    areasRaw.includes('U-') ||
    planRaw.includes('مهتم بوحدة')
  )
}

function escapeEmailHtml(val: unknown): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeLikePattern(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

function isSafeEmailFormat(email: string): boolean {
  return Boolean(email) && email.length <= 160 && SAFE_EMAIL_REGEX.test(email)
}

async function findUsersByExactEmail(
  supabase: any,
  rawEmail: string,
  columns: string
): Promise<any[]> {
  const cleanEmail = normalizeEmail(rawEmail)
  if (!isSafeEmailFormat(cleanEmail)) return []

  const selectCols = columns.includes('email') ? columns : `${columns}, email`
  const { data } = await supabase
    .from('users')
    .select(selectCols)
    .ilike('email', escapeLikePattern(cleanEmail))
    .order('created_at', { ascending: false })
    .limit(5)

  return (data || []).filter(
    (u: any) => normalizeEmail(String(u.email || '')) === cleanEmail
  )
}

function isBuyerLoginLocked(key: string): boolean {
  const rec = buyerLoginAttemptsMap.get(key)
  if (!rec) return false
  if (Date.now() > rec.resetAt) {
    buyerLoginAttemptsMap.delete(key)
    return false
  }
  return rec.count >= BUYER_LOGIN_MAX_ATTEMPTS
}

function recordBuyerLoginFailure(key: string) {
  const now = Date.now()
  const rec = buyerLoginAttemptsMap.get(key)
  if (!rec || now > rec.resetAt) {
    buyerLoginAttemptsMap.set(key, {
      count: 1,
      resetAt: now + 15 * 60 * 1000,
    })
    return
  }
  rec.count += 1
}

function clearBuyerLoginFailures(key: string) {
  buyerLoginAttemptsMap.delete(key)
}

function createSignedRecoveryHandle(userId: string): string {
  const expiresAt = Date.now() + 15 * 60 * 1000
  const payload = `${userId}:${expiresAt}`
  const sig = createHmac('sha256', getSecret())
    .update(`rec_handle:${payload}`)
    .digest('hex')
    .slice(0, 32)
  const encoded = Buffer.from(`${payload}:${sig}`, 'utf8').toString('base64url')
  return `rh.${encoded}`
}

export async function processBuyerStep3Action(payload: {
  mode: 'session' | 'login' | 'register'
  country?: string
  userCountry?: string
  available_cash: number
  max_installment: number
  payment_plan: string
  budget: number
  unit_types: string[]
  min_rooms: number
  delivery_status: string
  preferred_areas: string[]
  name?: string
  phone?: string
  email?: string
  password?: string
  loginIdentifier?: string
  contactMessengers?: string[]
  turnstileToken?: string
}): Promise<Step2AuthResponse> {
  const [{ t: msg, dir }, { locale, dict }] = await Promise.all([
    getFormsDict(),
    getServerI18n(),
  ])
  const phoneMessages = (dict.common as Record<string, any>)?.phoneValidation
  const turnstileErr =
    ((dict.serverActions as Record<string, any>)?.auth?.turnstile as string) ||
    msg.unexpected

  try {
    const supabase = await getSupabase()
    const siteUrl = DEFAULT_SITE_URL

    const targetCountry = ACTIVE_COUNTRY_CODE
    const buyerResidenceCountry = (payload.userCountry || ACTIVE_COUNTRY_CODE)
      .trim()
      .slice(0, 5)
      .toUpperCase()

    const activeMessengers =
      Array.isArray(payload.contactMessengers) &&
      payload.contactMessengers.length > 0
        ? payload.contactMessengers
            .map((m) => String(m || '').trim().slice(0, 20))
            .filter(Boolean)
            .slice(0, 5)
        : ['whatsapp']

    const cleanUnitTypes = Array.isArray(payload.unit_types)
      ? payload.unit_types
          .map((t) => String(t || '').trim().slice(0, 60))
          .filter(Boolean)
          .slice(0, 20)
      : []

    const cleanPreferredAreas = Array.isArray(payload.preferred_areas)
      ? payload.preferred_areas
          .map((a) => String(a || '').trim().slice(0, 120))
          .filter(Boolean)
          .slice(0, 25)
      : []

    const safeAvailableCash = Math.max(
      0,
      Number(payload.available_cash) || 0
    )
    const safeMaxInstallment = Math.max(
      0,
      Number(payload.max_installment) || 0
    )
    const safeBudget = Math.max(
      safeAvailableCash,
      Number(payload.budget) || 0
    )
    const safeMinRooms = Math.max(
      0,
      Math.min(20, Math.round(Number(payload.min_rooms) || 0))
    )

    async function syncBuyerUserMessengers(
      userId: string,
      currentPhone?: string | null,
      newPhone?: string
    ) {
      try {
        const updates: Record<string, any> = {
          contact_messengers: activeMessengers,
        }
        if (!currentPhone && newPhone && newPhone.trim().length >= 8) {
          const formatted = formatPrimaryPhone(newPhone)
          const { data: phoneConflict } = await supabase
            .from('users')
            .select('id')
            .eq('phone', formatted)
            .neq('id', userId)
            .limit(1)
          if (!phoneConflict || phoneConflict.length === 0) {
            updates.phone = formatted
          }
        }
        await supabase.from('users').update(updates).eq('id', userId)
      } catch {}
    }

    async function upsertBuyRequestRecord(
      userId: string,
      contact: {
        name: string
        phone: string
        email: string
        currentPhone?: string | null
      }
    ) {
      await syncBuyerUserMessengers(userId, contact.currentPhone, contact.phone)

      const nowIso = new Date().toISOString()
      const buyRow: Record<string, any> = {
        user_id: userId,
        country: targetCountry,
        country_code: targetCountry,
        currency_code: 'USD',
        target_category: 'exit',
        available_cash: safeAvailableCash,
        max_installment: safeMaxInstallment,
        payment_plan: String(
          payload.payment_plan || msg.defaultMonthly
        ).slice(0, 60),
        budget: safeBudget,
        unit_types: cleanUnitTypes,
        min_rooms: safeMinRooms,
        delivery_status: String(
          payload.delivery_status || msg.defaultReady
        ).slice(0, 60),
        preferred_areas: cleanPreferredAreas,
        name: (contact.name || msg.buyerFallback).slice(0, 120),
        phone: (contact.phone || '').slice(0, 30),
        email: contact.email || null,
        status: 'new',
      }

      const { data: existingLeads } = await supabase
        .from('buy_requests')
        .select('id, status, preferred_areas, payment_plan, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(10)

      const activeGeneralLeads = (existingLeads || []).filter((l: any) => {
        const st = String(l.status || 'new').trim().toLowerCase()
        return !CLOSED_BUY_STATUSES.has(st) && !isLegacyPureUnitInquiry(l)
      })

      const existingActiveLead = activeGeneralLeads[0] || null
      const olderDuplicateIds = activeGeneralLeads
        .slice(1)
        .map((l: any) => String(l.id))

      let reqId = ''
      let isUpdated = false

      if (existingActiveLead?.id) {
        reqId = String(existingActiveLead.id)
        isUpdated = true

        // الحفاظ على حالة متابعة السيلز الحالية (contacted / matched) دون إعادتها لـ new
        const { status: _preserveStatus, ...updateBuyRow } = buyRow

        const { error: updErr } = await supabase
          .from('buy_requests')
          .update({ ...updateBuyRow, updated_at: nowIso })
          .eq('id', reqId)

        if (updErr) {
          const { error: retryNoUpdatedAt } = await supabase
            .from('buy_requests')
            .update(updateBuyRow)
            .eq('id', reqId)

          if (retryNoUpdatedAt) {
            const {
              currency_code: _cc,
              target_category: _tc,
              ...fallbackRow
            } = updateBuyRow
            await supabase
              .from('buy_requests')
              .update(fallbackRow)
              .eq('id', reqId)
          }
        }

        if (olderDuplicateIds.length > 0) {
          try {
            await supabase
              .from('buy_requests')
              .update({ status: 'archived' })
              .in('id', olderDuplicateIds)
          } catch {}
        }
      } else {
        let { data: inserted, error } = await supabase
          .from('buy_requests')
          .insert(buyRow)
          .select('id')
          .single()

        if (error) {
          const {
            currency_code: _cc,
            target_category: _tc,
            ...fallbackRow
          } = buyRow
          const retry = await supabase
            .from('buy_requests')
            .insert(fallbackRow)
            .select('id')
            .single()
          inserted = retry.data
        }

        reqId = inserted?.id ? String(inserted.id) : ''
      }

      const cashFormatted = Number(
        safeAvailableCash || safeBudget || 0
      ).toLocaleString('en-US')
      const budgetFormatted = Number(
        safeBudget || safeAvailableCash || 0
      ).toLocaleString('en-US')
      const comma = dir === 'rtl' ? '،' : ','
      const listSep = dir === 'rtl' ? '، ' : ', '
      const areasSummary = cleanPreferredAreas.slice(0, 3).join(listSep)

      try {
        await supabase.from('notifications').insert([
          {
            user_id: null,
            role: 'admin',
            title: `${isUpdated ? msg.updatedBuyRequestAdminTitle : msg.newBuyRequestAdminTitle} (${targetCountry}): ${contact.name || msg.buyerFallback}`,
            message: `$${cashFormatted}${areasSummary ? ` · ${areasSummary}` : ''}`,
            type: 'lead',
            link: `/admin/leads${reqId ? `?leadId=${reqId}` : ''}`,
            is_read: false,
          },
          {
            user_id: userId,
            role: 'client',
            title: isUpdated
              ? msg.radarUpdatedBuyerTitle
              : msg.radarActivatedBuyerTitle,
            message: `${isUpdated ? msg.radarUpdatedBuyerMsg : msg.radarActivatedBuyerMsg} ($${cashFormatted})`,
            type: 'property_match',
            link: '/account?view=buyer',
            is_read: false,
          },
        ])
      } catch {}

      if (contact.email) {
        const orderRef = generateOrderRef(reqId)
        const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000
        const verifyToken = createMagicToken(userId, '', expiresAt)
        const verifyAndOpenBuyerLink = `${siteUrl}/api/verify-contact?type=email&token=${encodeURIComponent(verifyToken)}&next=${encodeURIComponent('/account?view=buyer')}`

        const subjectPrefix = isUpdated
          ? msg.buyOrderUpdatedSubjectPrefix
          : msg.buyOrderSubjectPrefix
        const introLine = isUpdated
          ? msg.buyEmailIntroUpdated
          : msg.buyEmailIntroNew

        sendNotificationEmail({
          to: contact.email,
          senderName: msg.emailSenderName,
          subject: `${subjectPrefix} — ${orderRef}`,
          html: `<div dir="${dir}" style="font-family: Arial, sans-serif; line-height: 1.85; color: #0f1d40; max-width: 560px;">
                  <p style="font-size: 16px; margin-bottom: 12px;">${msg.greetingWord} <strong>${escapeEmailHtml(contact.name)}</strong>${comma}</p>
                  <p style="margin-bottom: 14px;">${introLine}</p>
                  <div style="background: #f4fbf8; border: 1px solid #cceee0; border-radius: 12px; padding: 14px 16px; margin: 16px 0;">
                    <p style="margin: 4px 0;">${msg.orderRefLabel}: <strong>${orderRef}</strong></p>
                    <p style="margin: 4px 0;">${msg.registeredCashLabel}: <strong dir="ltr">$${cashFormatted}</strong></p>
                    <p style="margin: 4px 0;">${msg.buyEmailBudgetLabel}: <strong dir="ltr">$${budgetFormatted}</strong></p>
                    ${
                      areasSummary
                        ? `<p style="margin: 4px 0;">${msg.buyEmailAreasLabel}: <strong>${escapeEmailHtml(areasSummary)}</strong></p>`
                        : ''
                    }
                  </div>
                  <p style="margin-bottom: 14px;">${msg.buyEmailMagicLinkPrompt}</p>
                  <p style="margin: 18px 0;">
                    <a href="${verifyAndOpenBuyerLink}" style="display: inline-block; background: #007a5a; color: #ffffff; text-decoration: none; font-weight: bold; padding: 11px 22px; border-radius: 999px;">${msg.buyEmailOpenDashboardBtn}</a>
                  </p>
                  <p style="font-size: 12px; color: #64748b; word-break: break-all;">
                    <a href="${verifyAndOpenBuyerLink}" style="color: #007a5a;">${verifyAndOpenBuyerLink}</a>
                  </p>
                 </div>`,
        }).catch(() => {})
      }

      return reqId
    }

    if (payload.mode === 'session') {
      const currentUser = await getVerifiedSellerSession(supabase)
      if (!currentUser) {
        return { status: 'error', error: msg.sessionExpired }
      }

      let resolvedPhone = currentUser.phone || ''
      if (payload.phone && payload.phone.trim()) {
        const phoneCheck = validateInternationalE164Phone(
          formatPrimaryPhone(payload.phone),
          buyerResidenceCountry,
          locale,
          phoneMessages
        )
        if (!phoneCheck.valid) {
          return { status: 'error', error: phoneCheck.error || msg.fillAll }
        }
        resolvedPhone = phoneCheck.e164
      }

      if (payload.turnstileToken) {
        const isHuman = await verifyTurnstileOnServer(payload.turnstileToken)
        if (!isHuman) {
          return { status: 'error', error: turnstileErr }
        }
      }

      await saveUserPreferredLocale(supabase, currentUser.id, locale, {
        onlyIfEmpty: true,
      })

      const reqId = await upsertBuyRequestRecord(currentUser.id, {
        name: payload.name || currentUser.name || msg.buyerFallback,
        phone: resolvedPhone,
        email: currentUser.email || '',
        currentPhone: currentUser.phone,
      })

      revalidatePath('/account', 'page')
      revalidatePath('/admin/leads')
      revalidatePath('/admin', 'layout')

      return {
        status: 'ok',
        userId: currentUser.id,
        unitId: reqId,
        orderRef: generateOrderRef(reqId),
        userName: currentUser.name,
        userEmail: currentUser.email,
        userPhone: resolvedPhone || currentUser.phone,
      }
    }

    if (payload.mode === 'login') {
      const rawIdentifier = (payload.loginIdentifier || '').trim().slice(0, 160)
      const password = String(payload.password || '').slice(0, 128)

      if (!rawIdentifier || !password) {
        return {
          status: 'error',
          error: msg.enterLogin,
        }
      }

      const attemptKey = `buyer_login:${rawIdentifier.toLowerCase()}`
      if (isBuyerLoginLocked(attemptKey)) {
        return { status: 'error', error: turnstileErr }
      }

      const isHuman = await verifyTurnstileOnServer(
        payload.turnstileToken ?? null
      )
      if (!isHuman) {
        return { status: 'error', error: turnstileErr }
      }

      let candidates: any[] = []
      if (rawIdentifier.includes('@')) {
        candidates = await findUsersByExactEmail(
          supabase,
          rawIdentifier,
          'id, name, email, phone, password_hash, status'
        )
      } else {
        const variants = getPhoneVariants(rawIdentifier)
        const { data } = await supabase
          .from('users')
          .select('id, name, email, phone, password_hash, status')
          .in('phone', variants)
          .limit(5)
        candidates = data || []
      }

      const matched = candidates.find((u) =>
        verifyPassword(password, u.password_hash)
      )
      if (!matched) {
        recordBuyerLoginFailure(attemptKey)
        return {
          status: 'error',
          error: msg.wrongPassword,
        }
      }

      if (isSuspendedStatus(matched.status)) {
        return {
          status: 'error',
          error: msg.unauthorized || msg.wrongPassword,
        }
      }

      clearBuyerLoginFailures(attemptKey)
      await setUserSession(matched.id, matched.password_hash)
      await saveUserPreferredLocale(supabase, matched.id, locale, {
        onlyIfEmpty: true,
      })

      const reqId = await upsertBuyRequestRecord(matched.id, {
        name: matched.name || msg.buyerFallback,
        phone: matched.phone || '',
        email: matched.email || '',
        currentPhone: matched.phone,
      })

      revalidatePath('/account', 'page')
      revalidatePath('/admin/leads')
      revalidatePath('/admin', 'layout')

      return {
        status: 'ok',
        userId: matched.id,
        unitId: reqId,
        orderRef: generateOrderRef(reqId),
        userName: matched.name,
        userEmail: matched.email,
        userPhone: matched.phone,
      }
    }

    const cleanName = (payload.name || '').trim().slice(0, 120)
    const cleanEmail = normalizeEmail(payload.email || '')
    const password = String(payload.password || '').slice(0, 128)

    if (
      cleanName.length < 2 ||
      !isSafeEmailFormat(cleanEmail) ||
      password.length < 8
    ) {
      return {
        status: 'error',
        error: msg.fillAll,
      }
    }

    const rawFormattedPhone = formatPrimaryPhone(payload.phone || '')
    const phoneCheck = validateInternationalE164Phone(
      rawFormattedPhone,
      buyerResidenceCountry,
      locale,
      phoneMessages
    )

    if (!phoneCheck.valid) {
      return {
        status: 'error',
        error: phoneCheck.error || msg.fillAll,
      }
    }

    const isHuman = await verifyTurnstileOnServer(
      payload.turnstileToken ?? null
    )
    if (!isHuman) {
      return { status: 'error', error: turnstileErr }
    }

    const formattedPhone = phoneCheck.e164
    const phoneVariants = getPhoneVariants(formattedPhone)

    const [emailMatches, { data: phoneMatches }] = await Promise.all([
      findUsersByExactEmail(
        supabase,
        cleanEmail,
        'id, name, phone, email, password_hash, status'
      ),
      supabase
        .from('users')
        .select('id, name, phone, email, password_hash, status')
        .in('phone', phoneVariants)
        .limit(1),
    ])

    const emailUser = emailMatches[0] || null
    const phoneUser = phoneMatches?.[0] || null

    if (emailUser) {
      if (isSuspendedStatus(emailUser.status)) {
        return {
          status: 'error',
          error: msg.unauthorized || msg.wrongPassword,
        }
      }
      if (verifyPassword(password, emailUser.password_hash)) {
        await setUserSession(emailUser.id, emailUser.password_hash)
        await saveUserPreferredLocale(supabase, emailUser.id, locale, {
          onlyIfEmpty: true,
        })
        const reqId = await upsertBuyRequestRecord(emailUser.id, {
          name: emailUser.name || cleanName,
          phone: emailUser.phone || formattedPhone,
          email: emailUser.email,
          currentPhone: emailUser.phone,
        })
        revalidatePath('/account', 'page')
        revalidatePath('/admin/leads')
        revalidatePath('/admin', 'layout')
        return {
          status: 'ok',
          userId: emailUser.id,
          unitId: reqId,
          orderRef: generateOrderRef(reqId),
          userName: emailUser.name,
          userEmail: emailUser.email,
          userPhone: emailUser.phone || formattedPhone,
        }
      }

      return {
        status: 'email_exists_need_password',
        userId: createSignedRecoveryHandle(emailUser.id),
        orderRef: 'DD-VERIFY',
        userEmail: cleanEmail,
      }
    }

    if (phoneUser && !emailUser) {
      if (isSuspendedStatus(phoneUser.status)) {
        return {
          status: 'error',
          error: msg.unauthorized || msg.wrongPassword,
        }
      }
      if (verifyPassword(password, phoneUser.password_hash)) {
        await setUserSession(phoneUser.id, phoneUser.password_hash)
        await saveUserPreferredLocale(supabase, phoneUser.id, locale, {
          onlyIfEmpty: true,
        })
        const reqId = await upsertBuyRequestRecord(phoneUser.id, {
          name: phoneUser.name || cleanName,
          phone: phoneUser.phone,
          email: phoneUser.email,
          currentPhone: phoneUser.phone,
        })
        revalidatePath('/account', 'page')
        revalidatePath('/admin/leads')
        revalidatePath('/admin', 'layout')
        return {
          status: 'ok',
          userId: phoneUser.id,
          unitId: reqId,
          orderRef: generateOrderRef(reqId),
          userName: phoneUser.name,
          userEmail: phoneUser.email,
          userPhone: phoneUser.phone,
        }
      }

      return {
        status: 'phone_exists_different_email',
        userId: createSignedRecoveryHandle(phoneUser.id),
        orderRef: 'DD-VERIFY',
      }
    }

    const hash = hashPassword(password)
    const userInsertPayload: Record<string, any> = {
      name: cleanName,
      phone: formattedPhone,
      email: cleanEmail,
      password_hash: hash,
      country: buyerResidenceCountry,
      role: 'user',
      status: 'active',
      is_verified: false,
      contact_messengers: activeMessengers,
    }

    let { data: createdUser, error: createErr } = await supabase
      .from('users')
      .insert(userInsertPayload)
      .select('id, name, email, phone')
      .single()

    if (createErr || !createdUser) {
      const { contact_messengers: _cm, ...basicUserPayload } = userInsertPayload
      const retryUser = await supabase
        .from('users')
        .insert(basicUserPayload)
        .select('id, name, email, phone')
        .single()
      createdUser = retryUser.data
      createErr = retryUser.error
    }

    if (createErr || !createdUser) {
      return {
        status: 'error',
        error: msg.createAccountFailed,
      }
    }

    await setUserSession(createdUser.id, hash)
    await saveUserPreferredLocale(supabase, createdUser.id, locale)

    const reqId = await upsertBuyRequestRecord(createdUser.id, {
      name: cleanName,
      phone: formattedPhone,
      email: cleanEmail,
      currentPhone: formattedPhone,
    })

    revalidatePath('/account', 'page')
    revalidatePath('/admin/leads')
    revalidatePath('/admin', 'layout')

    return {
      status: 'ok',
      userId: createdUser.id,
      unitId: reqId,
      orderRef: generateOrderRef(reqId),
      userName: createdUser.name,
      userEmail: createdUser.email,
      userPhone: createdUser.phone,
    }
  } catch (e) {
    console.error('processBuyerStep3Action error:', e)
    return { status: 'error', error: msg.unexpected }
  }
}

export async function submitBuyRequest(
  input: BuyRequestPayload | FormData
): Promise<SubmitResult> {
  const { t: msg } = await getFormsDict()
  if (input instanceof FormData) {
    let parsedTypes: string[] = []
    let parsedAreas: string[] = []
    try {
      parsedTypes = JSON.parse(text(input, 'unit_types') || '[]')
    } catch {
      parsedTypes = list(input, 'unit_types')
    }
    try {
      parsedAreas = JSON.parse(text(input, 'preferred_areas') || '[]')
    } catch {
      parsedAreas = list(input, 'preferred_areas')
    }

    const rawTurnstile = input.get('cf_turnstile_response')
    const turnstileToken =
      typeof rawTurnstile === 'string' ? rawTurnstile : undefined

    const res = await processBuyerStep3Action({
      mode: 'register',
      country: ACTIVE_COUNTRY_CODE,
      available_cash: number(input, 'available_cash'),
      max_installment: number(input, 'max_installment'),
      payment_plan: text(input, 'payment_plan'),
      budget: number(input, 'budget'),
      unit_types: parsedTypes,
      min_rooms: integer(input, 'min_rooms'),
      delivery_status: text(input, 'delivery_status'),
      preferred_areas: parsedAreas,
      name: text(input, 'name'),
      phone: text(input, 'phone'),
      email: text(input, 'email'),
      password: text(input, 'password'),
      ...(turnstileToken !== undefined ? { turnstileToken } : {}),
    })
    if (res.status === 'ok') {
      return { success: true, orderRef: res.orderRef }
    }
    return { success: false, error: res.error || msg.unexpected }
  }

  const res = await processBuyerStep3Action({
    mode: 'register',
    ...input,
  })
  if (res.status === 'ok') return { success: true, orderRef: res.orderRef }
  return {
    success: false,
    error: res.error || msg.unexpected,
  }
}

export async function submitInvestorLead(_formData: FormData) {
  return { success: true }
}