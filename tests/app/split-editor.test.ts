import { describe, it, expect } from "vitest";
import {
  amountLeft,
  buildSplitPayment,
  draftAmounts,
  draftFromShares,
  equalDraft,
  expandUnits,
  orderTotals,
  type SplitDraft,
} from "@/lib/app/split-editor";
import { computeTotals } from "@/lib/domain/pricing";

const items = [
  { name: "Chopp", qty: 2, unitPrice: 12 },
  { name: "Porção", qty: 1, unitPrice: 40 },
];
const units = expandUnits(items); // 3 unidades

describe("editor da conta dividida (regras puras)", () => {
  it("expandUnits: uma entrada por unidade", () => {
    expect(units.map((u) => u.itemIndex)).toEqual([0, 0, 1]);
    expect(units[2]).toEqual({ itemIndex: 1, name: "Porção", unitPrice: 40 });
  });

  it("valores: falta distribuir e payment válido", () => {
    const d: SplitDraft = {
      mode: "AMOUNTS",
      parts: [
        { label: "Ana", amount: 15 },
        { label: "", amount: 25 },
        { label: "", amount: 20 },
        { label: "", amount: 40 },
      ],
    };
    expect(amountLeft(100, d)).toBe(0);
    expect(buildSplitPayment(d, units, 100, 100)).toEqual({
      ok: true,
      payment: {
        kind: "split",
        mode: "AMOUNTS",
        shares: [{ label: "Ana", amount: 15 }, { amount: 25 }, { amount: 20 }, { amount: 40 }],
      },
    });
  });

  it("valores: falta e passou", () => {
    expect(amountLeft(100, { mode: "AMOUNTS", parts: [{ label: "", amount: 60 }, { label: "", amount: 30 }] })).toBe(10);
    expect(amountLeft(100, { mode: "AMOUNTS", parts: [{ label: "", amount: 60.01 }, { label: "", amount: 40 }] })).toBe(-0.01);
  });

  it("valores: soma errada → sum; parte abaixo de R$ 5 → min", () => {
    expect(
      buildSplitPayment({ mode: "AMOUNTS", parts: [{ label: "", amount: 60 }, { label: "", amount: 30 }] }, units, 100, 100),
    ).toEqual({ ok: false, error: "sum" });
    expect(
      buildSplitPayment({ mode: "AMOUNTS", parts: [{ label: "", amount: 97 }, { label: "", amount: 3 }] }, units, 100, 100),
    ).toEqual({ ok: false, error: "min" });
  });

  it("total quebrado: equalDraft(100, 3) soma exatamente 100 (33,33 + 33,33 + 33,34)", () => {
    const d = equalDraft(100, 3);
    expect(d.mode === "AMOUNTS" && d.parts.map((p) => p.amount)).toEqual([33.33, 33.33, 33.34]);
    expect(buildSplitPayment(d, units, 100, 100).ok).toBe(true);
  });

  it("itens: chopp repartido por unidade; agrupa por itemIndex", () => {
    const d: SplitDraft = { mode: "ITEMS", labels: ["", ""], owner: [0, 1, 1] };
    expect(buildSplitPayment(d, units, 64, 64)).toEqual({
      ok: true,
      payment: {
        kind: "split",
        mode: "ITEMS",
        shares: [
          { items: [{ itemIndex: 0, units: 1 }] },
          { items: [{ itemIndex: 0, units: 1 }, { itemIndex: 1, units: 1 }] },
        ],
      },
    });
  });

  it("itens: unidade sem dono → itemsUnassigned", () => {
    expect(buildSplitPayment({ mode: "ITEMS", labels: ["", ""], owner: [0, null, 1] }, units, 64, 64)).toEqual({
      ok: false,
      error: "itemsUnassigned",
    });
  });

  it("draftAmounts: valores ao vivo por item (com taxas) e parte vazia = 0", () => {
    expect(draftAmounts({ mode: "ITEMS", labels: ["", ""], owner: [0, 1, 1] }, units, 70.4, 64)).toEqual([13.2, 57.2]);
    expect(draftAmounts({ mode: "ITEMS", labels: ["", "", ""], owner: [0, 0, null] }, units, 70.4, 64)).toEqual([26.4, 0, 0]);
  });

  it("draftFromShares: reconstrói valores e dono de cada unidade", () => {
    const back = draftFromShares(
      [
        { m: null, amount: 13.2, label: "Ana", items: [{ itemIndex: 0, units: 1 }] },
        { m: null, amount: 57.2, items: [{ itemIndex: 0, units: 1 }, { itemIndex: 1, units: 1 }] },
      ],
      units,
      "ITEMS",
    );
    expect(back).toEqual({ mode: "ITEMS", labels: ["Ana", ""], owner: [0, 1, 1] });
    expect(draftFromShares([{ m: null, amount: 60, label: "Ana" }, { m: null, amount: 40 }], units, "AMOUNTS")).toEqual({
      mode: "AMOUNTS",
      parts: [
        { label: "Ana", amount: 60 },
        { label: "", amount: 40 },
      ],
    });
  });

  it("orderTotals é a conta do servidor (computeTotals)", () => {
    expect(orderTotals(64, 8, 10)).toEqual(computeTotals(64, 8, 10));
  });
});
