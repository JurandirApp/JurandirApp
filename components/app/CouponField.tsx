"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { useApp } from "./context";

/** "Tenho um cupom": campo do cupom diário de parceiro no checkout. */
export function CouponField() {
  const { coupon, applyCoupon, clearCoupon } = useApp();
  const t = useTranslations("app");
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  if (coupon) {
    return (
      <div className="mb-4 flex items-center gap-2 rounded-xl border-2 border-[#bbf7d0] bg-[#f0fdf4] px-3 py-2.5 text-sm">
        <Icon name="sell" size={17} className="text-[#15803d]" />
        <span className="min-w-0 flex-1 text-[#166534]">
          {t("couponApplied", { partner: coupon.partner, pct: coupon.pct })}
        </span>
        <button
          type="button"
          onClick={clearCoupon}
          className="bg-transparent p-0 text-xs font-semibold text-[#166534] underline"
        >
          {t("couponRemove")}
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mb-4 flex items-center gap-1.5 bg-transparent p-0 text-sm font-semibold text-coral-emph"
      >
        <Icon name="sell" size={16} />
        {t("couponHave")}
      </button>
    );
  }

  const submit = async () => {
    if (!code.trim() || busy) return;
    setBusy(true);
    setError(false);
    const ok = await applyCoupon(code);
    setBusy(false);
    if (ok) setCode("");
    else setError(true);
  };

  return (
    <div className="mb-4">
      <div className="flex gap-2">
        <input
          value={code}
          onChange={(e) => {
            setCode(e.target.value.toUpperCase());
            setError(false);
          }}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder={t("couponPlaceholder")}
          aria-label={t("couponPlaceholder")}
          autoCapitalize="characters"
          autoComplete="off"
          maxLength={30}
          className="min-w-0 flex-1 rounded-xl border-2 border-[#e2e8f0] bg-white px-3 py-2.5 text-sm uppercase tracking-wider outline-none focus:border-coral"
        />
        <button
          type="button"
          onClick={submit}
          disabled={busy || !code.trim()}
          className="rounded-xl bg-ink px-4 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? t("couponChecking") : t("couponApply")}
        </button>
      </div>
      {error && <p className="m-0 mt-1.5 text-xs text-[#dc2626]">{t("couponInvalid")}</p>}
    </div>
  );
}
