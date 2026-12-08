'use server'

import crypto from 'crypto'
import { cookies, headers } from 'next/headers'
import { sendEmail } from '@/lib/services/mail'
import { getServerI18n } from '@/lib/i18n/server-dictionary'
import { validateInternationalE164Phone } from '@/lib/utils/phone-validation'
import {
  extractUserIdFromCookie,
  parseAndVerifySessionCookie,
} from '@/lib/auth/session'
import {
  formatPrimaryPhone,
  getSupabase,
  normalizeEmail,
  sanitizeText,
  verifyTurnstileOnServer,
} from '@/lib/auth/admin-auth'

const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || 'https://dualdealz.com'
).replace(/\/$/, '')

const SAFE_EMAIL_REGEX = /^[^\s@%*]+@[^\s@%*]+\.[^\s@%*]+$/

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

// تنظيف النصوص ذات السطر الواحد لمنع Email Header Injection عبر محارف CRLF
function sanitizeSingleLineHeader(val: unknown, maxLen = 140): string {
  return sanitizeText(val, maxLen)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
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

function generateReviewRefCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.randomBytes(5)
  let code = ''
  for (let i = 0; i < 5; i++) {
    code += chars[bytes[i] % chars.length]
  }
  return `DD-R${code}`
}

function buildBrandedEmailHeader(subtitle: string, dir: 'rtl' | 'ltr'): string {
  const align = dir === 'rtl' ? 'right' : 'left'

  return `
    <div style="background-color: #0a1122; padding: 18px 20px; border-bottom: 3px solid #f2a516; text-align: ${align};">
      <div dir="ltr" style="display: inline-block; text-align: ${align};">
        <div style="font-size: 21px; font-weight: 800; letter-spacing: -0.3px; line-height: 1.15; color: #ffffff;">
          Dual<span style="color: #f2a516;">Dealz</span>
        </div>
        <div style="font-size: 9px; font-weight: 700; letter-spacing: 1.8px; color: #94a3b8; margin-top: 3px;">
          ZERO OVERPRICE
        </div>
      </div>
      ${
        subtitle
          ? `<div style="margin-top: 10px; font-size: 12.5px; font-weight: 600; color: #cbd5e1; text-align: ${align}; word-break: break-word;">
              ${escapeHtml(subtitle)}
            </div>`
          : ''
      }
    </div>
  `
}

function buildStackedField(
  label: string,
  valueHtml: string,
  align: 'right' | 'left',
  isLast = false
): string {
  return `
    <div style="padding: 9px 0; ${isLast ? '' : 'border-bottom: 1px solid #f1f5f9;'} text-align: ${align};">
      <div style="font-size: 11px; font-weight: 700; color: #64748b; margin-bottom: 3px;">
        ${escapeHtml(label)}
      </div>
      <div style="font-size: 13.5px; font-weight: 700; color: #0f1d40; word-break: break-word; overflow-wrap: anywhere;">
        ${valueHtml}
      </div>
    </div>
  `
}

function resolveSupportInbox(siteSettings?: Record<string, any>): string {
  const supportInbox = String(
    siteSettings?.supportEmail || 'info@dualdealz.com'
  )
    .trim()
    .toLowerCase()
  return supportInbox &&
    !supportInbox.includes('aqarexit') &&
    supportInbox.includes('@')
    ? supportInbox
    : 'info@dualdealz.com'
}

