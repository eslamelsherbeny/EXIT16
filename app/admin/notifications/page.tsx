'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  Copy,
  Loader2,
  Mail,
  MessageCircle,
} from 'lucide-react'
import {
  getUserNotificationsAction,
  markAllNotificationsAsReadAction,
  markNotificationAsReadAction,
} from '@/actions/notification-actions'
import { useTranslation } from '@/lib/i18n'

type AdminNotifItem = {
  id: string
  title: string
  message: string
  type?: string | null
  link?: string | null
  is_read: boolean
  created_at: string
}

const PAGE_BATCH = 12

function parseContactNotification(message: string) {
  const parts = String(message || '').split(/\n\s*\n/)
  const summaryLine = (parts[0] || '').trim()
  const bodyText = parts.slice(1).join('\n\n').trim()

  const emailMatch = summaryLine.match(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
  )
  const phoneMatch = summaryLine.match(/\+\d{7,15}/)

  return {
    summaryLine,
    bodyText,
    email: emailMatch ? emailMatch[0] : null,
    phone: phoneMatch ? phoneMatch[0] : null,
  }
}

export default function AdminNotificationsPage() {
  const router = useRouter()
  const { t: dict, locale, dir, isRtl } = useTranslation()
  const nT = ((dict.accountPages as Record<string, any>)?.notifications ||
    {}) as Record<string, string>
  const d = (dict.admin?.dealsPage as Record<string, any>) || {}

  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [items, setItems] = useState<AdminNotifItem[]>([])
  const [visibleCount, setVisibleCount] = useState(PAGE_BATCH)
  const [filterTab, setFilterTab] = useState<'all' | 'unread'>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const scrollContainerRef = useRef<HTMLDivElement>(null)

  async function loadAdminNotifs() {
    setLoading(true)
    const res = await getUserNotificationsAction('admin', 120)
    setItems((res.notifications || []) as AdminNotifItem[])
    setVisibleCount(PAGE_BATCH)
    setLoading(false)
  }

  useEffect(() => {
    loadAdminNotifs()
  }, [locale])

  useEffect(() => {
    setVisibleCount(PAGE_BATCH)
  }, [filterTab])

  const unreadCount = useMemo(
    () => items.filter((i) => !i.is_read).length,
    [items]
  )

  const filteredItems = useMemo(() => {
    if (filterTab === 'unread') {
      return items.filter((i) => !i.is_read)
    }
    return items
  }, [items, filterTab])

  const displayedItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount]
  )
  const hasMore = visibleCount < filteredItems.length

  const triggerLoadMore = useCallback(() => {
    if (!hasMore || loadingMore) return
    setLoadingMore(true)
    setTimeout(() => {
      setVisibleCount((prev) => prev + PAGE_BATCH)
      setLoadingMore(false)
    }, 320)
  }, [hasMore, loadingMore])

  const handleListScroll = () => {
    const el = scrollContainerRef.current
    if (!el || !hasMore || loadingMore) return
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 40) {
      triggerLoadMore()
    }
  }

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

  const isInlineNotification = (notif: AdminNotifItem) =>
    !notif.link || notif.link === '/admin/notifications'

  const handleItemClick = async (notif: AdminNotifItem) => {
    const wasUnread = !notif.is_read

    if (wasUnread) {
      setItems((prev) =>
        prev.map((x) => (x.id === notif.id ? { ...x, is_read: true } : x))
      )
      window.dispatchEvent(
        new CustomEvent('notifications-updated', {
          detail: { context: 'admin', delta: -1 },
        })
      )
    }

    if (isInlineNotification(notif)) {
      setExpandedId((prev) => (prev === notif.id ? null : notif.id))
      if (wasUnread) {
        markNotificationAsReadAction(notif.id).catch(() => {})
      }
      return
    }

    if (wasUnread) {
      try {
        await markNotificationAsReadAction(notif.id)
      } catch {}
    }

    if (notif.link) {
      router.push(notif.link)
    }
  }

  const handleCopyEmail = async (
    e: React.MouseEvent,
    id: string,
    email: string
  ) => {
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(email)
      setCopiedId(id)
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev))
      }, 2000)
    } catch {}
  }

  const handleMarkAllRead = () => {
    if (unreadCount === 0) return
    setItems((prev) => prev.map((x) => ({ ...x, is_read: true })))
    window.dispatchEvent(
      new CustomEvent('notifications-updated', {
        detail: { context: 'admin', unreadCount: 0 },
      })
    )
    startTransition(async () => {
      await markAllNotificationsAsReadAction('admin')
    })
  }

  return (
    <div dir={dir} className="mx-auto max-w-4xl space-y-4 text-start">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-2xs sm:px-5 sm:py-4">
        <div>
          <h1 className="text-base font-black text-[#0f1d40] sm:text-xl">
            {nT.title} ({unreadCount})
          </h1>
          <p className="mt-0.5 text-[11px] text-slate-500 sm:text-xs">
            {nT.adminSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              disabled={isPending}
              onClick={handleMarkAllRead}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#eaf8f2] px-3 text-xs font-extrabold text-[#007a5a] transition hover:bg-[#007a5a] hover:text-white"
            >
              <CheckCheck className="size-4" />
              <span>{nT.markAllReadBtn}</span>
            </button>
          )}

          <Link
            href="/admin"
            className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-extrabold text-[#0f1d40] hover:bg-slate-50"
          >
            {isRtl ? (
              <ArrowRight className="size-3.5" />
            ) : (
              <ArrowLeft className="size-3.5" />
            )}
            <span>{d.backToDashboardBtn}</span>
          </Link>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setFilterTab('all')}
          className={`rounded-xl px-4 py-1.5 text-xs font-extrabold transition ${
            filterTab === 'all'
              ? 'bg-[#007a5a] text-white'
              : 'bg-white text-slate-600 hover:bg-slate-100'
          }`}
        >
          {nT.allTab} ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterTab('unread')}
          className={`rounded-xl px-4 py-1.5 text-xs font-extrabold transition ${
            filterTab === 'unread'
              ? 'bg-[#007a5a] text-white'
              : 'bg-white text-slate-600 hover:bg-slate-100'
          }`}
        >
          {nT.newSectionHeader} ({unreadCount})
        </button>
      </div>

      {loading ? (
        <div className="flex min-h-[35vh] items-center justify-center rounded-2xl border border-slate-200 bg-white p-10">
          <Loader2 className="size-5 animate-spin text-[#007a5a]" />
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
          <Bell className="mx-auto mb-3 size-8 text-slate-300" />
          <p className="text-sm font-extrabold text-[#0f1d40]">
            {nT.emptyTitle}
          </p>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onScroll={handleListScroll}
          className="max-h-[68vh] divide-y divide-slate-100 overflow-y-auto rounded-2xl border border-slate-200/90 bg-white shadow-2xs"
        >
          {displayedItems.map((item) => {
            const inline = isInlineNotification(item)
            const isExpanded = inline && expandedId === item.id
            const parsed = inline ? parseContactNotification(item.message) : null
            const waDigits = parsed?.phone?.replace(/\D/g, '') || ''

            return (
              <div
                key={item.id}
                onClick={() => handleItemClick(item)}
                className={`cursor-pointer p-3.5 text-start transition sm:p-4 ${
                  !item.is_read
                    ? 'bg-[#f4fbf8] hover:bg-[#eaf8f2]/80'
                    : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {!item.is_read && (
                    <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-[#007a5a]" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-black text-[#0f1d40] sm:text-sm">
                        {item.title}
                      </h3>
                      {inline && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
                          <span>
                            {isExpanded ? nT.hideDetails : nT.viewDetails}
                          </span>
                          <ChevronDown
                            className={`size-3 transition-transform ${
                              isExpanded ? 'rotate-180' : ''
                            }`}
                          />
                        </span>
                      )}
                    </div>

                    <p className="mt-1 text-[11.5px] leading-relaxed font-semibold text-slate-600 sm:text-xs">
                      {inline ? parsed?.summaryLine : item.message}
                    </p>

                    {!isExpanded && inline && parsed?.bodyText && (
                      <p className="mt-1 line-clamp-1 text-[11px] text-slate-400">
                        {parsed.bodyText}
                      </p>
                    )}

                    {isExpanded && parsed && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-3 space-y-3 rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-2xs"
                      >
                        {parsed.bodyText && (
                          <div>
                            <p className="mb-1 text-[10.5px] font-extrabold text-slate-400">
                              {nT.messageBodyTitle}
                            </p>
                            <p className="whitespace-pre-line text-xs leading-7 text-[#0f1d40] sm:text-[13px]">
                              {parsed.bodyText}
                            </p>
                          </div>
                        )}

                        {(waDigits || parsed.email) && (
                          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
                            {waDigits && (
                              <a
                                href={`https://wa.me/${waDigits}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-[#007a5a] px-3 text-[11.5px] font-extrabold text-white transition hover:bg-[#006248]"
                              >
                                <MessageCircle className="size-3.5" />
                                <span>{nT.replyWhatsapp}</span>
                              </a>
                            )}

                            {parsed.email && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) =>
                                    handleCopyEmail(e, item.id, parsed.email!)
                                  }
                                  className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[11.5px] font-extrabold text-[#0f1d40] transition hover:border-[#007a5a] hover:bg-white"
                                >
                                  {copiedId === item.id ? (
                                    <Check className="size-3.5 text-[#007a5a]" />
                                  ) : (
                                    <Copy className="size-3.5 text-slate-500" />
                                  )}
                                  <span>
                                    {copiedId === item.id
                                      ? nT.copied
                                      : nT.copyEmail}
                                  </span>
                                </button>

                                <a
                                  href={`mailto:${parsed.email}?subject=${encodeURIComponent(`Re: ${item.title.replace(/^📩\s*/, '')}`)}`}
                                  className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[11.5px] font-extrabold text-[#2563eb] transition hover:border-[#2563eb] hover:bg-blue-50/50"
                                >
                                  <Mail className="size-3.5" />
                                  <span>{nT.replyEmail}</span>
                                </a>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <span className="mt-1.5 block text-[10.5px] font-semibold text-slate-400">
                      {formatNotifDate(item.created_at)}
                    </span>
                  </div>
                </div>
              </div>
            )
          })}

          {loadingMore && (
            <div className="flex items-center justify-center gap-2 py-3.5 text-xs font-bold text-[#007a5a]">
              <Loader2 className="size-4 animate-spin" />
              <span>{nT.loadingMore || nT.loading}</span>
            </div>
          )}

          {hasMore && !loadingMore && (
            <div className="p-2.5 text-center">
              <button
                type="button"
                onClick={triggerLoadMore}
                className="rounded-xl bg-slate-100 px-4 py-1.5 text-xs font-extrabold text-[#0f1d40] transition hover:bg-[#eaf8f2] hover:text-[#007a5a]"
              >
                {nT.loadMoreBtn || nT.viewAllBtn}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}