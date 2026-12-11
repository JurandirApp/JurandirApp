"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import type { OrdersPeriod } from "@/lib/domain/period";

const pillStyle = (active: boolean) =>
  active
    ? { background: "#141821", color: "#EDD8A3" }
    : { background: "#fff", color: "rgba(20,24,33,.6)" };

/** Filtro de período (Hoje / Ontem / 7 dias / intervalo de datas). O intervalo
 *  vira dia operacional no servidor — respeita o "início do dia" do bar. */
export function PeriodFilter({
  value,
  onChange,
}: {
  value: OrdersPeriod;
  onChange: (p: OrdersPeriod) => void;
}) {
  const t = useTranslations("panel.pedidos");
  const [cFrom, setCFrom] = useState("");
  const [cTo, setCTo] = useState("");

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {(
        [
          ["hoje", "periodToday"],
          ["ontem", "periodYesterday"],
          ["d7", "period7d"],
        ] as const
      ).map(([k, key]) => (
        <button
          key={k}
          type="button"
          onClick={() => onChange({ kind: k })}
          className="whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium"
          style={pillStyle(value.kind === k)}
        >
          {t(key)}
        </button>
      ))}
      <div
        className="ml-1 flex items-center gap-1.5 rounded-full border-2 bg-white px-2.5 py-1"
        style={{
          borderColor: value.kind === "custom" ? "#141821" : "rgba(20,24,33,.12)",
        }}
      >
        <Icon name="calendar_month" size={15} className="text-ink/40" />
        <input
          type="date"
          value={cFrom}
          onChange={(e) => setCFrom(e.target.value)}
          aria-label={t("periodFrom")}
          className="w-[112px] bg-transparent text-xs font-medium text-ink/70 outline-none"
        />
        <span className="text-xs text-ink/40">{t("periodTo")}</span>
        <input
          type="date"
          value={cTo}
          onChange={(e) => setCTo(e.target.value)}
          aria-label={t("periodToDate")}
          className="w-[112px] bg-transparent text-xs font-medium text-ink/70 outline-none"
        />
        <button
          type="button"
          disabled={!cFrom || !cTo}
          onClick={() => cFrom && cTo && onChange({ kind: "custom", from: cFrom, to: cTo })}
          className="rounded-full bg-ink px-2.5 py-1 text-[11px] font-bold text-sand disabled:opacity-40"
        >
          {t("periodApply")}
        </button>
      </div>
    </div>
  );
}
