// Editor da conta dividida (site): regras puras — roda no navegador. A validação
// é SEMPRE a do servidor (`planSplit`); aqui só se monta o rascunho e o corpo.

import { planSplit, type SplitPlanError } from "@/lib/domain/split-plan";
import { computeTotals, splitShares } from "@/lib/domain/pricing";
import type { Share } from "./helpers";

export type EditorUnit = { itemIndex: number; name: string; unitPrice: number };

export type SplitDraft =
  | { mode: "AMOUNTS"; parts: { label: string; amount: number }[] }
  | { mode: "ITEMS"; labels: string[]; owner: (number | null)[] };

export type SplitPaymentBody = {
  kind: "split";
  mode: "AMOUNTS" | "ITEMS";
  shares: { label?: string; amount?: number; items?: { itemIndex: number; units: number }[] }[];
};

const cents = (v: number) => Math.round(v * 100);

/** Totais do pedido — a MESMA conta do servidor (a soma das partes tem que bater
 *  centavo a centavo com o total que ele calcula). */
export const orderTotals = (subtotal: number, platformFeePct: number, serviceFeePct: number) =>
  computeTotals(subtotal, platformFeePct, serviceFeePct);

/** Uma entrada por unidade, na ordem do carrinho (2 chopes = 2 unidades). */
export function expandUnits(items: { name: string; qty: number; unitPrice: number }[]): EditorUnit[] {
  return items.flatMap((it, itemIndex) =>
    Array.from({ length: Math.max(0, Math.floor(it.qty)) }, () => ({ itemIndex, name: it.name, unitPrice: it.unitPrice })),
  );
}

/** Rascunho "dividir igual" (modo valores; o centavo que sobra vai na última). */
export function equalDraft(total: number, n: number): SplitDraft {
  return { mode: "AMOUNTS", parts: splitShares(total, n).map((amount) => ({ label: "", amount })) };
}

/** Quanto falta distribuir (negativo = passou do total). */
export function amountLeft(total: number, draft: Extract<SplitDraft, { mode: "AMOUNTS" }>): number {
  const used = draft.parts.reduce((acc, p) => acc + cents(Number.isFinite(p.amount) ? p.amount : 0), 0);
  return (cents(total) - used) / 100;
}

/** Unidades agrupadas por item, por parte (corpo do modo por item). */
function itemsByPart(draft: Extract<SplitDraft, { mode: "ITEMS" }>, units: EditorUnit[]) {
  return draft.labels.map((_, part) => {
    const map = new Map<number, number>();
    units.forEach((u, k) => {
      if (draft.owner[k] === part) map.set(u.itemIndex, (map.get(u.itemIndex) ?? 0) + 1);
    });
    return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([itemIndex, n]) => ({ itemIndex, units: n }));
  });
}

/** Itens do pedido (qty por item) a partir das unidades. */
function itemsOf(units: EditorUnit[]) {
  const list: { qty: number; unitPrice: number }[] = [];
  for (const u of units) {
    if (!list[u.itemIndex]) list[u.itemIndex] = { qty: 0, unitPrice: u.unitPrice };
    list[u.itemIndex].qty += 1;
  }
  return list;
}

/** Corpo `payment` do pedido dividido, validado pela regra do servidor. */
export function buildSplitPayment(
  draft: SplitDraft,
  units: EditorUnit[],
  total: number,
  subtotal: number,
): { ok: true; payment: SplitPaymentBody } | { ok: false; error: SplitPlanError } {
  const label = (l: string) => (l.trim() ? { label: l.trim().slice(0, 30) } : {});
  const shares =
    draft.mode === "AMOUNTS"
      ? draft.parts.map((p) => ({ ...label(p.label), amount: p.amount }))
      : itemsByPart(draft, units).map((items, i) => ({ ...label(draft.labels[i] ?? ""), items }));
  if (draft.mode === "ITEMS" && draft.owner.some((o) => o === null)) return { ok: false, error: "itemsUnassigned" };
  const plan = planSplit({ mode: draft.mode, total, subtotal, items: itemsOf(units), shares });
  if (!plan.ok) return plan;
  return { ok: true, payment: { kind: "split", mode: draft.mode, shares } };
}

/** Valor de cada parte ao vivo. Por item: itens × (total / subtotal); com o
 *  rascunho completo, o valor exato do servidor (centavo na última). */
export function draftAmounts(draft: SplitDraft, units: EditorUnit[], total: number, subtotal: number): number[] {
  if (draft.mode === "AMOUNTS") return draft.parts.map((p) => p.amount);
  const built = buildSplitPayment(draft, units, total, subtotal);
  if (built.ok) {
    const plan = planSplit({ mode: "ITEMS", total, subtotal, items: itemsOf(units), shares: built.payment.shares });
    if (plan.ok) return plan.amounts;
  }
  const totalC = cents(total);
  const subtotalC = cents(subtotal);
  return draft.labels.map((_, part) => {
    const itemC = units.reduce((acc, u, k) => acc + (draft.owner[k] === part ? cents(u.unitPrice) : 0), 0);
    return subtotalC > 0 ? Math.round((itemC * totalC) / subtotalC) / 100 : 0;
  });
}

/** Rascunho a partir das partes já criadas (edição por quem abriu). */
export function draftFromShares(shares: Share[], units: EditorUnit[], mode: "AMOUNTS" | "ITEMS"): SplitDraft {
  if (mode === "AMOUNTS") return { mode, parts: shares.map((s) => ({ label: s.label ?? "", amount: s.amount })) };
  const owner: (number | null)[] = units.map(() => null);
  shares.forEach((s, part) => {
    for (const u of s.items ?? []) {
      let left = u.units;
      units.forEach((unit, k) => {
        if (left > 0 && unit.itemIndex === u.itemIndex && owner[k] === null) {
          owner[k] = part;
          left -= 1;
        }
      });
    }
  });
  return { mode, labels: shares.map((s) => s.label ?? ""), owner };
}
