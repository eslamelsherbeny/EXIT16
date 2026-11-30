import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import {
  getSecret,
  getSupabase,
  getVerifiedSellerSession,
  upsertUserVerificationMeta,
} from '@/lib/form-action-helpers'
import { verifyMagicTokenAction } from '@/actions/submit-forms'

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

function safeUuidParam(raw: string | null): string {
  const clean = String(raw || '').trim()
  return UUID_REGEX.test(clean) ? clean : ''
}

// منع ثغرة CSRF على طلب GET: لا يتم توثيق الهاتف تلقائياً إلا بتوقيع HMAC صالح من السيرفر
function verifyStaffActionSig(params: {
  sig: string | null
  userId: string
  unitId: string
  offerId: string
  leadId: string
}): boolean {
  const sig = String(params.sig || '').trim()
  if (!sig || sig.length !== 32) return false
  const payload = `verify_contact:${params.userId}:${params.unitId}:${params.offerId}:${params.leadId}`
  const expected = createHmac('sha256', getSecret())
    .update(payload)
    .digest('hex')
    .slice(0, 32)
  if (sig.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expected, 'utf8'))
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const type = searchParams.get('type') || 'phone'
  const token = searchParams.get('token') || ''
  const sig = searchParams.get('sig')
  const targetUserId = safeUuidParam(
    searchParams.get('u') || searchParams.get('userId')
  )
  const unitId = safeUuidParam(searchParams.get('unitId'))
  const offerId = safeUuidParam(searchParams.get('offerId'))
  const leadId = safeUuidParam(searchParams.get('leadId'))
  const nextUrl = searchParams.get('next') || '/account'

  const safeNext =
    nextUrl.startsWith('/') &&
    !nextUrl.startsWith('//') &&
    !nextUrl.startsWith('/\\') &&
    !nextUrl.startsWith('/admin')
      ? nextUrl
      : '/account'

  try {
    const supabase = await getSupabase()

    if (type === 'email' && token) {
      const verified = await verifyMagicTokenAction(token)
      if (verified.valid && verified.userId) {
        return NextResponse.redirect(new URL(safeNext, request.url))
      }
      return NextResponse.redirect(new URL('/login', request.url))
    }

    const sessionUser = await getVerifiedSellerSession(supabase)
    const role = String(sessionUser?.role || 'user')
      .trim()
      .toLowerCase()
    const isStaff =
      Boolean(sessionUser) &&
      (role === 'owner' ||
        role === 'admin' ||
        role === 'moderator' ||
        role === 'sales')

    if (isStaff) {
      const hasValidSig = verifyStaffActionSig({
        sig,
        userId: targetUserId,
        unitId,
        offerId,
        leadId,
      })

      // لا يتم تنفيذ أي تعديل في قاعدة البيانات على GET إلا عند وجود توقيع صالح
      if (hasValidSig) {
        let resolvedUserId = targetUserId

        if (unitId) {
          const { data: unit } = await supabase
            .from('sell_requests')
            .select('user_id, documents')
            .eq('id', unitId)
            .maybeSingle()

          if (!resolvedUserId && unit?.user_id) {
            resolvedUserId = String(unit.user_id)
          }
          if (unit) {
            const docs =
              unit.documents && typeof unit.documents === 'object'
                ? { ...unit.documents }
                : {}
            docs.__unit_meta = {
              ...(docs.__unit_meta || {}),
              phone_verified: true,
            }
            await supabase
              .from('sell_requests')
              .update({ documents: docs })
              .eq('id', unitId)
          }
        }

        if (offerId && !resolvedUserId) {
          const { data: offer } = await supabase
            .from('property_offers')
            .select('buyer_user_id')
            .eq('id', offerId)
            .maybeSingle()
          if (offer?.buyer_user_id) {
            resolvedUserId = String(offer.buyer_user_id)
          }
        }

        if (leadId && !resolvedUserId) {
          const { data: lead } = await supabase
            .from('buy_requests')
            .select('user_id')
            .eq('id', leadId)
            .maybeSingle()
          if (lead?.user_id) {
            resolvedUserId = String(lead.user_id)
          }
        }

        if (resolvedUserId) {
          const { data: targetUser } = await supabase
            .from('users')
            .select('id, otp_code')
            .eq('id', resolvedUserId)
            .maybeSingle()

          if (targetUser) {
            const currentOtp = String(targetUser.otp_code || '').trim()
            const nextOtp = currentOtp.includes('PHONE_OK')
              ? currentOtp
              : currentOtp
                ? `PHONE_OK|${currentOtp}`
                : 'PHONE_OK'

            const { error: err1 } = await supabase
              .from('users')
              .update({ phone_verified: true, otp_code: nextOtp })
              .eq('id', resolvedUserId)

            if (err1) {
              await supabase
                .from('users')
                .update({ otp_code: nextOtp })
                .eq('id', resolvedUserId)
            }
          }

          await upsertUserVerificationMeta(supabase, resolvedUserId, {
            phoneVerified: true,
          })
        }
      }

      if (offerId) {
        return NextResponse.redirect(
          new URL(
            `/admin/deals?offerId=${encodeURIComponent(offerId)}`,
            request.url
          )
        )
      }
      if (unitId) {
        return NextResponse.redirect(
          new URL(
            `/admin/properties?unitId=${encodeURIComponent(unitId)}`,
            request.url
          )
        )
      }
      if (leadId) {
        return NextResponse.redirect(
          new URL(
            `/admin/leads?leadId=${encodeURIComponent(leadId)}`,
            request.url
          )
        )
      }
      return NextResponse.redirect(new URL('/admin', request.url))
    }

    if (unitId && !sessionUser) {
      return NextResponse.redirect(
        new URL(`/opportunities/${encodeURIComponent(unitId)}`, request.url)
      )
    }
    return NextResponse.redirect(new URL(safeNext, request.url))
  } catch {
    return NextResponse.redirect(new URL('/account', request.url))
  }
}