// Conta dividida flexível — regras puras de como a conta vira partes.
// Ver docs/superpowers/specs/2026-12-01-conta-dividida-flexivel-design.md.
// Tudo em centavos: nunca arredonda "escondido" — se os valores digitados não
// fecham o total, recusa.

import { splitShares } from "./pricing";

export type SplitMode = "EQUAL" | "AMOUNTS" | "ITEMS";

/** Unidades de um item do pedido (índice em `items[]`) que vão pra uma parte. */
export type ItemUnit = { itemIndex: number; units: number };

export type SharePlanInput = { label?: string; amount?: number; items?: ItemUnit[] };

export type SplitPlanError = "count" | "sum" | "min" | "itemsUnassigned" | "itemsOver" | "itemsMissing";

export const MIN_SHARE = 5;
export const MAX_SHARES = 8;

const cents = (v: number) => Math.round(v * 100);

/**
 * Valores de cada parte. `total` = o que o cliente paga (subtotal + taxas);
 * no modo por item, cada parte paga os seus itens × (total / subtotal), com o
 * centavo que sobra na última parte.
 */
export function planSplit(args: {
  mode: SplitMode;
  total: number;
  subtotal: number;
  items: { qty: number; unitPrice: number }[];
  shares: SharePlanInput[];
}): { ok: true; amounts: number[] } | { ok: false; error: SplitPlanError } {
  const { mode, shares, items } = args;
  const n = shares.length;
  if (n < 2 || n > MAX_SHARES) return { ok: false, error: "count" };
  const totalC = cents(args.total);

  let amountsC: number[];
  if (mode === "EQUAL") {
    amountsC = splitShares(args.total, n).map(cents);
  } else if (mode === "AMOUNTS") {
    if (shares.some((s) => typeof s.amount !== "number" || !Number.isFinite(s.amount) || s.amount <= 0)) {
      return { ok: false, error: "sum" };
    }
    amountsC = shares.map((s) => cents(s.amount as number));
    if (amountsC.reduce((a, b) => a + b, 0) !== totalC) return { ok: false, error: "sum" };
  } else {
    // Por item: toda parte precisa de itens válidos; toda unidade do pedido, de um dono.
    const used = items.map(() => 0);
    for (const s of shares) {
      const list = s.items ?? [];
      if (list.length === 0) return { ok: false, error: "itemsMissing" };
      for (const u of list) {
        if (!Number.isInteger(u.itemIndex) || u.itemIndex < 0 || u.itemIndex >= items.length) {
          return { ok: false, error: "itemsMissing" };
        }
        if (!Number.isInteger(u.units) || u.units <= 0) return { ok: false, error: "itemsMissing" };
        used[u.itemIndex] += u.units;
      }
    }
    if (used.some((q, i) => q > items[i].qty)) return { ok: false, error: "itemsOver" };
    if (used.some((q, i) => q < items[i].qty)) return { ok: false, error: "itemsUnassigned" };
    const subtotalC = cents(args.subtotal);
    const itemC = shares.map((s) =>
      (s.items ?? []).reduce((acc, u) => acc + cents(items[u.itemIndex].unitPrice) * u.units, 0),
    );
    amountsC = [];
    let usedC = 0;
    for (let i = 0; i < n - 1; i++) {
      const c = subtotalC > 0 ? Math.round((itemC[i] * totalC) / subtotalC) : 0;
      amountsC.push(c);
      usedC += c;
    }
    amountsC.push(totalC - usedC);
  }

  if (amountsC.some((c) => c < MIN_SHARE * 100)) return { ok: false, error: "min" };
  return { ok: true, amounts: amountsC.map((c) => c / 100) };
}

// Sem 0/O/1/I (fácil de ler em voz alta e de digitar).
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Código público do link da parte (`/pagar/<code>`), 6 caracteres. `rand`
 *  (0 ≤ r < 1) só pra teste; sem ele usa o `crypto` web (servidor e navegador).
 *  Viés do módulo é desprezível (32 divide 2^32). */
export function newShareCode(rand?: () => number): string {
  let out = "";
  for (let i = 0; i < 6; i++) {
    const idx = rand
      ? Math.floor(rand() * ALPHABET.length)
      : globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % ALPHABET.length;
    out += ALPHABET[idx];
  }
  return out;
}
