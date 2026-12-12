"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { Toggle } from "@/components/ui/Toggle";
import {
  addCouponPartnerAction,
  couponSettingsAction,
  deleteCouponPartnerAction,
  regenerateCouponAction,
  saveCouponConfigAction,
  setCouponPartnerActiveAction,
} from "@/lib/actions/coupons";
import type { CouponSettings } from "@/lib/db/coupons";
import { COUPON_PCT_MAX, COUPON_PCT_MIN, PARTNER_NAME_MAX, parseCouponPct } from "@/lib/domain/coupon";
import { usePanel } from "../context";

type Result = Awaited<ReturnType<typeof couponSettingsAction>>;

/** Cupom diário de parceiros (Configurações): liga/desliga, % de desconto e a
 *  lista de parceiros com o código DE HOJE de cada um (troca sozinho todo dia). */
export function CouponsCard() {
  const { toast } = usePanel();
  const t = useTranslations("panel.coupons");
  const [s, setS] = useState<CouponSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [pct, setPct] = useState("10");
  const [name, setName] = useState("");
  const [busy, start] = useTransition();
  const tRef = useRef(t);
  const toastRef = useRef(toast);
  useEffect(() => {
    tRef.current = t;
    toastRef.current = toast;
  });

  const apply = (r: Result, okMsg?: string) => {
    if (!r.ok) {
      toast(r.error === "invalid_pct" ? t("errPct") : t("saveError"));
      return false;
    }
    setS(r.settings);
    if (okMsg) toast(okMsg);
    return true;
  };

  useEffect(() => {
    couponSettingsAction()
      .then((r) => {
        if (!r.ok) return toastRef.current(tRef.current("loadError"));
        setS(r.settings);
        setEnabled(r.settings.enabled);
        setPct(String(r.settings.pct).replace(".", ","));
      })
      .catch(() => toastRef.current(tRef.current("loadError")));
  }, []);

  const act = (fn: () => Promise<Result>, okMsg?: string) =>
    start(async () => {
      try {
        apply(await fn(), okMsg);
      } catch {
        toast(t("saveError"));
      }
    });

  const pctNum = parseCouponPct(pct);
  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast(t("copied"));
    } catch {
      /* sem clipboard */
    }
  };

  if (!s) return <p className="m-0 text-sm text-ink/50">{t("loading")}</p>;

  return (
    <div>
      <p className="m-0 -mt-2 mb-3 text-xs text-ink/50">{t("hint")}</p>

      <div className="flex items-center justify-between py-2">
        <div>
          <p className="m-0 text-sm font-medium text-ink/80">{t("toggle")}</p>
          <p className="m-0 text-xs text-ink/50">{t("toggleHint")}</p>
        </div>
        <Toggle checked={enabled} onChange={() => setEnabled(!enabled)} aria-label={t("toggle")} />
      </div>

      <label className="mb-1 mt-3 block text-[11px] font-bold uppercase tracking-wide text-ink/45">{t("pct")}</label>
      <div className="flex items-center gap-2">
        <Input
          inputMode="decimal"
          value={pct}
          onChange={(e) => setPct(e.target.value.replace(/[^\d.,]/g, ""))}
          aria-invalid={pctNum == null}
          className="max-w-[100px]"
        />
        <span className="text-sm font-semibold text-ink/60">%</span>
      </div>
      <p className="m-0 mt-1 text-[11px] text-ink/40">{t("pctHint", { min: COUPON_PCT_MIN, max: COUPON_PCT_MAX })}</p>

      <button
        type="button"
        onClick={() => pctNum != null && act(() => saveCouponConfigAction(enabled, pctNum), t("saved"))}
        disabled={busy || pctNum == null}
        className="mt-3 w-full rounded-xl bg-ink p-3 text-sm font-semibold text-sand disabled:opacity-60"
      >
        {t("save")}
      </button>

      <p className="m-0 mb-1 mt-5 text-[11px] font-bold uppercase tracking-wide text-ink/45">
        {t("partners", { date: s.today.split("-").reverse().join("/") })}
      </p>
      {s.partners.length === 0 && <p className="m-0 mb-2 text-sm text-ink/50">{t("noPartners")}</p>}
      <div className="flex flex-col gap-2">
        {s.partners.map((p) => (
          <div
            key={p.id}
            className={`rounded-xl border-2 border-ink/10 bg-white p-3 ${p.active ? "" : "opacity-60"}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm font-semibold text-ink/85">{p.name}</span>
              <Toggle
                checked={p.active}
                onChange={() => act(() => setCouponPartnerActiveAction(p.id, !p.active))}
                aria-label={t("active", { name: p.name })}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="rounded-lg bg-ink px-2.5 py-1 font-mono text-base font-bold tracking-widest text-sand">
                {p.code}
              </code>
              <button
                type="button"
                onClick={() => copy(p.code)}
                className="flex items-center gap-1 bg-transparent p-0 text-xs font-semibold text-ink/60"
              >
                <Icon name="content_copy" size={14} />
                {t("copy")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(t("regenConfirm", { name: p.name })))
                    act(() => regenerateCouponAction(p.id), t("regenerated"));
                }}
                className="flex items-center gap-1 bg-transparent p-0 text-xs font-semibold text-ink/60"
              >
                <Icon name="autorenew" size={14} />
                {t("regenerate")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(t("deleteConfirm", { name: p.name }))) act(() => deleteCouponPartnerAction(p.id));
                }}
                className="ml-auto flex items-center gap-1 bg-transparent p-0 text-xs font-semibold text-[#dc2626]"
              >
                <Icon name="delete" size={14} />
                {t("delete")}
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 flex gap-2">
        <Input
          value={name}
          maxLength={PARTNER_NAME_MAX}
          placeholder={t("partnerPlaceholder")}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={() =>
            act(async () => {
              const r = await addCouponPartnerAction(name);
              if (r.ok) setName("");
              return r;
            })
          }
          className="flex flex-none items-center gap-1 rounded-xl border-2 border-ink bg-white px-3 text-sm font-semibold text-ink disabled:opacity-50"
        >
          <Icon name="add" size={16} />
          {t("add")}
        </button>
      </div>
      <p className="m-0 mt-2 text-[11px] leading-relaxed text-ink/45">{t("rules")}</p>
    </div>
  );
}
