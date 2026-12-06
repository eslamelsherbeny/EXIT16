"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  CreditCard,
  Database,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Mail,
  Percent,
  Power,
  Save,
  Share2,
  ShieldCheck,
  Smartphone,
  Star,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useTranslation } from "@/lib/i18n/provider"
import { saveSiteSettingsAction } from "../../../actions/admin-actions"

type SiteSettings = {
  siteName: string
  whatsappNumber: string
  supportEmail: string
  buyerCommission: string
  developerPenaltyMin?: string
  developerPenaltyMax?: string
  vipPlusDailyGel?: string
  superVipDailyGel?: string
  fbPixelId?: string
  gaMeasurementId?: string
  gtmId?: string
  googleSiteVerification?: string
  facebookUrl?: string
  instagramUrl?: string
  telegramUrl?: string
  tiktokUrl?: string
  youtubeUrl?: string
  showFacebook?: boolean
  showInstagram?: boolean
  showWhatsapp?: boolean
  showTelegram?: boolean
  showTiktok?: boolean
  showYoutube?: boolean
  maintenanceMode: boolean
  allowNewSells: boolean
  allowNewBuys: boolean
  emailNotifications: boolean
}

export default function SettingsClient({
  initialTab,
  initialSettings,
  hasSupabase,
  hasEmail,
  flittMode = "missing",
}: {
  initialTab: "general" | "system"
  initialSettings: SiteSettings
  hasSupabase: boolean
  hasEmail: boolean
  flittMode?: "live" | "sandbox" | "missing"
}) {
  const router = useRouter()
  const { t: dict, dir } = useTranslation()
  const t = dict.admin.settings as Record<string, any>

  const [activeTab, setActiveTab] = useState<"general" | "system">(initialTab)

  const [vipPlusDaily, setVipPlusDaily] = useState(
    String(initialSettings.vipPlusDailyGel || "5")
  )
  const [superVipDaily, setSuperVipDaily] = useState(
    String(initialSettings.superVipDailyGel || "10")
  )

  const [showFacebook, setShowFacebook] = useState(
    Boolean(initialSettings.showFacebook)
  )
  const [showInstagram, setShowInstagram] = useState(
    Boolean(initialSettings.showInstagram)
  )
  const [showWhatsapp, setShowWhatsapp] = useState(
    initialSettings.showWhatsapp ?? true
  )
  const [showTelegram, setShowTelegram] = useState(
    Boolean(initialSettings.showTelegram)
  )
  const [showTiktok, setShowTiktok] = useState(
    Boolean(initialSettings.showTiktok)
  )
  const [showYoutube, setShowYoutube] = useState(
    Boolean(initialSettings.showYoutube)
  )

  const [maintenanceMode, setMaintenanceMode] = useState(
    initialSettings.maintenanceMode
  )
  const [allowNewSells, setAllowNewSells] = useState(
    initialSettings.allowNewSells
  )
  const [allowNewBuys, setAllowNewBuys] = useState(initialSettings.allowNewBuys)
  const [emailNotifications, setEmailNotifications] = useState(
    initialSettings.emailNotifications
  )

  const [confirmModal, setConfirmModal] = useState<{
    formData: FormData
  } | null>(null)
  const [notice, setNotice] = useState<{
    text: string
    isError?: boolean
  } | null>(null)
  const [pending, startTransition] = useTransition()

  const parsedVipPlus = Math.max(1, Math.round(Number(vipPlusDaily) || 5))
  const parsedSuperVip = Math.max(
    parsedVipPlus + 1,
    Math.round(Number(superVipDaily) || 10)
  )
  const previewTier20 = parsedSuperVip * 2
  const previewTier50 = parsedSuperVip * 5
  const previewTier100 = parsedSuperVip * 10
  const previewDays50 = Math.max(
    6,
    Math.round(previewTier50 / (parsedSuperVip * 0.75))
  )
  const previewDays100 = Math.max(
    14,
    Math.round(previewTier100 / (parsedSuperVip * 0.7))
  )

  const promoCardTitle = String(t.promoPricesTitle || "").replace(/:\s*$/, "")

  function handleSettingsSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    setConfirmModal({ formData: fd })
  }

  function executeConfirmedSave() {
    if (!confirmModal) return
    setNotice(null)

    startTransition(async () => {
      try {
        const res = await saveSiteSettingsAction(confirmModal.formData)
        if (res.success) {
          window.dispatchEvent(new Event("site-settings-changed"))
          setNotice({ text: t.savedSuccess })
          router.refresh()
        } else {
          setNotice({ text: res.error || t.savedError, isError: true })
        }
      } finally {
        setConfirmModal(null)
      }
    })
  }

  const socialItems = [
    {
      key: "facebook",
      label: "Facebook",
      dotCls: "bg-[#1877F2]",
      urlName: "facebookUrl",
      toggleName: "showFacebook",
      defaultUrl: initialSettings.facebookUrl || "",
      placeholder: "https://facebook.com/dualdealz",
      enabled: showFacebook,
      setEnabled: setShowFacebook,
    },
    {
      key: "instagram",
      label: "Instagram",
      dotCls: "bg-[#E4405F]",
      urlName: "instagramUrl",
      toggleName: "showInstagram",
      defaultUrl: initialSettings.instagramUrl || "",
      placeholder: "https://instagram.com/dualdealz",
      enabled: showInstagram,
      setEnabled: setShowInstagram,
    },
    {
      key: "telegram",
      label: "Telegram",
      dotCls: "bg-[#26A5E4]",
      urlName: "telegramUrl",
      toggleName: "showTelegram",
      defaultUrl: initialSettings.telegramUrl || "",
      placeholder: "https://t.me/dualdealz",
      enabled: showTelegram,
      setEnabled: setShowTelegram,
    },
    {
      key: "tiktok",
      label: "TikTok",
      dotCls: "bg-slate-900",
      urlName: "tiktokUrl",
      toggleName: "showTiktok",
      defaultUrl: initialSettings.tiktokUrl || "",
      placeholder: "https://tiktok.com/@dualdealz",
      enabled: showTiktok,
      setEnabled: setShowTiktok,
    },
    {
      key: "youtube",
      label: "YouTube",
      dotCls: "bg-[#FF0000]",
      urlName: "youtubeUrl",
      toggleName: "showYoutube",
      defaultUrl: initialSettings.youtubeUrl || "",
      placeholder: "https://youtube.com/@dualdealz",
      enabled: showYoutube,
      setEnabled: setShowYoutube,
    },
  ]

  return (
    <div dir={dir} className="text-start">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
        <div>
          <p className="text-[11px] font-extrabold text-[#007a5a]">
            {t.eyebrow}
          </p>
          <h2 className="mt-0.5 text-base font-black text-[#0f1d40] sm:text-lg">
            {t.title}
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-500">{t.subtitle}</p>
        </div>

        <div className="flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("general")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              activeTab === "general"
                ? "bg-[#007a5a] text-white shadow-2xs"
                : "text-slate-600 hover:bg-white"
            }`}
          >
            <Globe className="size-3.5 shrink-0" />
            <span>{t.tabGeneral}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("system")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              activeTab === "system"
                ? "bg-[#007a5a] text-white shadow-2xs"
                : "text-slate-600 hover:bg-white"
            }`}
          >
            <Database className="size-3.5 shrink-0" />
            <span>{t.tabSystem}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`mb-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-bold shadow-2xs ${
            notice.isError
              ? "border-red-200 bg-red-50 text-red-700"
              : "border-emerald-200 bg-[#eaf8f2] text-[#007a5a]"
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.isError ? (
              <AlertTriangle className="size-4 shrink-0 text-red-600" />
            ) : (
              <CheckCircle2 className="size-4 shrink-0 text-[#007a5a]" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded-lg p-1 opacity-70 hover:bg-black/5"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      {activeTab === "general" && (
        <form onSubmit={handleSettingsSubmit} className="space-y-4 pb-6">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <Card className="rounded-2xl border-slate-200/90 bg-white shadow-2xs">
                <CardHeader className="border-b border-slate-100 px-5 py-3.5">
                  <CardTitle className="flex items-center gap-2 text-sm font-extrabold text-[#0f1d40]">
                    <span className="flex size-7 items-center justify-center rounded-lg bg-[#eaf8f2] text-[#007a5a]">
                      <Smartphone className="size-4" />
                    </span>
                    <span>{t.contactSectionTitle}</span>
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    {t.contactSectionDesc}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 p-5 text-xs">
                  <div>
                    <label className="mb-1 block font-bold text-[#0f1d40]">
                      {t.siteNameLabel}
                    </label>
                    <input
                      name="siteName"
                      defaultValue={initialSettings.siteName}
                      className="h-9.5 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0f1d40] transition focus:border-[#007a5a] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-bold text-[#0f1d40]">
                        {t.whatsappLabel}
                      </label>
                      <input
                        name="whatsappNumber"
                        dir="ltr"
                        defaultValue={initialSettings.whatsappNumber}
                        className="h-9.5 w-full rounded-xl border border-slate-200 bg-white px-3 text-left font-mono text-xs font-bold text-[#0f1d40] transition focus:border-[#007a5a] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block font-bold text-[#0f1d40]">
                        {t.supportEmailLabel}
                      </label>
                      <input
                        name="supportEmail"
                        type="email"
                        dir="ltr"
                        defaultValue={initialSettings.supportEmail}
                        className="h-9.5 w-full rounded-xl border border-slate-200 bg-white px-3 text-left text-xs font-bold text-[#0f1d40] transition focus:border-[#007a5a] focus:outline-none"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="rounded-2xl border-slate-200/90 bg-white shadow-2xs">
                <CardHeader className="border-b border-slate-100 px-5 py-3.5">
                  <CardTitle className="flex items-center gap-2 text-sm font-extrabold text-[#0f1d40]">
                    <span className="flex size-7 items-center justify-center rounded-lg bg-[#eaf8f2] text-[#007a5a]">
                      <Share2 className="size-4" />
                    </span>
                    <span>{t.socialCardTitle}</span>
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    {t.socialCardDesc}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5 p-5 text-xs">
                  <div
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 transition ${
                      showWhatsapp
                        ? "border-emerald-200 bg-[#eaf8f2]/50"
                        : "border-slate-200 bg-slate-50/70 opacity-75"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-extrabold text-[#0f1d40]">
                        <span className="size-2 shrink-0 rounded-full bg-[#25D366]" />
                        <span>WhatsApp</span>
                      </div>
                      <p className="mt-0.5 text-[10.5px] text-slate-500">
                        {t.socialWhatsappHint}
                      </p>
                    </div>
                    <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold">
                      <input
                        type="checkbox"
                        name="showWhatsapp"
                        checked={showWhatsapp}
                        onChange={(e) => setShowWhatsapp(e.target.checked)}
                        className="size-3.5 accent-[#007a5a]"
                      />
                      {showWhatsapp ? (
                        <span className="inline-flex items-center gap-1 text-[#007a5a]">
                          <Eye className="size-3" />
                          {t.socialVisible}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <EyeOff className="size-3" />
                          {t.socialHidden}
                        </span>
                      )}
                    </label>
                  </div>

                  {socialItems.map((item) => (
                    <div
                      key={item.key}
                      className={`space-y-1.5 rounded-xl border px-3 py-2.5 transition ${
                        item.enabled
                          ? "border-emerald-200/90 bg-white"
                          : "border-slate-200 bg-slate-50/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={item.urlName}
                          className="flex items-center gap-2 font-extrabold text-[#0f1d40]"
                        >
                          <span
                            className={`size-2 shrink-0 rounded-full ${item.dotCls}`}
                          />
                          <span>{item.label}</span>
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold">
                          <input
                            type="checkbox"
                            name={item.toggleName}
                            checked={item.enabled}
                            onChange={(e) => item.setEnabled(e.target.checked)}
                            className="size-3.5 accent-[#007a5a]"
                          />
                          {item.enabled ? (
                            <span className="inline-flex items-center gap-1 text-[#007a5a]">
                              <Eye className="size-3" />
                              {t.socialVisible}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-500">
                              <EyeOff className="size-3" />
                              {t.socialHidden}
                            </span>
                          )}
                        </label>
                      </div>
                      <input
                        id={item.urlName}
                        name={item.urlName}
                        type="text"
                        dir="ltr"
                        placeholder={item.placeholder}
                        defaultValue={item.defaultUrl}
                        className={`h-8.5 w-full rounded-lg border border-slate-200 px-3 text-left text-xs font-semibold transition focus:border-[#007a5a] focus:outline-none ${
                          item.enabled
                            ? "bg-white text-[#0f1d40]"
                            : "bg-slate-100/70 text-slate-500"
                        }`}
                      />
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Card className="rounded-2xl border-blue-200/80 bg-white shadow-2xs">
                <CardHeader className="border-b border-slate-100 px-5 py-3.5">
                  <CardTitle className="flex items-center gap-2 text-sm font-extrabold text-[#0f1d40]">
                    <span className="flex size-7 items-center justify-center rounded-lg bg-blue-50 text-[#2563eb]">
                      <BarChart3 className="size-4" />
                    </span>
                    <span>{t.seoCardTitle}</span>
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    {t.seoCardDesc}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 p-5 text-xs">
                  <div>
                    <label className="mb-1 block font-bold text-[#0f1d40]">
                      {t.fbPixelLabel}
                    </label>
                    <input
                      name="fbPixelId"
                      dir="ltr"
                      placeholder="123456789012345"
                      defaultValue={
                        initialSettings.fbPixelId ||
                        process.env.NEXT_PUBLIC_FB_PIXEL_ID ||
                        ""
                      }
                      className="h-9.5 w-full rounded-xl border border-slate-200 px-3 text-left font-mono text-xs font-bold focus:border-[#2563eb] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-bold text-[#0f1d40]">
                        {t.gaMeasurementLabel}
                      </label>
                      <input
                        name="gaMeasurementId"
                        dir="ltr"
                        placeholder="G-XXXXXXXXXX"
                        defaultValue={
                          initialSettings.gaMeasurementId ||
                          process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ||
                          ""
                        }
                        className="h-9.5 w-full rounded-xl border border-slate-200 px-3 text-left font-mono text-xs font-bold focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block font-bold text-[#0f1d40]">
                        {t.gtmLabel}
                      </label>
                      <input
                        name="gtmId"
                        dir="ltr"
                        placeholder="GTM-XXXXXXX"
                        defaultValue={
                          initialSettings.gtmId ||
                          process.env.NEXT_PUBLIC_GTM_ID ||
                          ""
                        }
                        className="h-9.5 w-full rounded-xl border border-slate-200 px-3 text-left font-mono text-xs font-bold focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              <Card className="rounded-2xl border-emerald-200/80 bg-white shadow-2xs">
                <CardHeader className="border-b border-emerald-100/80 bg-[#eaf8f2]/40 px-5 py-3.5">
                  <CardTitle className="flex items-center gap-2 text-sm font-extrabold text-[#0f1d40]">
                    <span className="flex size-7 items-center justify-center rounded-lg bg-[#007a5a] text-white">
                      <Percent className="size-3.5" />
                    </span>
                    <span>{t.financialRatesTitle}</span>
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    {t.financialSectionDesc}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 p-5 text-xs">
                  <div>
                    <label className="mb-1 block font-bold text-[#0f1d40]">
                      {t.commissionLabel}
                    </label>
                    <div className="relative">
                      <input
                        name="buyerCommission"
                        type="number"
                        step="0.05"
                        min="0"
                        max="25"
                        dir="ltr"
                        defaultValue={initialSettings.buyerCommission || "3"}
                        className="h-9.5 w-full rounded-xl border border-slate-200 bg-white px-3 text-left font-mono text-xs font-black text-[#0f1d40] tabular-nums focus:border-[#007a5a] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-slate-700">
                        {t.devPenaltyMinLabel}
                      </label>
                      <input
                        name="developerPenaltyMin"
                        type="number"
                        step="0.5"
                        min="0"
                        max="50"
                        dir="ltr"
                        defaultValue={
                          initialSettings.developerPenaltyMin || "10"
                        }
                        className="h-9.5 w-full rounded-xl border border-slate-200 bg-white px-3 text-left font-mono text-xs font-black text-[#0f1d40] tabular-nums focus:border-[#007a5a] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-slate-700">
                        {t.devPenaltyMaxLabel}
                      </label>
                      <input
                        name="developerPenaltyMax"
                        type="number"
                        step="0.5"
                        min="0"
                        max="50"
                        dir="ltr"
                        defaultValue={
                          initialSettings.developerPenaltyMax || "15"
                        }
                        className="h-9.5 w-full rounded-xl border border-slate-200 bg-white px-3 text-left font-mono text-xs font-black text-[#0f1d40] tabular-nums focus:border-[#007a5a] focus:outline-none"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="rounded-2xl border-amber-200/90 bg-white shadow-2xs">
                <CardHeader className="border-b border-amber-100 bg-amber-50/55 px-5 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-extrabold text-[#0f1d40]">
                      <span className="flex size-7 items-center justify-center rounded-lg bg-amber-400/25 text-amber-600">
                        <Star className="size-4 fill-amber-400 text-amber-500" />
                      </span>
                      <span>{promoCardTitle}</span>
                    </CardTitle>
                    <span className="rounded-lg bg-[#007a5a] px-2.5 py-0.5 text-[10.5px] font-bold text-white">
                      🇬🇪 {t.countries.GE} (₾ GEL)
                    </span>
                  </div>
                  <CardDescription className="text-[11px] text-amber-950/75">
                    {t.boostAutoCalcHint}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3.5 p-5 text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-slate-700">
                        {t.vipPlusDailyLabel}
                      </label>
                      <input
                        name="vipPlusDailyGel"
                        type="number"
                        min="1"
                        max="500"
                        dir="ltr"
                        value={vipPlusDaily}
                        onChange={(e) => setVipPlusDaily(e.target.value)}
                        className="h-9.5 w-full rounded-xl border border-slate-200 bg-white px-3 text-left font-mono text-xs font-black text-[#0f1d40] tabular-nums focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-slate-700">
                        {t.superVipDailyLabel}
                      </label>
                      <input
                        name="superVipDailyGel"
                        type="number"
                        min="2"
                        max="1000"
                        dir="ltr"
                        value={superVipDaily}
                        onChange={(e) => setSuperVipDaily(e.target.value)}
                        className="h-9.5 w-full rounded-xl border border-slate-200 bg-white px-3 text-left font-mono text-xs font-black text-[#0f1d40] tabular-nums focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-1.5 rounded-xl border border-amber-200/70 bg-amber-50/40 p-2 text-center text-[10px]">
                    <div className="rounded-lg border border-amber-200/80 bg-white px-1 py-2">
                      <strong
                        dir="ltr"
                        className="block font-black text-[#0f1d40] tabular-nums"
                      >
                        {parsedVipPlus} ₾
                      </strong>
                      <span className="mt-0.5 block text-[9px] text-slate-500">
                        +VIP · 1d
                      </span>
                    </div>
                    <div className="rounded-lg border border-emerald-300 bg-white px-1 py-2 shadow-2xs">
                      <strong
                        dir="ltr"
                        className="block font-black text-[#007a5a] tabular-nums"
                      >
                        {parsedSuperVip} ₾
                      </strong>
                      <span className="mt-0.5 block text-[9px] text-slate-500">
                        VIP · 1d
                      </span>
                    </div>
                    <div className="rounded-lg border border-amber-200/80 bg-white px-1 py-2">
                      <strong
                        dir="ltr"
                        className="block font-black text-[#0f1d40] tabular-nums"
                      >
                        {previewTier20} ₾
                      </strong>
                      <span className="mt-0.5 block text-[9px] text-slate-500">
                        VIP · 2d
                      </span>
                    </div>
                    <div className="rounded-lg border border-amber-200/80 bg-white px-1 py-2">
                      <strong
                        dir="ltr"
                        className="block font-black text-[#0f1d40] tabular-nums"
                      >
                        {previewTier50} ₾
                      </strong>
                      <span className="mt-0.5 block text-[9px] font-bold text-[#007a5a]">
                        {previewDays50}d (-25%)
                      </span>
                    </div>
                    <div className="rounded-lg border border-amber-200/80 bg-white px-1 py-2">
                      <strong
                        dir="ltr"
                        className="block font-black text-[#0f1d40] tabular-nums"
                      >
                        {previewTier100} ₾
                      </strong>
                      <span className="mt-0.5 block text-[9px] font-bold text-[#2563eb]">
                        {previewDays100}d (-30%)
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="rounded-2xl border-slate-200/90 bg-white shadow-2xs">
                <CardHeader className="border-b border-slate-100 px-5 py-3.5">
                  <CardTitle className="flex items-center gap-2 text-sm font-extrabold text-[#0f1d40]">
                    <span className="flex size-7 items-center justify-center rounded-lg bg-[#eaf8f2] text-[#007a5a]">
                      <Power className="size-4" />
                    </span>
                    <span>{t.statusCardTitle}</span>
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    {t.statusCardDesc}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5 p-5 text-xs">
                  <label
                    className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3 transition ${
                      maintenanceMode
                        ? "border-red-300 bg-red-50/70"
                        : "border-slate-200 bg-slate-50/60 hover:border-slate-300"
                    }`}
                  >
                    <div>
                      <div className="font-extrabold text-[#0f1d40]">
                        {t.maintenanceTitle}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {t.maintenanceDesc}
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      name="maintenanceMode"
                      checked={maintenanceMode}
                      onChange={(e) => setMaintenanceMode(e.target.checked)}
                      className="mt-1 size-4 shrink-0 accent-red-600"
                    />
                  </label>

                  <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 transition hover:border-slate-300">
                    <div>
                      <div className="font-extrabold text-[#0f1d40]">
                        {t.allowSellsTitle}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {t.allowSellsDesc}
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      name="allowNewSells"
                      checked={allowNewSells}
                      onChange={(e) => setAllowNewSells(e.target.checked)}
                      className="mt-1 size-4 shrink-0 accent-[#007a5a]"
                    />
                  </label>

                  <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 transition hover:border-slate-300">
                    <div>
                      <div className="font-extrabold text-[#0f1d40]">
                        {t.allowBuysTitle}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {t.allowBuysDesc}
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      name="allowNewBuys"
                      checked={allowNewBuys}
                      onChange={(e) => setAllowNewBuys(e.target.checked)}
                      className="mt-1 size-4 shrink-0 accent-[#007a5a]"
                    />
                  </label>

                  <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 transition hover:border-slate-300">
                    <div>
                      <div className="font-extrabold text-[#0f1d40]">
                        {t.emailNotifsTitle}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {t.emailNotifsDesc}
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      name="emailNotifications"
                      checked={emailNotifications}
                      onChange={(e) => setEmailNotifications(e.target.checked)}
                      className="mt-1 size-4 shrink-0 accent-[#007a5a]"
                    />
                  </label>
                </CardContent>
              </Card>
            </div>
          </div>

          <div className="flex flex-col items-stretch justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white px-5 py-4 shadow-2xs sm:flex-row sm:items-center">
            <p className="text-[11.5px] font-semibold text-slate-500">
              {t.saveBarHint}
            </p>
            <Button
              type="submit"
              disabled={pending}
              className="h-10 w-full shrink-0 rounded-xl bg-[#007a5a] px-8 text-xs font-extrabold text-white shadow-2xs hover:bg-[#006248] sm:w-auto"
            >
              <Save className="me-1.5 size-4" />
              {t.saveBtn}
            </Button>
          </div>
        </form>
      )}

      {activeTab === "system" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card className="rounded-2xl border-slate-200/90 bg-white shadow-2xs">
            <CardHeader className="border-b border-slate-100 px-5 py-4">
              <CardTitle className="flex items-center gap-2 text-sm font-extrabold">
                <Database className="size-4 text-[#007a5a]" />
                <span>{t.envCardTitle}</span>
              </CardTitle>
              <CardDescription className="text-[11px]">
                {t.envCardDesc}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 p-5 text-xs">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3">
                <div>
                  <div className="font-bold text-[#0f1d40]">
                    {t.supabaseTitle}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {t.supabaseDesc}
                  </div>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    hasSupabase
                      ? "bg-[#eaf8f2] text-[#007a5a]"
                      : "bg-red-100 text-red-700"
                  }`}
                >
                  <CheckCircle2 className="size-3.5" />
                  {hasSupabase ? t.connected : t.disconnected}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3">
                <div>
                  <div className="font-bold text-[#0f1d40]">{t.smtpTitle}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {t.smtpDesc}
                  </div>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    hasEmail
                      ? "bg-[#eaf8f2] text-[#007a5a]"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  <Mail className="size-3.5" />
                  {hasEmail ? t.smtpActive : t.smtpMissing}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3">
                <div>
                  <div className="font-bold text-[#0f1d40]">{t.flittTitle}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {t.flittDesc}
                  </div>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    flittMode === "live"
                      ? "bg-[#eaf8f2] text-[#007a5a]"
                      : flittMode === "sandbox"
                        ? "bg-amber-100 text-amber-900"
                        : "bg-red-100 text-red-700"
                  }`}
                >
                  <CreditCard className="size-3.5" />
                  {flittMode === "live"
                    ? t.flittLiveBadge
                    : flittMode === "sandbox"
                      ? t.flittTestBadge
                      : t.flittMissingBadge}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-slate-200/90 bg-white shadow-2xs">
            <CardHeader className="border-b border-slate-100 px-5 py-4">
              <CardTitle className="flex items-center gap-2 text-sm font-extrabold">
                <ShieldCheck className="size-4 text-[#007a5a]" />
                <span>{t.rolesCardTitle}</span>
              </CardTitle>
              <CardDescription className="text-[11px]">
                {t.rolesCardDesc}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 p-5 text-xs leading-relaxed text-slate-600">
              <div className="rounded-xl border border-slate-100 p-3">
                <strong className="text-[#0f1d40]">{t.rule1Bold}</strong>{" "}
                {t.rule1Text}
              </div>
              <div className="pt-1">
                <Link
                  href="/admin/users"
                  className="inline-flex h-9 items-center justify-center rounded-xl bg-[#0f1d40] px-4 text-xs font-bold text-white transition hover:bg-[#1e293b]"
                >
                  {t.manageAdminsBtn}
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <Dialog
        open={Boolean(confirmModal)}
        onOpenChange={(open) => {
          if (!open && !pending) setConfirmModal(null)
        }}
      >
        <DialogContent
          dir={dir}
          className="w-[90vw] max-w-[360px] rounded-2xl p-5 sm:max-w-[390px]"
        >
          {confirmModal && (
            <>
              <DialogHeader className="text-start">
                <DialogTitle className="text-sm font-extrabold text-[#0f1d40]">
                  {t.modalTitle}
                </DialogTitle>
                <DialogDescription className="text-start text-xs leading-relaxed text-slate-600">
                  {t.modalDesc}
                </DialogDescription>
              </DialogHeader>

              <DialogFooter className="mt-4 flex flex-row items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => setConfirmModal(null)}
                  className="h-9 flex-1 rounded-xl text-xs font-bold sm:flex-none"
                >
                  {t.cancelBtn}
                </Button>
                <Button
                  type="button"
                  disabled={pending}
                  onClick={executeConfirmedSave}
                  className="h-9 flex-1 rounded-xl bg-[#007a5a] text-xs font-bold text-white hover:bg-[#006248] sm:flex-none"
                >
                  {pending ? (
                    <span className="flex items-center justify-center gap-1.5">
                      <Loader2 className="size-3.5 animate-spin" />
                      {t.savingBtn}
                    </span>
                  ) : (
                    t.confirmSaveBtn
                  )}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}