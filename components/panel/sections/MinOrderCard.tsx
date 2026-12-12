"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { Input, Textarea } from "@/components/ui/Input";
import { Toggle } from "@/components/ui/Toggle";
import { saveMinOrderAction } from "@/lib/actions/panel";
import {
  DEFAULT_MIN_ORDER_MESSAGE,
  minOrderText,
  type MinOrderMode,
  type MinOrderSettings,
} from "@/lib/domain/min-order";
import { money } from "@/lib/panel/helpers";
import { usePanel } from "../context";

/** Consumo mínimo por pedido (Configurações): liga/desliga, valor, modo (só
 *  avisar ou bloquear pedido abaixo do mínimo) e texto do aviso ao cliente. */
export function MinOrderCard({
  initial,
  onSaved,
}: {
  initial: MinOrderSettings;
  onSaved: (s: MinOrderSettings) => void;
}) {
  const { toast } = usePanel();
  const t = useTranslations("panel.minOrder");
  const [enabled, setEnabled] = useState(initial.enabled);
  const [amount, setAmount] = useState(String(initial.amount).replace(".", ","));
  const [mode, setMode] = useState<MinOrderMode>(initial.mode);
  const [message, setMessage] = useState(initial.message);
  const [saving, startSaving] = useTransition();

  const amountNum = Number(amount.replace(/\./g, "").replace(",", "."));
  const valid = Number.isFinite(amountNum) && amountNum > 0;
  const preview = minOrderText(
    { amount: valid ? amountNum : 0, mode, message: message.trim() || DEFAULT_MIN_ORDER_MESSAGE },
    money,
  );

  const save = () =>
    startSaving(async () => {
      try {
        const r = await saveMinOrderAction({ enabled, amount: amountNum, mode, message });
        if (r.ok && r.settings) {
          onSaved(r.settings);
          toast(t("saved"));
        } else toast(t("saveError"));
      } catch {
        toast(t("saveError"));
      }
    });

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

      <div className={enabled ? "" : "pointer-events-none opacity-50"} aria-disabled={!enabled}>
        <label className="mb-1 mt-3 block text-[11px] font-bold uppercase tracking-wide text-ink/45">
          {t("amount")}
        </label>
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-ink/60">R$</span>
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
            aria-invalid={!valid}
            className="max-w-[160px]"
          />
        </div>

        <p className="m-0 mb-1 mt-4 text-[11px] font-bold uppercase tracking-wide text-ink/45">{t("mode")}</p>
        <div className="flex flex-col gap-2">
          {(["warn", "block"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className="flex items-start gap-2 rounded-xl border-2 p-3 text-left"
              style={{ borderColor: mode === m ? "#141821" : "rgba(20,24,33,.12)", background: "#fff" }}
            >
              <Icon
                name={mode === m ? "radio_button_checked" : "radio_button_unchecked"}
                size={18}
                className="mt-px flex-none text-ink"
              />
              <span>
                <span className="block text-sm font-semibold text-ink/85">{t(`mode_${m}`)}</span>
                <span className="block text-xs text-ink/50">{t(`mode_${m}Hint`)}</span>
              </span>
            </button>
          ))}
        </div>

        <label className="mb-1 mt-4 block text-[11px] font-bold uppercase tracking-wide text-ink/45">
          {t("message")}
        </label>
        <Textarea rows={2} maxLength={200} value={message} onChange={(e) => setMessage(e.target.value)} />
        <p className="m-0 mt-1 text-[11px] text-ink/40">{t("messageHint")}</p>

        <p className="m-0 mb-1 mt-4 text-[11px] font-bold uppercase tracking-wide text-ink/45">{t("preview")}</p>
        <p className="m-0 flex items-start gap-2 rounded-xl bg-[#fff7ed] px-3 py-2.5 text-sm font-medium text-[#9a3412]">
          <Icon name="info" size={16} className="mt-0.5 flex-none" />
          {preview}
        </p>
      </div>

      <button
        type="button"
        onClick={save}
        disabled={saving || (enabled && !valid)}
        className="mt-4 w-full rounded-xl bg-ink p-3 text-sm font-semibold text-sand disabled:opacity-60"
      >
        {saving ? t("saving") : t("save")}
      </button>
    </div>
  );
}
