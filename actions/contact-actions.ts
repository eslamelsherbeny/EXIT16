'use server'

import { cookies, headers } from 'next/headers'
import { sendEmail } from '@/lib/mail'
import { getServerI18n } from '@/lib/get-server-dictionary'
import { validateInternationalE164Phone } from '@/lib/phone-validation'
import {
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from '@/lib/session-security'
import {
  formatPrimaryPhone,
  getSupabase,
  normalizeEmail,
  sanitizeText,
  verifyTurnstileOnServer,
} from '@/lib/admin-auth-helpers'

const contactRateMap = new Map<string, { count: number; resetAt: number }>()

function checkContactRateLimit(ip: string, maxRequests = 6): boolean {
  const now = Date.now()
  const rec = contactRateMap.get(ip)
  if (!rec || now > rec.resetAt) {
    contactRateMap.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 })
    return true
  }
  if (rec.count >= maxRequests) return false
  rec.count += 1
  return true
}

function escapeHtml(val: unknown): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export type ContactPrefillProfile = {
  isLoggedIn: boolean
  name: string
  email: string
  phone: string
}

export async function getContactPrefillProfileAction(): Promise<ContactPrefillProfile> {
  const empty: ContactPrefillProfile = {
    isLoggedIn: false,
    name: '',
    email: '',
    phone: '',
  }

  try {
    const cookieStore = await cookies()
    const rawSession = cookieStore.get('user_session')?.value
    const candidateId = extractUserIdFromCookie(rawSession)

    if (!rawSession || !candidateId) return empty

    const supabase = await getSupabase()
    const { data: user } = await supabase
      .from('users')
      .select('*')
      .eq('id', candidateId)
      .maybeSingle()

    if (!user) return empty

    const check = parseAndVerifySessionCookie(rawSession, user.password_hash)
    const cleanStatus = String(user.status || 'active')
      .trim()
      .toLowerCase()

    if (!check.valid || cleanStatus === 'suspended') return empty

    return {
      isLoggedIn: true,
      name: String(user.full_name || user.name || '').trim(),
      email: String(user.email || '').trim(),
      phone: String(user.phone || user.whatsapp || user.mobile || '').trim(),
    }
  } catch {
    return empty
  }
}

export type ContactFormResult = {
  success: boolean
  error?: string
  message?: string
}

