import { NextResponse, type NextRequest } from 'next/server'
import { getSupabase, getVerifiedSellerSession } from '@/lib/utils/form-helpers'
import { verifyMagicTokenAction } from '@/actions/submit-forms'

const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

function safeUuidParam(raw: string | null): string {
  const clean = String(raw || '').trim()
  return UUID_REGEX.test(clean) ? clean : ''
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const type = searchParams.get('type') || ''
  const token = searchParams.get('token') || ''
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
    if (type === 'email' && token) {
      const verified = await verifyMagicTokenAction(token)
      if (verified.valid && verified.userId) {
        return NextResponse.redirect(new URL(safeNext, request.url))
      }
      return NextResponse.redirect(new URL('/login', request.url))
    }

    const supabase = await getSupabase()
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