import { NextResponse, type NextRequest } from 'next/server'
import { getSupabase, getVerifiedSellerSession } from '@/lib/utils/form-helpers'
import { verifyMagicTokenAction } from '@/actions/submit-forms'

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

function safeUuidParam(raw: string | null): string {
  const clean = String(raw || '').trim()
  return UUID_REGEX.test(clean) ? clean : ''
}

function redirectNoStore(target: URL) {
  const res = NextResponse.redirect(target, 307)
  res.headers.set('Cache-Control', 'private, no-store, max-age=0')
  res.headers.set('X-Robots-Tag', 'noindex, nofollow')
  return res
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const type = searchParams.get('type') || ''
  const token = searchParams.get('token') || ''
  const unitId = safeUuidParam(searchParams.get('unitId'))
  const offerId = safeUuidParam(searchParams.get('offerId'))
  const leadId = safeUuidParam(searchParams.get('leadId'))
  const nextUrl = String(searchParams.get('next') || '/account').trim()

  const safeNext =
    nextUrl.startsWith('/') &&
    !nextUrl.startsWith('//') &&
    !nextUrl.startsWith('/\\') &&
    !nextUrl.toLowerCase().startsWith('/admin')
      ? nextUrl
      : '/account'

  try {
    if (type === 'email' && token) {
      const verified = await verifyMagicTokenAction(token)
      if (verified.valid && verified.userId) {
        return redirectNoStore(new URL(safeNext, request.url))
      }
      return redirectNoStore(new URL('/login', request.url))
    }

    const supabase = await getSupabase()
    const sessionUser = await getVerifiedSellerSession(supabase)
    const role = String(sessionUser?.role || 'user')
      .trim()
      .toLowerCase()
    const userStatus = String(sessionUser?.status || 'active')
      .trim()
      .toLowerCase()
    const isStaff =
      Boolean(sessionUser) &&
      userStatus !== 'deletion_pending' &&
      (role === 'owner' ||
        role === 'admin' ||
        role === 'moderator' ||
        role === 'sales')

    if (isStaff) {
      if (offerId) {
        const { data: offerRow } = await supabase
          .from('property_offers')
          .select('status')
          .eq('id', offerId)
          .maybeSingle()

        const isAcceptedDeal =
          String(offerRow?.status || '').trim().toLowerCase() === 'accepted'
        const targetPath = isAcceptedDeal ? '/admin/deals' : '/admin/offers'

        return redirectNoStore(
          new URL(
            `${targetPath}?offerId=${encodeURIComponent(offerId)}`,
            request.url
          )
        )
      }
      if (unitId) {
        return redirectNoStore(
          new URL(
            `/admin/properties?unitId=${encodeURIComponent(unitId)}`,
            request.url
          )
        )
      }
      if (leadId) {
        return redirectNoStore(
          new URL(
            `/admin/leads?leadId=${encodeURIComponent(leadId)}`,
            request.url
          )
        )
      }
      return redirectNoStore(new URL('/admin', request.url))
    }

    if (unitId && !sessionUser) {
      return redirectNoStore(
        new URL(`/opportunities/${encodeURIComponent(unitId)}`, request.url)
      )
    }
    return redirectNoStore(new URL(safeNext, request.url))
  } catch {
    return redirectNoStore(new URL('/account', request.url))
  }
}