function buildGreetingLine(
  rawGreeting: string,
  name: string,
  locale: string,
  dir: 'rtl' | 'ltr'
): string {
  const cleaned = String(rawGreeting || '').trim()
  if (locale === 'ru' || locale === 'ka') {
    return `${cleaned.replace(/,+\s*$/, '')}, ${name}!`
  }
  return `${cleaned.replace(/[,،]+\s*$/, '')} ${name}${dir === 'rtl' ? '،' : ','}`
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
      .select('id, name, email, phone, status, password_hash')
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
      name: String(user.name || '').trim(),
      email: String(user.email || '').trim(),
      phone: String(user.phone || '').trim(),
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

    const name = sanitizeSingleLineHeader(formData.get('name'), 120)
    const rawCountryCode = String(formData.get('countryCode') || '995')
      .replace(/\D/g, '')
      .slice(0, 4)
    const rawPhone = sanitizeSingleLineHeader(formData.get('phone'), 30)
    const email = normalizeEmail(String(formData.get('email') || ''))
    const subject = sanitizeSingleLineHeader(formData.get('subject'), 140)
    const message = sanitizeText(formData.get('message'), 4000)

    if (!name || name.length < 2) {
      return {
        success: false,
        error: cDict.invalidName,
      }
    }

    const hasPhoneInput = rawPhone.replace(/\D/g, '').length > 0

    if (!hasPhoneInput && !email) {
      return {
        success: false,
        error: cDict.contactMethodRequired,
      }
    }

    let validatedPhone = ''
    if (hasPhoneInput) {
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
      validatedPhone = phoneCheck.e164
    }

    if (email && !SAFE_EMAIL_REGEX.test(email)) {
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

    const cleanSubject = sanitizeSingleLineHeader(
      subject || (Array.isArray(pageDict.subjects) ? pageDict.subjects[0] : ''),
      140
    )
    const targetInbox = resolveSupportInbox(siteSettings)

    const siteWhatsapp = String(
      siteSettings?.whatsappNumber || dict.footer?.phone || ''
    ).trim()
    const siteWaDigits = siteWhatsapp.replace(/\D/g, '')
    const senderWaDigits = validatedPhone.replace(/\D/g, '')

    const align = dir === 'rtl' ? 'right' : 'left'
    const fontFamily =
      dir === 'rtl'
        ? "'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif"
        : "'Segoe UI', Arial, Helvetica, sans-serif"

    const nameLbl = cleanFieldLabel(pageDict.nameLabel)
    const phoneLbl = cleanFieldLabel(pageDict.phoneLabel)
    const emailLbl = cleanFieldLabel(pageDict.emailLabel)
    const subjectLbl = cleanFieldLabel(pageDict.subjectLabel)
    const messageLbl =
      cDict.emailMessageBoxLabel || cleanFieldLabel(pageDict.messageLabel)
    const escapedMessage = escapeHtml(message).replace(/\n/g, '<br />')

    const adminHtml = `
      <div dir="${dir}" style="background-color: #f4f6fb; padding: 12px 6px; font-family: ${fontFamily}; color: #0f1d40; width: 100%; box-sizing: border-box;">
        <div style="width: 100%; max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; box-sizing: border-box;">
          ${buildBrandedEmailHeader(cleanSubject, dir)}

          <div style="padding: 16px 18px; text-align: ${align}; box-sizing: border-box;">
            ${buildStackedField(nameLbl, escapeHtml(name), align)}
            ${
              validatedPhone
                ? buildStackedField(
                    phoneLbl,
                    `<a href="https://wa.me/${senderWaDigits}" style="color: #007a5a; text-decoration: none; direction: ltr; unicode-bidi: embed;">${escapeHtml(validatedPhone)}</a>`,
                    align
                  )
                : ''
            }
            ${
              email
                ? buildStackedField(
                    emailLbl,
                    `<a href="mailto:${escapeHtml(email)}" style="color: #2563eb; text-decoration: none; direction: ltr; unicode-bidi: embed; word-break: break-all;">${escapeHtml(email)}</a>`,
                    align
                  )
                : ''
            }
            ${buildStackedField(subjectLbl, escapeHtml(cleanSubject), align, true)}

            <div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid #f1f5f9;">
              ${
                messageLbl
                  ? `<div style="font-size: 11px; font-weight: 700; color: #64748b; margin-bottom: 6px; text-align: ${align};">
                      ${escapeHtml(messageLbl)}
                    </div>`
                  : ''
              }
              <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; color: #0f172a; font-size: 13.5px; line-height: 1.8; text-align: ${align}; word-break: break-word; overflow-wrap: anywhere;">
                ${escapedMessage}
              </div>
            </div>
          </div>
        </div>
      </div>
    `

    const sentToTeam = await sendEmail({
      to: targetInbox,
      replyTo: email || undefined,
      senderName: 'DualDealz',
      subject: `DualDealz — ${cleanSubject} (${name})`,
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
      const headerLine = [name, validatedPhone, email]
        .filter(Boolean)
        .join(' · ')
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
      const greetingLine = buildGreetingLine(
        cDict.autoReplyGreeting,
        name,
        locale,
        dir
      )
      const whatsappBtnText =
        cDict.emailWhatsappBtn || cleanFieldLabel(pageDict.whatsappTitle)

      const visitorHtml = `
        <div dir="${dir}" style="background-color: #f4f6fb; padding: 12px 6px; font-family: ${fontFamily}; color: #0f1d40; width: 100%; box-sizing: border-box;">
          <div style="width: 100%; max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; box-sizing: border-box;">
            ${buildBrandedEmailHeader('', dir)}

            <div style="padding: 18px 18px; text-align: ${align}; font-size: 13.5px; line-height: 1.8; box-sizing: border-box;">
              <h2 style="margin: 0 0 10px 0; color: #007a5a; font-size: 17px; font-weight: 800; text-align: ${align}; word-break: break-word;">
                ${escapeHtml(greetingLine)}
              </h2>
              <p style="margin: 0 0 14px 0; color: #334155; text-align: ${align}; word-break: break-word;">
                ${escapeHtml(cDict.autoReplyBody)}
              </p>

              <div style="margin: 14px 0; padding: 12px 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; text-align: ${align}; word-break: break-word; overflow-wrap: anywhere;">
                <p style="margin: 0 0 6px 0; font-size: 11.5px; color: #64748b;">
                  <strong>${escapeHtml(cDict.autoReplySummaryLabel || subjectLbl)}:</strong> ${escapeHtml(cleanSubject)}
                </p>
                <div style="margin: 0; color: #0f172a; font-size: 13.5px; line-height: 1.8;">
                  ${escapedMessage}
                </div>
              </div>

              <p style="margin: 14px 0 0 0; font-size: 12.5px; color: #475569; text-align: ${align}; word-break: break-word;">
                ${escapeHtml(cDict.autoReplyFooter)}
              </p>

              ${
                siteWaDigits && whatsappBtnText
                  ? `<div style="margin-top: 16px; text-align: ${align};">
                      <a
                        href="https://wa.me/${siteWaDigits}"
                        style="display: inline-block; background: #007a5a; color: #ffffff; text-decoration: none; font-size: 12.5px; font-weight: 700; padding: 10px 18px; border-radius: 8px;"
                      >
                        ${escapeHtml(whatsappBtnText)}
                      </a>
                    </div>`
                  : ''
              }
            </div>

            <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 12px 18px; font-size: 11px; color: #64748b; text-align: ${align}; word-break: break-word;">
              ${
                cDict.emailRightsText
                  ? `<div>${escapeHtml(cDict.emailRightsText)}</div>`
                  : ''
              }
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

export type ContractReviewResult = {
  success: boolean
  refCode?: string
  error?: string
  message?: string
}

export async function submitContractReviewAction(
  formData: FormData
): Promise<ContractReviewResult> {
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

    const name = sanitizeSingleLineHeader(formData.get('name'), 120)
    const rawCountryCode = String(formData.get('countryCode') || '995')
      .replace(/\D/g, '')
      .slice(0, 4)
    const rawPhone = sanitizeSingleLineHeader(formData.get('phone'), 30)
    const email = normalizeEmail(String(formData.get('email') || ''))
    const developer = sanitizeSingleLineHeader(formData.get('developer'), 120)
    const project = sanitizeSingleLineHeader(formData.get('project'), 140)
    const notes = sanitizeText(formData.get('notes'), 2000)

    const contractPrice = Math.min(
      100_000_000,
      Math.max(0, Math.round(Number(formData.get('contractPrice')) || 0))
    )
    const paidAmount = Math.min(
      100_000_000,
      Math.max(0, Math.round(Number(formData.get('paidAmount')) || 0))
    )
    const monthsPaid = Math.min(
      600,
      Math.max(1, Math.round(Number(formData.get('monthsPaid')) || 12))
    )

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

    if (email && !SAFE_EMAIL_REGEX.test(email)) {
      return {
        success: false,
        error: cDict.invalidEmail,
      }
    }

    const refCode = generateReviewRefCode()
    const targetInbox = resolveSupportInbox(siteSettings)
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
    const contractStr = `$${contractPrice.toLocaleString('en-US')}`
    const paidStr = `$${paidAmount.toLocaleString('en-US')}`
    const monthsStr = `${monthsPaid} ${cDict.reviewMonthsUnit || ''}`.trim()

    const adminHtml = `
      <div dir="${dir}" style="background-color: #f4f6fb; padding: 12px 6px; font-family: ${fontFamily}; color: #0f1d40; width: 100%; box-sizing: border-box;">
        <div style="width: 100%; max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; box-sizing: border-box;">
          ${buildBrandedEmailHeader(`${cDict.reviewAdminSubjectPrefix} · ${refCode}`, dir)}

          <div style="padding: 16px 18px; text-align: ${align}; box-sizing: border-box;">
            ${buildStackedField(nameLbl, escapeHtml(name), align)}
            ${buildStackedField(
              phoneLbl,
              `<a href="https://wa.me/${senderWaDigits}" style="color: #007a5a; text-decoration: none; direction: ltr; unicode-bidi: embed;">${escapeHtml(phoneCheck.e164)}</a>`,
              align
            )}
            ${
              email
                ? buildStackedField(
                    emailLbl,
                    `<a href="mailto:${escapeHtml(email)}" style="color: #2563eb; text-decoration: none; direction: ltr; unicode-bidi: embed; word-break: break-all;">${escapeHtml(email)}</a>`,
                    align
                  )
                : ''
            }
            ${
              developer
                ? buildStackedField(
                    cDict.reviewDeveloperLabel,
                    escapeHtml(developer),
                    align
                  )
                : ''
            }
            ${
              project
                ? buildStackedField(
                    cDict.reviewProjectLabel,
                    escapeHtml(project),
                    align
                  )
                : ''
            }
            ${buildStackedField(
              cDict.reviewContractPriceLabel,
              `<span dir="ltr" style="unicode-bidi: embed;">${escapeHtml(contractStr)}</span>`,
              align
            )}
            ${buildStackedField(
              cDict.reviewPaidAmountLabel,
              `<span dir="ltr" style="unicode-bidi: embed; color: #007a5a;">${escapeHtml(paidStr)}</span>`,
              align
            )}
            ${buildStackedField(
              cDict.reviewMonthsPaidLabel,
              escapeHtml(monthsStr),
              align,
              !notes
            )}
            ${
              notes
                ? `<div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid #f1f5f9;">
                    <div style="font-size: 11px; font-weight: 700; color: #64748b; margin-bottom: 6px; text-align: ${align};">
                      ${escapeHtml(cDict.emailMessageBoxLabel)}
                    </div>
                    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; color: #0f172a; font-size: 13.5px; line-height: 1.8; text-align: ${align}; word-break: break-word; overflow-wrap: anywhere;">
                      ${escapeHtml(notes).replace(/\n/g, '<br />')}
                    </div>
                  </div>`
                : ''
            }
          </div>
        </div>
      </div>
    `

    const sentToTeam = await sendEmail({
      to: targetInbox,
      replyTo: email || undefined,
      senderName: 'DualDealz',
      subject: `DualDealz — ${cDict.reviewAdminSubjectPrefix} (${refCode}) — ${name}`,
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
      const detailLines = [
        `${cDict.reviewAutoReplyRefLabel}: ${refCode}`,
        `${cDict.reviewContractPriceLabel}: ${contractStr}`,
        `${cDict.reviewPaidAmountLabel}: ${paidStr}`,
        `${cDict.reviewMonthsPaidLabel}: ${monthsStr}`,
        developer ? `${cDict.reviewDeveloperLabel}: ${developer}` : '',
        project ? `${cDict.reviewProjectLabel}: ${project}` : '',
        notes ? `${cDict.emailMessageBoxLabel}: ${notes}` : '',
      ].filter(Boolean)

      await supabase.from('notifications').insert({
        user_id: null,
        role: 'admin',
        title: `📩 ${cDict.reviewNotifTitle} (${refCode})`,
        message: `${headerLine}\n\n${detailLines.join('\n').slice(0, 1500)}`,
        type: 'lead',
        link: '/admin/notifications',
        is_read: false,
      })
    } catch {}

    if (email) {
      const greetingLine = buildGreetingLine(
        cDict.autoReplyGreeting,
        name,
        locale,
        dir
      )
      const subjectLine = String(
        cDict.reviewAutoReplySubject || cDict.autoReplySubject || ''
      ).replace('{ref}', refCode)
      const whatsappBtnText =
        cDict.emailWhatsappBtn || cleanFieldLabel(pageDict.whatsappTitle)

      const visitorHtml = `
        <div dir="${dir}" style="background-color: #f4f6fb; padding: 12px 6px; font-family: ${fontFamily}; color: #0f1d40; width: 100%; box-sizing: border-box;">
          <div style="width: 100%; max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; box-sizing: border-box;">
            ${buildBrandedEmailHeader('', dir)}

            <div style="padding: 20px 18px; text-align: ${align}; font-size: 13.5px; line-height: 1.85; box-sizing: border-box;">
              <p style="margin: 0 0 12px 0; font-size: 16px; font-weight: 800; color: #0f1d40; text-align: ${align};">
                ${escapeHtml(greetingLine)}
              </p>

              <p style="margin: 0 0 12px 0; color: #334155; text-align: ${align};">
                ${escapeHtml(cDict.reviewAutoReplyIntro)}
              </p>

              <p style="margin: 0 0 14px 0; font-size: 13px; color: #0f1d40; text-align: ${align};">
                <strong>${escapeHtml(cDict.reviewAutoReplyRefLabel)}:</strong>
                <span dir="ltr" style="display: inline-block; font-family: monospace; font-weight: 800; color: #007a5a; padding: 2px 8px; background: #eaf8f2; border-radius: 6px;">${escapeHtml(refCode)}</span>
              </p>

              <div style="margin: 14px 0; padding: 12px 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; text-align: ${align};">
                <div style="font-size: 11.5px; font-weight: 700; color: #64748b; margin-bottom: 8px;">
                  ${escapeHtml(cDict.reviewContractSummaryTitle)}
                </div>
                <div style="font-size: 13px; color: #0f1d40; line-height: 1.8;">
                  <div>${escapeHtml(cDict.reviewContractPriceLabel)}: <strong dir="ltr" style="unicode-bidi: embed;">${escapeHtml(contractStr)}</strong></div>
                  <div>${escapeHtml(cDict.reviewPaidAmountLabel)}: <strong dir="ltr" style="unicode-bidi: embed; color: #007a5a;">${escapeHtml(paidStr)}</strong></div>
                  <div>${escapeHtml(cDict.reviewMonthsPaidLabel)}: <strong>${escapeHtml(monthsStr)}</strong></div>
                  ${developer ? `<div>${escapeHtml(cDict.reviewDeveloperLabel)}: <strong>${escapeHtml(developer)}</strong></div>` : ''}
                  ${project ? `<div>${escapeHtml(cDict.reviewProjectLabel)}: <strong>${escapeHtml(project)}</strong></div>` : ''}
                </div>
              </div>

              <p style="margin: 14px 0 0 0; color: #334155; text-align: ${align};">
                ${escapeHtml(cDict.reviewAutoReplyNextStep)}
              </p>

              ${
                siteWaDigits
                  ? `<p style="margin: 14px 0 10px 0; font-size: 13px; color: #475569; text-align: ${align};">
                      ${escapeHtml(cDict.reviewAutoReplyWaPrompt)}
                    </p>
                    <div style="text-align: ${align};">
                      <a
                        href="https://wa.me/${siteWaDigits}"
                        style="display: inline-block; background: #007a5a; color: #ffffff; text-decoration: none; font-size: 12.5px; font-weight: 700; padding: 10px 18px; border-radius: 8px;"
                      >
                        ${escapeHtml(whatsappBtnText)}
                      </a>
                    </div>`
                  : ''
              }

              <p style="margin: 18px 0 0 0; font-size: 11.5px; color: #64748b; text-align: ${align};">
                ${escapeHtml(cDict.reviewAutoReplySafetyNote)}
              </p>
            </div>

            <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 12px 18px; font-size: 11px; color: #64748b; text-align: ${align}; word-break: break-word;">
              ${
                cDict.emailRightsText
                  ? `<div>${escapeHtml(cDict.emailRightsText)}</div>`
                  : ''
              }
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
        subject: subjectLine,
        html: visitorHtml,
      }).catch(() => {})
    }

    return {
      success: true,
      refCode,
      message: cDict.reviewSuccessMsg,
    }
  } catch (err) {
    console.error('submitContractReviewAction error:', err)
    return {
      success: false,
      error: cDict.sendFailed,
    }
  }
}