export async function submitContactFormAction(
  formData: FormData
): Promise<ContactFormResult> {
  const { dict, locale, dir, siteSettings } = await getServerI18n()
  const cDict = ((dict.serverActions as Record<string, any>)?.contact ||
    {}) as Record<string, string>
  const authDict = ((dict.serverActions as Record<string, any>)?.auth ||
    {}) as Record<string, string>
  const pageDict = ((dict.publicPages as Record<string, any>)?.contact ||
    {}) as Record<string, any>
  const phoneMessages = (dict.common as Record<string, any>)?.phoneValidation

  try {
    const hdrs = await headers()
    const clientIp =
      hdrs.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      hdrs.get('x-real-ip')?.trim() ||
      'unknown'

    if (!checkContactRateLimit(clientIp)) {
      return {
        success: false,
        error: cDict.rateLimited || authDict.turnstile,
      }
    }

    const turnstileToken = formData.get('cf_turnstile_response') as
      | string
      | null
    const isHuman = await verifyTurnstileOnServer(turnstileToken)
    if (!isHuman) {
      return {
        success: false,
        error: authDict.turnstile,
      }
    }

    const name = sanitizeText(formData.get('name'), 120)
    const rawCountryCode = String(formData.get('countryCode') || '995')
      .replace(/\D/g, '')
      .slice(0, 4)
    const rawPhone = sanitizeText(formData.get('phone'), 30)
    const email = normalizeEmail(String(formData.get('email') || ''))
    const subject = sanitizeText(formData.get('subject'), 140)
    const message = sanitizeText(formData.get('message'), 4000)

    if (!name || name.length < 2) {
      return {
        success: false,
        error: cDict.invalidName,
      }
    }

    const combinedPhone = rawPhone.startsWith('+')
      ? rawPhone
      : `+${rawCountryCode || '995'}${rawPhone.replace(/^0+/, '')}`
    const formattedPhone = formatPrimaryPhone(combinedPhone)
    const phoneCheck = validateInternationalE164Phone(
      formattedPhone,
      undefined,
      locale,
      phoneMessages
    )

    if (!phoneCheck.valid) {
      return {
        success: false,
        error: phoneCheck.error || cDict.invalidPhone,
      }
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return {
        success: false,
        error: cDict.invalidEmail,
      }
    }

    if (!message || message.length < 5) {
      return {
        success: false,
        error: cDict.invalidMessage,
      }
    }

    const cleanSubject =
      subject || (Array.isArray(pageDict.subjects) ? pageDict.subjects[0] : '')
    const supportInbox = String(
      siteSettings?.supportEmail || 'contact@dualdealz.com'
    )
      .trim()
      .toLowerCase()
    const targetInbox =
      supportInbox &&
      !supportInbox.includes('aqarexit') &&
      supportInbox.includes('@')
        ? supportInbox
        : 'contact@dualdealz.com'

    const escapedMessage = escapeHtml(message).replace(/\n/g, '<br />')

    const adminHtml = `
      <div dir="ltr" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 14px; overflow: hidden; background: #ffffff; color: #0a1122;">
        <div style="background: #0a1122; padding: 18px 24px; color: #ffffff; font-weight: bold; font-size: 16px;">
          DualDealz — ${escapeHtml(cDict.adminEmailHeader || cleanSubject)}
        </div>
        <div style="padding: 24px; line-height: 1.75; font-size: 14px;">
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 18px;">
            <tr>
              <td style="padding: 6px 0; color: #64748b; width: 130px;"><strong>${escapeHtml(pageDict.nameLabel)}:</strong></td>
              <td style="padding: 6px 0;">${escapeHtml(name)}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #64748b;"><strong>${escapeHtml(pageDict.phoneLabel)}:</strong></td>
              <td style="padding: 6px 0;">${escapeHtml(phoneCheck.e164)}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #64748b;"><strong>${escapeHtml(pageDict.emailLabel)}:</strong></td>
              <td style="padding: 6px 0;">${email ? escapeHtml(email) : '—'}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #64748b;"><strong>${escapeHtml(pageDict.subjectLabel)}:</strong></td>
              <td style="padding: 6px 0;">${escapeHtml(cleanSubject)}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #64748b;"><strong>Locale:</strong></td>
              <td style="padding: 6px 0;">${escapeHtml(locale.toUpperCase())}</td>
            </tr>
          </table>
          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px; color: #0f172a;">
            ${escapedMessage}
          </div>
        </div>
      </div>
    `

    const sentToTeam = await sendEmail({
      to: targetInbox,
      replyTo: email || undefined,
      senderName: 'DualDealz',
      subject: `${cDict.adminEmailSubjectPrefix} ${cleanSubject} — ${name}`,
      html: adminHtml,
    })

    if (!sentToTeam) {
      return {
        success: false,
        error: cDict.sendFailed,
      }
    }

    try {
      const supabase = await getSupabase()
      await supabase.from('notifications').insert({
        user_id: null,
        role: 'admin',
        title: `📩 ${cDict.adminNotifTitle}: ${cleanSubject}`,
        message: `${name} (${phoneCheck.e164})${email ? ` · ${email}` : ''}`,
        type: 'lead',
        link: '/admin/notifications',
        is_read: false,
      })
    } catch {}

    if (email) {
      const comma = dir === 'rtl' ? '،' : ','
      const visitorHtml = `
        <div dir="${dir}" style="font-family: Arial, sans-serif; max-width: 580px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 16px; overflow: hidden; background: #ffffff; color: #0a1122;">
          <div style="background: #0a1122; padding: 18px 24px; color: #ffffff; font-weight: bold; font-size: 16px;">
            DualDealz
          </div>
          <div style="padding: 24px; line-height: 1.8; font-size: 14px;">
            <h2 style="margin-top: 0; color: #007a5a; font-size: 18px;">
              ${escapeHtml(cDict.autoReplyGreeting)} ${escapeHtml(name)}${comma}
            </h2>
            <p>${escapeHtml(cDict.autoReplyBody)}</p>
            <div style="margin: 16px 0; padding: 14px 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px;">
              <p style="margin: 0 0 6px 0; font-size: 12px; color: #64748b;">
                <strong>${escapeHtml(cDict.autoReplySummaryLabel)}:</strong> ${escapeHtml(cleanSubject)}
              </p>
              <p style="margin: 0; color: #0f172a;">${escapedMessage}</p>
            </div>
            <p style="margin-top: 16px; font-size: 13px; color: #475569;">
              ${escapeHtml(cDict.autoReplyFooter)}
            </p>
          </div>
        </div>
      `

      sendEmail({
        to: email,
        replyTo: targetInbox,
        senderName: 'DualDealz',
        subject: cDict.autoReplySubject,
        html: visitorHtml,
      }).catch(() => {})
    }

    return {
      success: true,
      message: pageDict.sentSuccessMsg,
    }
  } catch (err) {
    console.error('submitContactFormAction error:', err)
    return {
      success: false,
      error: cDict.sendFailed,
    }
  }
}