"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { money } from "@/lib/panel/helpers";
import { MAX_SHARES } from "@/lib/domain/split-plan";
import {
  amountLeft,
  draftAmounts,
  equalDraft,
  type EditorUnit,
  type SplitDraft,
} from "@/lib/app/split-editor";

const MIN_PARTS = 2;

/** Converte o texto digitado ("15", "15,5", "15.50") em reais; inválido → 0. */
function parseMoney(text: string): number {
  const v = Number(text.replace(/[^\d,.]/g, "").replace(",", "."));
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

/** Editor da conta dividida: valores livres (com atalho "dividir igual") ou por
 *  item (cada unidade escolhe a sua pessoa). A validação final é a do servidor
 *  (`buildSplitPayment` no checkout); aqui só a ajuda ao vivo. */
export function SplitEditor({
  units,
  total,
  subtotal,
  draft,
  onChange,
}: {
  units: EditorUnit[];
  total: number;
  subtotal: number;
  draft: SplitDraft;
  onChange: (d: SplitDraft) => void;
}) {
  const t = useTranslations("app.split");
  const n = draft.mode === "AMOUNTS" ? draft.parts.length : draft.labels.length;
  const labels = draft.mode === "AMOUNTS" ? draft.parts.map((p) => p.label) : draft.labels;
  const amounts = draftAmounts(draft, units, total, subtotal);

  const toMode = (mode: SplitDraft["mode"]) => {
    if (mode === draft.mode) return;
    if (mode === "AMOUNTS") {
      const eq = equalDraft(total, n);
      onChange(eq.mode === "AMOUNTS" ? { mode, parts: eq.parts.map((p, i) => ({ ...p, label: labels[i] ?? "" })) } : eq);
    } else {
      onChange({ mode, labels, owner: units.map(() => null) });
    }
  };

  const setCount = (next: number) => {
    const k = Math.min(MAX_SHARES, Math.max(MIN_PARTS, next));
    if (k === n) return;
    if (draft.mode === "AMOUNTS") {
      const eq = equalDraft(total, k);
      onChange(eq.mode === "AMOUNTS" ? { mode: "AMOUNTS", parts: eq.parts.map((p, i) => ({ ...p, label: labels[i] ?? "" })) } : eq);
    } else {
      onChange({
        mode: "ITEMS",
        labels: Array.from({ length: k }, (_, i) => labels[i] ?? ""),
        owner: draft.owner.map((o) => (o !== null && o < k ? o : null)),
      });
    }
  };

  const setLabel = (i: number, label: string) => {
    const l = label.slice(0, 30);
    if (draft.mode === "AMOUNTS") onChange({ ...draft, parts: draft.parts.map((p, j) => (j === i ? { ...p, label: l } : p)) });
    else onChange({ ...draft, labels: draft.labels.map((x, j) => (j === i ? l : x)) });
  };

  const partName = (i: number) => labels[i]?.trim() || t("part", { n: i + 1 });

  return (
    <div className="rounded-2xl bg-white p-4" style={{ boxShadow: "0 4px 12px -6px rgba(12,67,71,.15)" }}>
      <p className="m-0 mb-3 text-xs text-ink/60">{t("intro")}</p>

      {/* Modo */}
      <div className="mb-3 flex gap-1 rounded-xl bg-[#f1f5f9] p-1">
        {(["AMOUNTS", "ITEMS"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => toMode(m)}
            className="flex-1 rounded-lg py-1.5 text-[13px] font-semibold"
            style={{
              background: draft.mode === m ? "#fff" : "transparent",
              color: draft.mode === m ? "#141821" : "rgba(20,24,33,.55)",
              boxShadow: draft.mode === m ? "0 1px 3px rgba(0,0,0,.1)" : "none",
            }}
          >
            {m === "AMOUNTS" ? t("byAmounts") : t("byItems")}
          </button>
        ))}
      </div>

      {/* Quantas pessoas */}
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-semibold text-ink/70">{t("parts", { n })}</span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setCount(n - 1)}
            disabled={n <= MIN_PARTS}
            aria-label={t("removePart")}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f1f5f9] disabled:opacity-40"
          >
            <Icon name="remove" size={14} />
          </button>
          <span className="w-4 text-center font-bold">{n}</span>
          <button
            type="button"
            onClick={() => setCount(n + 1)}
            disabled={n >= MAX_SHARES}
            aria-label={t("addPart")}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-coral text-white disabled:opacity-40"
          >
            <Icon name="add" size={14} />
          </button>
        </div>
      </div>

      {draft.mode === "AMOUNTS" ? (
        <AmountsList draft={draft} total={total} onChange={onChange} setLabel={setLabel} t={t} />
      ) : (
        <>
          <p className="m-0 mb-2 text-xs text-[#94a3b8]">{t("itemsHint")}</p>
          <div className="mb-3 flex flex-col gap-1.5">
            {units.map((u, k) => (
              <div key={k} className="flex items-center gap-2 rounded-xl border border-[#e2e8f0] px-2.5 py-2">
                <span className="min-w-0 flex-1 truncate text-sm">{u.name}</span>
                <span className="flex flex-shrink-0 gap-1">
                  {Array.from({ length: n }, (_, part) => {
                    const sel = draft.owner[k] === part;
                    return (
                      <button
                        key={part}
                        type="button"
                        aria-label={partName(part)}
                        aria-pressed={sel}
                        onClick={() =>
                          onChange({ ...draft, owner: draft.owner.map((o, j) => (j === k ? (sel ? null : part) : o)) })
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold"
                        style={{ background: sel ? "#FF6B4A" : "#f1f5f9", color: sel ? "#fff" : "#475569" }}
                      >
                        {part + 1}
                      </button>
                    );
                  })}
                </span>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-1.5">
            {draft.labels.map((label, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[#f1f5f9] text-xs font-bold">
                  {i + 1}
                </span>
                <input
                  value={label}
                  onChange={(e) => setLabel(i, e.target.value)}
                  placeholder={t("nickPh")}
                  maxLength={30}
                  className="min-w-0 flex-1 rounded-lg border border-[#e2e8f0] px-2.5 py-1.5 text-sm outline-none focus:border-ink"
                />
                <span className="w-24 text-right text-sm font-semibold">{money(amounts[i] ?? 0)}</span>
              </div>
            ))}
          </div>
          {draft.owner.some((o) => o === null) && (
            <p className="m-0 mt-2 text-xs font-semibold text-[#d97706]">
              {t("unassigned", { n: draft.owner.filter((o) => o === null).length })}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function AmountsList({
  draft,
  total,
  onChange,
  setLabel,
  t,
}: {
  draft: Extract<SplitDraft, { mode: "AMOUNTS" }>;
  total: number;
  onChange: (d: SplitDraft) => void;
  setLabel: (i: number, label: string) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const left = amountLeft(total, draft);
  // Os campos não são controlados (digitar "15," não pode virar "15,00" no meio);
  // "Dividir igual" / mudar o nº de pessoas os recria com os valores novos.
  const [nonce, setNonce] = useState(0);
  return (
    <>
      <div className="flex flex-col gap-1.5">
        {draft.parts.map((p, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[#f1f5f9] text-xs font-bold">
              {i + 1}
            </span>
            <input
              value={p.label}
              onChange={(e) => setLabel(i, e.target.value)}
              placeholder={t("nickPh")}
              maxLength={30}
              className="min-w-0 flex-1 rounded-lg border border-[#e2e8f0] px-2.5 py-1.5 text-sm outline-none focus:border-ink"
            />
            <span className="flex w-28 flex-shrink-0 items-center rounded-lg border border-[#e2e8f0] px-2 focus-within:border-ink">
              <span className="text-xs text-ink/50">R$</span>
              <input
                inputMode="decimal"
                aria-label={t("part", { n: i + 1 })}
                defaultValue={p.amount ? p.amount.toFixed(2).replace(".", ",") : ""}
                key={`${i}-${draft.parts.length}-${nonce}`}
                onChange={(e) =>
                  onChange({
                    ...draft,
                    parts: draft.parts.map((x, j) => (j === i ? { ...x, amount: parseMoney(e.target.value) } : x)),
                  })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
                className="w-full min-w-0 border-0 bg-transparent px-1 py-1.5 text-right text-sm font-semibold outline-none"
              />
            </span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between">
        <span
          className="text-xs font-semibold"
          style={{ color: left === 0 ? "#059669" : left > 0 ? "#d97706" : "#b91c1c" }}
        >
          {left === 0 ? t("ok") : left > 0 ? t("left", { amount: money(left) }) : t("over", { amount: money(-left) })}
        </span>
        <button
          type="button"
          onClick={() => {
            const eq = equalDraft(total, draft.parts.length);
            setNonce((x) => x + 1);
            if (eq.mode === "AMOUNTS") onChange({ mode: "AMOUNTS", parts: eq.parts.map((x, i) => ({ ...x, label: draft.parts[i]?.label ?? "" })) });
          }}
          className="rounded-full border border-[#e2e8f0] px-3 py-1 text-xs font-semibold text-ink/70"
        >
          {t("equal")}
        </button>
      </div>
    </>
  );
}
