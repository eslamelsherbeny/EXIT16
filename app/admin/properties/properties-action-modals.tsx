"use client"

import { useEffect, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  AlertTriangle,
  Check,
  ClipboardList,
  Crown,
  Edit3,
  Flame,
  Handshake,
  Loader2,
  Lock,
  ShieldAlert,
  Star,
  Trash2,
  UploadCloud,
} from "lucide-react"
import { adminUpdatePropertyDataAction } from "@/actions/admin-actions"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { useTranslation } from "@/lib/i18n/provider"
import type { ConfirmPropertyAction, SellRequest } from "./properties-helpers"
import {
  deriveShortUnitCode,
  getPropertyHeadline,
  getSixStageTimelineMeta,
  getUnitUploadedDocsCount,
  isUnitDocsSatisfied,
} from "./properties-helpers"

export function PropertyConfirmDialog({
  dir,
  t,
  confirmAction,
  setConfirmAction,
  reason,
  setReason,
  pending,
  getStatusLabel,
  onOpenDocs,
  onClose,
  onExecute,
}: {
  dir: "rtl" | "ltr"
  t: Record<string, any>
  confirmAction: ConfirmPropertyAction | null
  setConfirmAction: (val: ConfirmPropertyAction | null) => void
  reason: string
  setReason: (val: string) => void
  pending: boolean
  getStatusLabel: (st: string | null | undefined) => string
  onOpenDocs?: (property: SellRequest) => void
  onClose: () => void
  onExecute: () => void
}) {
  const qMark = dir === "rtl" ? "؟" : "?"
  const mL = (t.modals as Record<string, string>) || {}

  const isPermanentDelete =
    confirmAction?.type === "delete" &&
    String(confirmAction.property.status || "").trim().toLowerCase() ===
      "deleted_by_seller"

  const isPublishingIncompleteDocs =
    confirmAction?.type === "status" &&
    confirmAction.newStatus === "active" &&
    !isUnitDocsSatisfied(confirmAction.property)

  const uploadedCount =
    confirmAction?.type === "status"
      ? getUnitUploadedDocsCount(confirmAction.property.documents)
      : 0

  const allowWaOverride =
    confirmAction?.type === "status" &&
    Boolean(confirmAction.allowWhatsAppDocsVerify)

  const isConfirmDisabled =
    pending || (isPublishingIncompleteDocs && !allowWaOverride)

  return (
    <Dialog
      open={Boolean(confirmAction)}
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <DialogContent
        dir={dir}
        className="w-[92vw] max-w-[430px] rounded-2xl p-5 text-start sm:max-w-[460px]"
      >
        {confirmAction && (
          <>
            <DialogHeader className="text-start">
              <div className="mb-1.5 flex items-center gap-2">
                <span
                  className={`flex size-8 shrink-0 items-center justify-center rounded-full ${
                    confirmAction.type === "delete" ||
                    confirmAction.type === "purge_all_deleted" ||
                    (confirmAction.type === "status" &&
                      (confirmAction.newStatus === "rejected" ||
                        confirmAction.newStatus === "paused_by_admin"))
                      ? "bg-red-100 text-red-600"
                      : confirmAction.type === "promote"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-emerald-100 text-[#105C50]"
                  }`}
                >
                  {confirmAction.type === "delete" ||
                  confirmAction.type === "purge_all_deleted" ? (
                    <Trash2 className="size-4" />
                  ) : confirmAction.type === "promote" ? (
                    <Star className="size-4 fill-amber-400 text-amber-600" />
                  ) : (
                    <ShieldAlert className="size-4" />
                  )}
                </span>
                <DialogTitle className="text-sm font-extrabold text-[#0a1122]">
                  {confirmAction.type === "purge_all_deleted" && mL.purgeTitle}
                  {confirmAction.type === "delete" &&
                    (isPermanentDelete
                      ? mL.deleteTitle
                      : mL.moveToTrashTitle || t.actions.deleteBtn)}
                  {confirmAction.type === "promote" &&
                    (confirmAction.promoAction === "activate"
                      ? mL.activatePromoTitle
                      : mL.cancelPromoTitle)}
                  {confirmAction.type === "status" &&
                    (confirmAction.newStatus === "active"
                      ? mL.publishConfirmTitle
                      : confirmAction.newStatus === "paused_by_admin"
                        ? mL.pausedByAdminConfirmTitle
                        : confirmAction.newStatus === "pending"
                          ? mL.unpublishConfirmTitle
                          : mL.stageConfirmTitle)}
                </DialogTitle>
              </div>

              <DialogDescription className="text-start text-xs leading-relaxed text-gray-600">
                {confirmAction.type === "purge_all_deleted" && (
                  <>
                    {mL.purgeDescPrefix} ({confirmAction.count}){" "}
                    {mL.purgeDescSuffix}
                  </>
                )}

                {confirmAction.type === "status" && (
                  <>
                    {mL.updateUnitPrefix}{" "}
                    <strong className="text-[#0a1122]">
                      &ldquo;
                      {getPropertyHeadline(
                        confirmAction.property,
                        confirmAction.property.name
                      )}
                      &rdquo;
                    </strong>{" "}
                    {mL.toWord}{" "}
                    <span className="font-bold text-[#105C50]">
                      ({getStatusLabel(confirmAction.newStatus)})
                    </span>
                    {qMark}
                  </>
                )}

                {confirmAction.type === "delete" &&
                  (isPermanentDelete ? (
                    <>
                      {mL.deleteDescPrefix}{" "}
                      <strong className="text-red-600">
                        &ldquo;
                        {getPropertyHeadline(
                          confirmAction.property,
                          confirmAction.property.name
                        )}
                        &rdquo;
                      </strong>{" "}
                      {mL.deleteDescSuffix}
                    </>
                  ) : (
                    <>
                      {mL.moveToTrashDescPrefix || mL.deleteDescPrefix}{" "}
                      <strong className="text-rose-700">
                        &ldquo;
                        {getPropertyHeadline(
                          confirmAction.property,
                          confirmAction.property.name
                        )}
                        &rdquo;
                      </strong>{" "}
                      {mL.moveToTrashDescSuffix || ""}
                    </>
                  ))}

                {confirmAction.type === "promote" &&
                  (confirmAction.promoAction === "activate" ? (
                    <>
                      {mL.selectPromoDuration}{" "}
                      <strong className="text-[#0a1122]">
                        &ldquo;
                        {getPropertyHeadline(
                          confirmAction.property,
                          confirmAction.property.name
                        )}
                        &rdquo;
                      </strong>
                      :
                    </>
                  ) : (
                    <>
                      {mL.confirmCancelPromo}{" "}
                      <strong className="text-[#0a1122]">
                        &ldquo;
                        {getPropertyHeadline(
                          confirmAction.property,
                          confirmAction.property.name
                        )}
                        &rdquo;
                      </strong>
                      {qMark}
                    </>
                  ))}
              </DialogDescription>
            </DialogHeader>

            {isPublishingIncompleteDocs && confirmAction.type === "status" && (
              <div className="mt-3 space-y-2.5 rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-xs">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                  <div>
                    <p className="font-black text-amber-950">
                      {mL.incompleteDocsGuardTitle} ({uploadedCount}/4)
                    </p>
                    <p className="mt-0.5 leading-relaxed font-medium text-amber-900">
                      {mL.incompleteDocsGuardDesc}
                    </p>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-300/80 bg-white px-3 py-2.5 font-extrabold text-[#0f1d40]">
                  <input
                    type="checkbox"
                    checked={allowWaOverride}
                    onChange={(e) =>
                      setConfirmAction({
                        ...confirmAction,
                        allowWhatsAppDocsVerify: e.target.checked,
                      })
                    }
                    className="size-4 accent-[#007a5a]"
                  />
                  <span>{mL.incompleteDocsGuardCheckbox}</span>
                </label>

                {onOpenDocs && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetProp = confirmAction.property
                      onClose()
                      onOpenDocs(targetProp)
                    }}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#007a5a]/30 bg-white py-2 text-[11.5px] font-extrabold text-[#007a5a] transition hover:bg-[#eaf8f2]"
                  >
                    <UploadCloud className="size-3.5" />
                    <span>{mL.incompleteDocsGuardUploadBtn}</span>
                  </button>
                )}
              </div>
            )}

            {confirmAction.type === "promote" &&
              confirmAction.promoAction === "activate" && (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        {
                          id: "super_vip",
                          label: "SUPER VIP",
                          icon: Crown,
                          activeCls:
                            "border-[#ff6437] bg-orange-50 text-[#ff6437]",
                        },
                        {
                          id: "vip_plus",
                          label: "+VIP",
                          icon: Flame,
                          activeCls:
                            "border-[#4f46e5] bg-indigo-50 text-[#4f46e5]",
                        },
                      ] as const
                    ).map((tierOpt) => {
                      const Icon = tierOpt.icon
                      const currentTier =
                        confirmAction.tier ||
                        (confirmAction.property.boost_tier === "vip_plus"
                          ? "vip_plus"
                          : "super_vip")
                      const isSelected = currentTier === tierOpt.id

                      return (
                        <button
                          key={tierOpt.id}
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              ...confirmAction,
                              tier: tierOpt.id,
                            })
                          }
                          className={`flex items-center justify-center gap-1.5 rounded-xl border-2 py-2.5 text-xs font-extrabold transition ${
                            isSelected
                              ? tierOpt.activeCls
                              : "border-gray-200 bg-white text-gray-600"
                          }`}
                        >
                          <Icon className="size-3.5" />
                          <span>{tierOpt.label}</span>
                        </button>
                      )
                    })}
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    {[1, 7, 14, 30].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            ...confirmAction,
                            days: d,
                          })
                        }
                        className={`rounded-xl border py-2 text-xs font-extrabold transition ${
                          confirmAction.days === d
                            ? "border-[#105C50] bg-[#eff9f5] text-[#105C50]"
                            : "border-gray-200 bg-white text-gray-600"
                        }`}
                      >
                        {d} {t.badges.dayWord}
                      </button>
                    ))}
                  </div>
                </div>
              )}

            {confirmAction.type === "status" &&
              (confirmAction.newStatus === "rejected" ||
                confirmAction.newStatus === "pending" ||
                confirmAction.newStatus === "under_review" ||
                confirmAction.newStatus === "paused_by_admin") && (
                <div className="mt-2.5 space-y-1.5">
                  <Textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder={
                      confirmAction.newStatus === "paused_by_admin"
                        ? mL.pausedByAdminReasonPlaceholder
                        : mL.rejectReasonPlaceholder
                    }
                    className="min-h-[70px] rounded-xl text-xs"
                  />
                  <p className="text-[10.5px] font-medium text-slate-500">
                    {mL.statusEmailNotifyHint}
                  </p>
                </div>
              )}

            <DialogFooter className="mt-4 flex flex-row items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={onClose}
                className="h-9 flex-1 rounded-xl text-xs font-bold sm:flex-none"
              >
                {t.actions.cancelBtn}
              </Button>
              <Button
                type="button"
                disabled={isConfirmDisabled}
                onClick={onExecute}
                className={`h-9 flex-1 rounded-xl text-xs font-bold text-white sm:flex-none ${
                  confirmAction.type === "delete" ||
                  confirmAction.type === "purge_all_deleted" ||
                  (confirmAction.type === "status" &&
                    (confirmAction.newStatus === "rejected" ||
                      confirmAction.newStatus === "paused_by_admin"))
                    ? "bg-red-600 hover:bg-red-700"
                    : "bg-[#105C50] hover:bg-[#0c483f]"
                }`}
              >
                {pending ? (
                  <span className="flex items-center justify-center gap-1.5">
                    <Loader2 className="size-3.5 animate-spin" />
                    {t.actions.executingBtn}
                  </span>
                ) : isPublishingIncompleteDocs && allowWaOverride ? (
                  mL.verifyWaAndPublishNowBtn
                ) : (
                  t.actions.confirmBtn
                )}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function PropertyStageTimelineDialog({
  dir,
  t,
  blockedDict,
  data,
  onClose,
  onOpenOffersLog,
}: {
  dir: "rtl" | "ltr"
  t: Record<string, any>
  blockedDict: Record<string, string>
  data: {
    property: SellRequest
    stage: string
    offerId?: string
  } | null
  onClose: () => void
  onOpenOffersLog: (property: SellRequest) => void
}) {
  if (!data) return null

  const mL = (t.modals as Record<string, string>) || {}
  const { property, stage, offerId } = data
  const { stages, currentStepIndex, isExceptionState, exceptionNote } =
    getSixStageTimelineMeta(stage, t)
  const uCode = deriveShortUnitCode(property.id, property.code)
  const headline = getPropertyHeadline(property, property.name)

  return (
    <Dialog open={Boolean(data)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        dir={dir}
        className="max-h-[90vh] w-[93vw] max-w-[470px] overflow-y-auto rounded-2xl p-5 text-start"
      >
        <DialogHeader className="border-b border-slate-100 pb-3 pe-8 text-start">
          <div className="flex flex-wrap items-center gap-2">
            <span
              dir="ltr"
              className="shrink-0 rounded-md bg-[#0f1d40] px-2 py-0.5 font-mono text-[11px] font-bold text-white"
            >
              {uCode}
            </span>
            <DialogTitle className="text-sm font-black text-[#0f1d40] sm:text-base">
              {mL.stageTimelineTitlePrefix} — {headline}
            </DialogTitle>
          </div>
          <DialogDescription className="text-start text-xs text-slate-500">
            {mL.stageTimelineSubtitle}
          </DialogDescription>
        </DialogHeader>

        {isExceptionState && exceptionNote && (
          <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
            ℹ️ {exceptionNote}
          </div>
        )}

        <ol className="relative mt-3 space-y-3 ps-1">
          {stages.map((st, idx) => {
            const isDone = idx < currentStepIndex
            const isCurrent = idx === currentStepIndex
            const isLast = idx === stages.length - 1

            return (
              <li key={st.key} className="relative flex items-start gap-3">
                {!isLast && (
                  <span
                    className={`absolute top-6 start-[11px] h-[calc(100%+4px)] w-[2px] ${
                      isDone ? "bg-[#007a5a]" : "bg-slate-200"
                    }`}
                  />
                )}
                <span
                  className={`relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${
                    isDone
                      ? "bg-[#007a5a] text-white"
                      : isCurrent
                        ? "bg-[#0f1d40] text-white ring-4 ring-emerald-100"
                        : "bg-slate-100 text-slate-400"
                  }`}
                >
                  {isDone ? (
                    <Check className="size-3.5 stroke-[2.6]" />
                  ) : (
                    idx + 1
                  )}
                </span>

                <div
                  className={`flex-1 rounded-xl border px-3 py-2 text-xs ${
                    isCurrent
                      ? "border-[#007a5a] bg-[#eaf8f2]/70"
                      : isDone
                        ? "border-slate-100 bg-slate-50/70"
                        : "border-slate-100 bg-white opacity-75"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span
                      className={`font-extrabold ${
                        isCurrent
                          ? "text-[#0f1d40]"
                          : isDone
                            ? "text-[#007a5a]"
                            : "text-slate-500"
                      }`}
                    >
                      {st.label}
                    </span>

                    {isCurrent && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#007a5a] px-2 py-0.5 text-[9.5px] font-extrabold text-white">
                        {st.owner === "auto" && <Lock className="size-2.5" />}
                        <span>{mL.stageCurrentBadge}</span>
                      </span>
                    )}
                    {isDone && (
                      <span className="text-[10px] font-bold text-[#007a5a]">
                        {mL.stageDoneBadge}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">{st.sub}</p>
                </div>
              </li>
            )
          })}
        </ol>

        <DialogFooter className="mt-4 flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-center sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-9 rounded-xl text-xs font-bold"
          >
            {blockedDict.gotItBtn || t.actions.closeBtn}
          </Button>

          {(stage === "in_deal" || stage === "sold") && offerId ? (
            <Link
              href={`/admin/deals?offerId=${offerId}`}
              onClick={onClose}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#007a5a] px-4 text-xs font-extrabold text-white hover:bg-[#006248]"
            >
              <Handshake className="size-3.5" />
              <span>{blockedDict.openDealBtn}</span>
            </Link>
          ) : stage === "has_offers" || stage === "negotiating" ? (
            <button
              type="button"
              onClick={() => {
                const targetProp = property
                onClose()
                onOpenOffersLog(targetProp)
              }}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#0f1d40] px-4 text-xs font-extrabold text-white hover:bg-[#1e293b]"
            >
              <ClipboardList className="size-3.5 text-emerald-300" />
              <span>{blockedDict.openOffersBtn}</span>
            </button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function PropertyEditDataDialog({
  dir,
  t,
  property,
  onClose,
  onNotice,
}: {
  dir: "rtl" | "ltr"
  t?: Record<string, any>
  property: SellRequest | null
  onClose: () => void
  onNotice?: (msg: { text: string; isError?: boolean }) => void
}) {
  const router = useRouter()
  const { t: dict } = useTranslation()
  const [saving, startSaving] = useTransition()
  const [formError, setFormError] = useState("")
  const mL = (t?.modals as Record<string, string>) || {}
  const paidExceedsContractErr =
    (dict?.sell?.validation as Record<string, string>)?.paidExceedsContract ||
    mL.editSaveError ||
    ""

  const [form, setForm] = useState({
    project_name: "",
    developer_name: "",
    area: "",
    exact_street: "",
    house_number: "",
    cadastral_code: "",
    unit_type: "",
    size: "",
    rooms: "",
    bedrooms: "",
    bathrooms: "",
    floor_number: "",
    total_floors: "",
    finishing: "",
    delivery_status: "",
    contract_price: "",
    paid_amount: "",
    market_price: "",
    installment_amount: "",
    installment_frequency: "",
    years_left: "",
    description: "",
  })

  useEffect(() => {
    setFormError("")
    if (!property) return
    const meta = property.documents?.__unit_meta || {}
    setForm({
      project_name: property.project_name || "",
      developer_name: property.developer_name || meta.developer_name || "",
      area: property.area || meta.area || "",
      exact_street: property.exact_street || meta.exact_street || "",
      house_number: property.house_number || meta.house_number || "",
      cadastral_code: property.cadastral_code || meta.cadastral_code || "",
      unit_type: property.unit_type || meta.unit_type || "",
      size: property.size != null ? String(property.size) : "",
      rooms: property.rooms != null ? String(property.rooms) : "",
      bedrooms: property.bedrooms != null ? String(property.bedrooms) : "",
      bathrooms: property.bathrooms != null ? String(property.bathrooms) : "",
      floor_number:
        property.floor_number != null ? String(property.floor_number) : "",
      total_floors:
        property.total_floors != null ? String(property.total_floors) : "",
      finishing: property.finishing || meta.finishing || "",
      delivery_status: property.delivery_status || meta.delivery_status || "",
      contract_price:
        property.contract_price != null ? String(property.contract_price) : "",
      paid_amount:
        property.paid_amount != null ? String(property.paid_amount) : "",
      market_price:
        property.market_price != null ? String(property.market_price) : "",
      installment_amount:
        property.installment_amount != null
          ? String(property.installment_amount)
          : "",
      installment_frequency:
        property.installment_frequency || meta.installment_frequency || "",
      years_left:
        property.years_left != null ? String(property.years_left) : "",
      description: property.description || "",
    })
  }, [property])

  if (!property) return null

  const uCode = deriveShortUnitCode(property.id, property.code)

  function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!property) return
    setFormError("")

    const toNonNegNum = (v: string): number | null => {
      if (v.trim() === "") return null
      const n = Number(v)
      return Number.isFinite(n) ? Math.max(0, n) : null
    }
    const toNonNegInt = (v: string): number | null => {
      const n = toNonNegNum(v)
      return n !== null ? Math.round(n) : null
    }
    const toFloorInt = (v: string): number | null => {
      if (v.trim() === "") return null
      const n = Number(v)
      return Number.isFinite(n)
        ? Math.max(-3, Math.min(120, Math.round(n)))
        : null
    }

    const contractPriceNum = toNonNegNum(form.contract_price)
    const paidAmountNum = toNonNegNum(form.paid_amount)

    if (
      contractPriceNum !== null &&
      paidAmountNum !== null &&
      contractPriceNum > 0 &&
      paidAmountNum > contractPriceNum
    ) {
      setFormError(paidExceedsContractErr)
      return
    }

    const roomsNum = toNonNegInt(form.rooms)
    const rawBedroomsNum = toNonNegInt(form.bedrooms)
    const bedroomsNum =
      rawBedroomsNum !== null && roomsNum !== null && rawBedroomsNum > roomsNum
        ? roomsNum
        : rawBedroomsNum

    const floorNum = toFloorInt(form.floor_number)
    const rawTotalFloors = toNonNegInt(form.total_floors)
    const totalFloorsNum =
      rawTotalFloors !== null && floorNum !== null && rawTotalFloors < floorNum
        ? Math.max(1, floorNum)
        : rawTotalFloors

    startSaving(async () => {
      const res = await adminUpdatePropertyDataAction({
        propertyId: property.id,
        project_name: form.project_name.trim(),
        developer_name: form.developer_name.trim(),
        area: form.area.trim(),
        exact_street: form.exact_street.trim(),
        house_number: form.house_number.trim(),
        cadastral_code: form.cadastral_code.trim(),
        unit_type: form.unit_type.trim(),
        size: toNonNegNum(form.size),
        rooms: roomsNum,
        bedrooms: bedroomsNum,
        bathrooms: toNonNegInt(form.bathrooms),
        floor_number: floorNum,
        total_floors: totalFloorsNum,
        finishing: form.finishing.trim(),
        delivery_status: form.delivery_status.trim(),
        contract_price: contractPriceNum,
        paid_amount: paidAmountNum,
        market_price: toNonNegNum(form.market_price),
        installment_amount: toNonNegNum(form.installment_amount),
        installment_frequency: form.installment_frequency.trim(),
        years_left: toNonNegInt(form.years_left),
        description: form.description.trim(),
      })

      if (res.success) {
        onNotice?.({ text: `${mL.editSavedSuccess} (${uCode})` })
        router.refresh()
        onClose()
      } else {
        setFormError(res.error || mL.editSaveError)
        onNotice?.({
          text: res.error || mL.editSaveError,
          isError: true,
        })
      }
    })
  }

  const inputCls =
    "h-9 w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 text-xs font-bold text-[#0f1d40] focus:border-[#007a5a] focus:bg-white focus:outline-none"

  return (
    <Dialog
      open={Boolean(property)}
      onOpenChange={(o) => !o && !saving && onClose()}
    >
      <DialogContent
        dir={dir}
        className="max-h-[90vh] w-[95vw] max-w-2xl overflow-y-auto rounded-2xl p-5 text-start"
      >
        <DialogHeader className="border-b border-slate-100 pb-3 text-start">
          <DialogTitle className="flex items-center gap-2 text-sm font-black text-[#0f1d40] sm:text-base">
            <Edit3 className="size-4.5 text-[#007a5a]" />
            <span>{mL.editModalTitle}</span>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-[#0f1d40]">
              {uCode}
            </span>
          </DialogTitle>
          <DialogDescription className="text-start text-xs text-slate-500">
            {mL.editModalDesc}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="mt-3 space-y-4 text-xs">
          {formError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-bold text-red-700">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editProjectLabel}
              </label>
              <input
                value={form.project_name}
                onChange={(e) =>
                  setForm({ ...form, project_name: e.target.value })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editDeveloperLabel}
              </label>
              <input
                value={form.developer_name}
                onChange={(e) =>
                  setForm({ ...form, developer_name: e.target.value })
                }
                className={inputCls}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editAreaLabel}
              </label>
              <input
                value={form.area}
                onChange={(e) => setForm({ ...form, area: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editStreetLabel}
              </label>
              <input
                value={form.exact_street}
                onChange={(e) =>
                  setForm({ ...form, exact_street: e.target.value })
                }
                className={inputCls}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editHouseNoLabel}
              </label>
              <input
                value={form.house_number}
                onChange={(e) =>
                  setForm({ ...form, house_number: e.target.value })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editCadastralLabel}
              </label>
              <input
                dir="ltr"
                value={form.cadastral_code}
                onChange={(e) =>
                  setForm({ ...form, cadastral_code: e.target.value })
                }
                className={inputCls}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editUnitTypeLabel}
              </label>
              <input
                value={form.unit_type}
                onChange={(e) =>
                  setForm({ ...form, unit_type: e.target.value })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editSizeLabel}
              </label>
              <input
                type="number"
                min={0}
                step="any"
                dir="ltr"
                value={form.size}
                onChange={(e) => setForm({ ...form, size: e.target.value })}
                className={inputCls}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editRoomsLabel}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={form.rooms}
                onChange={(e) => setForm({ ...form, rooms: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editBedroomsLabel}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={form.bedrooms}
                onChange={(e) => setForm({ ...form, bedrooms: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editBathroomsLabel}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={form.bathrooms}
                onChange={(e) =>
                  setForm({ ...form, bathrooms: e.target.value })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editFloorLabel}
              </label>
              <input
                type="number"
                min={-3}
                max={120}
                dir="ltr"
                value={form.floor_number}
                onChange={(e) =>
                  setForm({ ...form, floor_number: e.target.value })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editTotalFloorsLabel}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={form.total_floors}
                onChange={(e) =>
                  setForm({ ...form, total_floors: e.target.value })
                }
                className={inputCls}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 rounded-xl border border-emerald-200/70 bg-[#f8faf9] p-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-[#007a5a]">
                {mL.editPaidAmountLabel}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={form.paid_amount}
                onChange={(e) => {
                  setForm({ ...form, paid_amount: e.target.value })
                  setFormError("")
                }}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-600">
                {mL.editContractPriceLabel}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={form.contract_price}
                onChange={(e) => {
                  setForm({ ...form, contract_price: e.target.value })
                  setFormError("")
                }}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-600">
                {mL.editMarketPriceLabel}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={form.market_price}
                onChange={(e) =>
                  setForm({ ...form, market_price: e.target.value })
                }
                className={inputCls}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-600">
                {mL.editInstallmentLabel}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={form.installment_amount}
                onChange={(e) =>
                  setForm({ ...form, installment_amount: e.target.value })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-600">
                {mL.editFrequencyLabel}
              </label>
              <input
                value={form.installment_frequency}
                onChange={(e) =>
                  setForm({ ...form, installment_frequency: e.target.value })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-600">
                {mL.editYearsLeftLabel}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={form.years_left}
                onChange={(e) =>
                  setForm({ ...form, years_left: e.target.value })
                }
                className={inputCls}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editFinishingLabel}
              </label>
              <input
                value={form.finishing}
                onChange={(e) =>
                  setForm({ ...form, finishing: e.target.value })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-500">
                {mL.editDeliveryLabel}
              </label>
              <input
                value={form.delivery_status}
                onChange={(e) =>
                  setForm({ ...form, delivery_status: e.target.value })
                }
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-500">
              {mL.editDescriptionLabel}
            </label>
            <Textarea
              value={form.description}
              onChange={(e) =>
                setForm({ ...form, description: e.target.value })
              }
              className="min-h-[75px] rounded-xl text-xs"
            />
          </div>

          <DialogFooter className="flex flex-row justify-end gap-2 border-t border-slate-100 pt-3">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={onClose}
              className="h-9 rounded-xl text-xs font-bold"
            >
              {t?.actions?.cancelBtn}
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="h-9 rounded-xl bg-[#007a5a] px-5 text-xs font-extrabold text-white hover:bg-[#006248]"
            >
              {saving ? (
                <span className="flex items-center gap-1.5">
                  <Loader2 className="size-3.5 animate-spin" />
                  {mL.editSavingBtn}
                </span>
              ) : (
                mL.editSaveBtn
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}