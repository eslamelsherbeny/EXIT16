'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, Bell, CheckCheck, Loader2 } from 'lucide-react'
import {
  getUserNotificationsAction,
  markAllNotificationsAsReadAction,
  markNotificationAsReadAction,
} from '@/actions/notification-actions'
import { useTranslation } from '@/lib/i18n/provider'

type NotifItem = {
  id: string
  title: string
  message: string
  link?: string | null
  is_read: boolean
  created_at: string
}

const PAGE_BATCH = 20
const CLIENT_BELL_SEEN_COOKIE = 'client_bell_seen'

function saveClientBellSeenFromList(list: NotifItem[]) {
  if (typeof document === 'undefined' || list.length === 0) return
  let maxMs = 0
  for (const item of list) {
    const ts = new Date(item.created_at || 0).getTime()
    if (Number.isFinite(ts) && ts > maxMs) maxMs = ts
  }
  if (maxMs > 0) {
    const target = maxMs + 1
    document.cookie = `${CLIENT_BELL_SEEN_COOKIE}=${target}; path=/; max-age=31536000; SameSite=Lax`
    window.dispatchEvent(
      new CustomEvent('notifications-updated', {
        detail: { context: 'client', bellSeen: true, seenMs: target },
      })
    )
  }
}

export default function ClientNotificationsPage() {
  const router = useRouter()
  const { t: dict, locale, dir, isRtl } = useTranslation()
  const tCommon = dict.accountPages.common
  const nT = (dict.accountPages as Record<string, any>)?.notifications || {}

  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<NotifItem[]>([])
  const [visibleCount, setVisibleCount] = useState(PAGE_BATCH)
  const [isPending, startTransition] = useTransition()

  async function loadNotifications() {
    setLoading(true)
    const res = await getUserNotificationsAction('client', 100)
    const fetched = (res.notifications || []) as NotifItem[]
    setItems(fetched)
    setVisibleCount(PAGE_BATCH)
    setLoading(false)
    // عند فتح الصفحة نشيل الرقم الأحمر فوق الجرس فقط ونسيب الإشعارات غير المفتوحة بلونها الأزرق الفاتح
    saveClientBellSeenFromList(fetched)
  }

  useEffect(() => {
    loadNotifications()
  }, [locale])

  const unreadCount = useMemo(
    () => items.filter((item) => !item.is_read).length,
    [items]
  )

  const sortedItems = useMemo(() => {
    const unread = items.filter((item) => !item.is_read)
    const read = items.filter((item) => item.is_read)
    return [...unread, ...read]
  }, [items])

  const visibleItems = useMemo(
    () => sortedItems.slice(0, visibleCount),
    [sortedItems, visibleCount]
  )
  const hasMore = visibleCount < sortedItems.length

  const formatNotifDate = (iso: string) => {
    try {
      const date = new Date(iso)
      const localeTag =
        locale === 'ar'
          ? 'ar-EG'
          : locale === 'ru'
            ? 'ru-RU'
            : locale === 'ka'
              ? 'ka-GE'
              : 'en-US'
      return new Intl.DateTimeFormat(localeTag, {
        day: 'numeric',
        month: 'long',
        hour: 'numeric',
        minute: '2-digit',
      }).format(date)
    } catch {
      return iso
    }
  }

  const handleItemClick = async (notif: NotifItem) => {
    if (!notif.is_read) {
      setItems((prev) =>
        prev.map((x) => (x.id === notif.id ? { ...x, is_read: true } : x))
      )
      window.dispatchEvent(
        new CustomEvent('notifications-updated', {
          detail: { context: 'client', id: notif.id },
        })
      )
      try {
        await markNotificationAsReadAction(notif.id)
      } catch {}
    }
    if (notif.link) {
      router.push(notif.link)
    }
  }

  const handleMarkAllRead = () => {
    if (unreadCount === 0) return
    setItems((prev) => prev.map((x) => ({ ...x, is_read: true })))
    saveClientBellSeenFromList(items)
    window.dispatchEvent(
      new CustomEvent('notifications-updated', {
        detail: { context: 'client', markAllRead: true, unreadCount: 0 },
      })
    )
    startTransition(async () => {
      await markAllNotificationsAsReadAction('client')
    })
  }

  if (loading) {
    return (
      <main
        dir={dir}
        className="flex min-h-[70vh] items-center justify-center bg-[var(--brand-surface,#f5f6f8)]"
      >
        <div className="flex items-center gap-2 font-bold text-[#1877f2]">
          <Loader2 className="size-5 animate-spin" />
          <span>{nT.loading || tCommon.backShort}</span>
        </div>
      </main>
    )
  }

  return (
    <main
      dir={dir}
      className="min-h-screen bg-[var(--brand-surface,#f5f6f8)] py-8 pb-20 text-[var(--brand-navy,#0a1122)] sm:py-12"
    >
      <div className="mx-auto max-w-2xl px-4 sm:px-6">
        <div className="mb-5 flex items-center justify-between gap-3">
          <Link
            href="/account"
            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-extrabold text-[#0a1122] shadow-2xs transition hover:border-[#1877f2] hover:text-[#1877f2]"
          >
            {isRtl ? (
              <ArrowRight className="size-4" />
            ) : (
              <ArrowLeft className="size-4" />
            )}
            <span>{tCommon.backToAccount}</span>
          </Link>

          {unreadCount > 0 && (
            <button
              type="button"
              disabled={isPending}
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#e7f3ff] px-3.5 py-2 text-xs font-extrabold text-[#1877f2] transition hover:bg-[#1877f2] hover:text-white"
            >
              <CheckCheck className="size-4" />
              <span>{nT.markAllReadBtn}</span>
            </button>
          )}
        </div>

        <header className="mb-6 text-start">
          <h1 className="text-2xl font-black text-[#0a1122] sm:text-3xl">
            {nT.title} ({unreadCount})
          </h1>
          <p className="mt-1 text-xs text-gray-500 sm:text-sm">
            {nT.subtitle}
          </p>
        </header>

        {items.length === 0 ? (
          <div className="rounded-3xl border border-gray-200/90 bg-white p-12 text-center shadow-2xs">
            <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-[#e7f3ff] text-[#1877f2]">
              <Bell className="size-6" />
            </div>
            <p className="text-base font-extrabold text-[#0a1122]">
              {nT.emptyTitle}
            </p>
            <p className="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-gray-500">
              {nT.emptySubtitle}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 overflow-hidden rounded-[22px] border border-gray-200/90 bg-white shadow-xs">
            {visibleItems.map((item) => {
              const isUnread = !item.is_read
              return (
                <div
                  key={item.id}
                  onClick={() => handleItemClick(item)}
                  className={`cursor-pointer p-4 text-start transition sm:p-5 ${
                    isUnread
                      ? 'bg-[#e7f3ff] hover:bg-[#dcebff]'
                      : 'bg-white hover:bg-gray-50/80'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {isUnread && (
                      <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-[#1877f2]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <h3
                        className={`text-sm leading-snug text-[#0a1122] sm:text-base ${
                          isUnread ? 'font-black' : 'font-bold text-gray-700'
                        }`}
                      >
                        {item.title}
                      </h3>
                      <p
                        className={`mt-1.5 text-xs leading-relaxed sm:text-sm ${
                          isUnread
                            ? 'font-semibold text-gray-700'
                            : 'text-gray-500'
                        }`}
                      >
                        {item.message}
                      </p>
                      <span className="mt-2 block text-[11px] font-semibold text-gray-500">
                        {formatNotifDate(item.created_at)}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}

            {hasMore && (
              <div className="bg-gray-50/60 p-3 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + PAGE_BATCH)}
                  className="rounded-xl bg-white px-5 py-2 text-xs font-extrabold text-[#0a1122] shadow-2xs ring-1 ring-gray-200 transition hover:bg-[#e7f3ff] hover:text-[#1877f2]"
                >
                  {nT.loadMoreBtn || nT.viewAllBtn}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  )
}