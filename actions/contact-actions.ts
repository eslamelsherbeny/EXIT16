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

const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || 'https://dualdealz.com'
).replace(/\/$/, '')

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

function cleanFieldLabel(raw: unknown): string {
  return String(raw || '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function buildBrandedEmailHeader(subtitle: string, dir: 'rtl' | 'ltr'): string {
  const align = dir === 'rtl' ? 'right' : 'left'
  const iconPadding =
    dir === 'rtl' ? 'padding-left: 12px;' : 'padding-right: 12px;'

  return `
    <div style="background: #0a1122; padding: 20px 24px; border-bottom: 3px solid #f2a516;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}">
        <tr>
          <td style="vertical-align: middle; text-align: ${align};">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" dir="ltr" style="display: inline-table; vertical-align: middle;">
              <tr>
                <td style="vertical-align: middle; ${iconPadding}">
                  <img
                    src="${SITE_URL}/brand/dualdealz-icon-512.png"
                    alt="DualDealz"
                    width="38"
                    height="38"
                    style="display: block; width: 38px; height: 38px; border-radius: 50%;"
                  />
                </td>
                <td style="vertical-align: middle; text-align: left;">
                  <div style="font-size: 20px; font-weight: 800; letter-spacing: -0.3px; line-height: 1.1; color: #ffffff;">
                    Dual<span style="color: #f2a516;">Dealz</span>
                  </div>
                  <div style="font-size: 9px; font-weight: 700; letter-spacing: 1.8px; color: #94a3b8; margin-top: 2px;">
                    ZERO OVERPRICE
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        ${
          subtitle
            ? `<tr>
                <td style="padding-top: 12px; text-align: ${align}; font-size: 13px; font-weight: 600; color: #cbd5e1;">
                  ${escapeHtml(subtitle)}
                </td>
              </tr>`
            : ''
        }
      </table>
    </div>
  `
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

    const siteWhatsapp = String(
      siteSettings?.whatsappNumber || dict.footer?.phone || ''
    ).trim()
    const siteWaDigits = siteWhatsapp.replace(/\D/g, '')
    const senderWaDigits = phoneCheck.e164.replace(/\D/g, '')

    const align = dir === 'rtl' ? 'right' : 'left'
    const fontFamily =
      dir === 'rtl'
        ? "'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif"
        : "'Segoe UI', Arial, Helvetica, sans-serif"

    const nameLbl = cleanFieldLabel(pageDict.nameLabel)
    const phoneLbl = cleanFieldLabel(pageDict.phoneLabel)
    const emailLbl = cleanFieldLabel(pageDict.emailLabel)
    const subjectLbl = cleanFieldLabel(pageDict.subjectLabel)
    const escapedMessage = escapeHtml(message).replace(/\n/g, '<br />')

    const adminHtml = `
      <div dir="${dir}" style="background-color: #f4f6fb; padding: 24px 12px; font-family: ${fontFamily}; color: #0f1d40;">
        <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 18px rgba(15, 29, 64, 0.06);">
          ${buildBrandedEmailHeader(cDict.adminEmailHeader || cleanSubject, dir)}

          <div style="padding: 24px; text-align: ${align}; font-size: 14px; line-height: 1.75;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="border-collapse: collapse; margin-bottom: 18px; border: 1px solid #edf2f7; border-radius: 12px;">
              <tr>
                <td style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 700; width: 34%; vertical-align: top; text-align: ${align};">
                  ${escapeHtml(nameLbl)}
                </td>
                <td style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; color: #0f1d40; font-weight: 700; vertical-align: top; text-align: ${align};">
                  ${escapeHtml(name)}
                </td>
              </tr>
              <tr>
                <td style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 700; vertical-align: top; text-align: ${align};">
                  ${escapeHtml(phoneLbl)}
                </td>
                <td style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; vertical-align: top; text-align: ${align};">
                  <a href="https://wa.me/${senderWaDigits}" style="color: #007a5a; font-weight: 700; text-decoration: none; direction: ltr; unicode-bidi: embed;">
                    ${escapeHtml(phoneCheck.e164)}
                  </a>
                </td>
              </tr>
              ${
                email
                  ? `<tr>
                      <td style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; color: #64748b; font-weight: 700; vertical-align: top; text-align: ${align};">
                        ${escapeHtml(emailLbl)}
                      </td>
                      <td style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; vertical-align: top; text-align: ${align};">
                        <a href="mailto:${escapeHtml(email)}" style="color: #2563eb; text-decoration: none; direction: ltr; unicode-bidi: embed;">
                          ${escapeHtml(email)}
                        </a>
                      </td>
                    </tr>`
                  : ''
              }
              <tr>
                <td style="padding: 10px 14px; color: #64748b; font-weight: 700; vertical-align: top; text-align: ${align};">
                  ${escapeHtml(subjectLbl)}
                </td>
                <td style="padding: 10px 14px; color: #0f1d40; font-weight: 600; vertical-align: top; text-align: ${align};">
                  ${escapeHtml(cleanSubject)}
                </td>
              </tr>
            </table>

            <div style="margin-bottom: 8px; font-size: 12px; font-weight: 700; color: #64748b; text-align: ${align};">
              ${escapeHtml(cDict.emailMessageBoxLabel)}
            </div>
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; color: #0f172a; font-size: 14px; line-height: 1.85; text-align: ${align};">
              ${escapedMessage}
            </div>

            <div style="margin-top: 20px; text-align: ${align};">
              <a
                href="https://wa.me/${senderWaDigits}"
                style="display: inline-block; background: #007a5a; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 700; padding: 10px 18px; border-radius: 10px;"
              >
                ${escapeHtml(cDict.emailWhatsappBtn)}
              </a>
            </div>
          </div>

          <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 14px 24px; font-size: 12px; color: #64748b; text-align: ${align};">
            ${escapeHtml(cDict.emailReplyHint)}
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
      const headerLine = `${name} · ${phoneCheck.e164}${email ? ` · ${email}` : ''}`
      const storedMsg = `${headerLine}\n\n${message.slice(0, 1500)}`

      await supabase.from('notifications').insert({
        user_id: null,
        role: 'admin',
        title: `📩 ${cDict.adminNotifTitle}: ${cleanSubject}`,
        message: storedMsg,
        type: 'lead',
        link: '/admin/notifications',
        is_read: false,
      })
    } catch {}

    if (email) {
      const rawGreeting = String(cDict.autoReplyGreeting || '').trim()
      const greetingLine =
        locale === 'ru' || locale === 'ka'
          ? `${rawGreeting.replace(/,+\s*$/, '')}, ${name}!`
          : `${rawGreeting.replace(/[,،]+\s*$/, '')} ${name}${dir === 'rtl' ? '،' : ','}`

      const visitorHtml = `
        <div dir="${dir}" style="background-color: #f4f6fb; padding: 24px 12px; font-family: ${fontFamily}; color: #0f1d40;">
          <div style="max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 18px rgba(15, 29, 64, 0.06);">
            ${buildBrandedEmailHeader('', dir)}

            <div style="padding: 26px 24px; text-align: ${align}; font-size: 14px; line-height: 1.85;">
              <h2 style="margin: 0 0 12px 0; color: #007a5a; font-size: 19px; font-weight: 800; text-align: ${align};">
                ${escapeHtml(greetingLine)}
              </h2>
              <p style="margin: 0 0 18px 0; color: #334155; text-align: ${align};">
                ${escapeHtml(cDict.autoReplyBody)}
              </p>

              <div style="margin: 18px 0; padding: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; text-align: ${align};">
                <p style="margin: 0 0 8px 0; font-size: 12px; color: #64748b;">
                  <strong>${escapeHtml(cDict.autoReplySummaryLabel || subjectLbl)}:</strong> ${escapeHtml(cleanSubject)}
                </p>
                <div style="margin: 0; color: #0f172a; font-size: 14px; line-height: 1.8;">
                  ${escapedMessage}
                </div>
              </div>

              <p style="margin: 18px 0 0 0; font-size: 13px; color: #475569; text-align: ${align};">
                ${escapeHtml(cDict.autoReplyFooter)}
              </p>

              ${
                siteWaDigits
                  ? `<div style="margin-top: 20px; text-align: ${align};">
                      <a
                        href="https://wa.me/${siteWaDigits}"
                        style="display: inline-block; background: #007a5a; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 700; padding: 10px 18px; border-radius: 10px;"
                      >
                        ${escapeHtml(cDict.emailWhatsappBtn)}
                      </a>
                    </div>`
                  : ''
              }
            </div>

            <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 14px 24px; font-size: 11.5px; color: #64748b; text-align: ${align};">
              <div>${escapeHtml(cDict.emailRightsText)}</div>
              <div style="margin-top: 4px; direction: ltr; unicode-bidi: embed;">
                <a href="${SITE_URL}" style="color: #007a5a; text-decoration: none; font-weight: 700;">dualdealz.com</a>
                &nbsp;·&nbsp;
                <a href="mailto:${escapeHtml(targetInbox)}" style="color: #64748b; text-decoration: none;">${escapeHtml(targetInbox)}</a>
              </div>
            </div>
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