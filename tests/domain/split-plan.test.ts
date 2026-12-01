import { describe, it, expect } from "vitest";
import { planSplit, newShareCode, MIN_SHARE, MAX_SHARES } from "@/lib/domain/split-plan";

const none: { qty: number; unitPrice: number }[] = [];

describe("planSplit — valores livres", () => {
  it("15 + 25 + 20 + 40 de uma conta de 100", () => {
    expect(
      planSplit({ mode: "AMOUNTS", total: 100, subtotal: 100, items: none, shares: [{ amount: 15 }, { amount: 25 }, { amount: 20 }, { amount: 40 }] }),
    ).toEqual({ ok: true, amounts: [15, 25, 20, 40] });
  });

  it("soma que não fecha (33,33 × 3 de 100) é recusada, sem arredondar escondido", () => {
    expect(
      planSplit({ mode: "AMOUNTS", total: 100, subtotal: 100, items: none, shares: [{ amount: 33.33 }, { amount: 33.33 }, { amount: 33.33 }] }),
    ).toEqual({ ok: false, error: "sum" });
  });

  it("parte abaixo do mínimo de R$ 5 é recusada", () => {
    expect(MIN_SHARE).toBe(5);
    expect(planSplit({ mode: "AMOUNTS", total: 100, subtotal: 100, items: none, shares: [{ amount: 96 }, { amount: 4 }] })).toEqual({
      ok: false,
      error: "min",
    });
  });

  it("menos de 2 ou mais de 8 partes é recusado", () => {
    expect(MAX_SHARES).toBe(8);
    expect(planSplit({ mode: "AMOUNTS", total: 100, subtotal: 100, items: none, shares: [{ amount: 100 }] })).toEqual({ ok: false, error: "count" });
    expect(planSplit({ mode: "EQUAL", total: 100, subtotal: 100, items: none, shares: Array.from({ length: 9 }, () => ({})) })).toEqual({
      ok: false,
      error: "count",
    });
  });

  it("valor faltando numa parte é recusado", () => {
    expect(planSplit({ mode: "AMOUNTS", total: 100, subtotal: 100, items: none, shares: [{ amount: 50 }, {}] })).toEqual({ ok: false, error: "sum" });
  });
});

describe("planSplit — igual", () => {
  it("100 em 3 → 33,33 / 33,33 / 33,34", () => {
    expect(planSplit({ mode: "EQUAL", total: 100, subtotal: 100, items: none, shares: [{}, {}, {}] })).toEqual({
      ok: true,
      amounts: [33.33, 33.33, 33.34],
    });
  });
});

describe("planSplit — por item", () => {
  // 2 chopes de 10 (repartidos) + porção de 30; subtotal 50, total com taxas 55.
  const items = [
    { qty: 2, unitPrice: 10 },
    { qty: 1, unitPrice: 30 },
  ];

  it("cada um paga o que pediu, com as taxas proporcionais", () => {
    expect(
      planSplit({
        mode: "ITEMS",
        total: 55,
        subtotal: 50,
        items,
        shares: [
          { items: [{ itemIndex: 0, units: 1 }, { itemIndex: 1, units: 1 }] },
          { items: [{ itemIndex: 0, units: 1 }] },
        ],
      }),
    ).toEqual({ ok: true, amounts: [44, 11] });
  });

  it("item sem dono é recusado", () => {
    expect(
      planSplit({
        mode: "ITEMS",
        total: 55,
        subtotal: 50,
        items,
        shares: [{ items: [{ itemIndex: 0, units: 1 }] }, { items: [{ itemIndex: 1, units: 1 }] }],
      }),
    ).toEqual({ ok: false, error: "itemsUnassigned" });
  });

  it("mais unidades do que o pedido tem é recusado", () => {
    expect(
      planSplit({
        mode: "ITEMS",
        total: 55,
        subtotal: 50,
        items,
        shares: [
          { items: [{ itemIndex: 0, units: 2 }, { itemIndex: 1, units: 1 }] },
          { items: [{ itemIndex: 0, units: 1 }] },
        ],
      }),
    ).toEqual({ ok: false, error: "itemsOver" });
  });

  it("parte sem itens ou item inexistente é recusado", () => {
    expect(
      planSplit({ mode: "ITEMS", total: 55, subtotal: 50, items, shares: [{ items: [{ itemIndex: 0, units: 2 }, { itemIndex: 1, units: 1 }] }, { items: [] }] }),
    ).toEqual({ ok: false, error: "itemsMissing" });
    expect(
      planSplit({ mode: "ITEMS", total: 55, subtotal: 50, items, shares: [{ items: [{ itemIndex: 0, units: 2 }, { itemIndex: 1, units: 1 }] }, { items: [{ itemIndex: 7, units: 1 }] }] }),
    ).toEqual({ ok: false, error: "itemsMissing" });
  });

  it("centavos que sobram do rateio vão na última parte e a soma bate o total", () => {
    const r = planSplit({
      mode: "ITEMS",
      total: 33.37,
      subtotal: 30,
      items: [{ qty: 3, unitPrice: 10 }],
      shares: [
        { items: [{ itemIndex: 0, units: 1 }] },
        { items: [{ itemIndex: 0, units: 1 }] },
        { items: [{ itemIndex: 0, units: 1 }] },
      ],
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(Math.round(r.amounts.reduce((a, b) => a + b, 0) * 100)).toBe(3337);
  });
});

describe("newShareCode", () => {
  it("6 caracteres sem 0/O/1/I", () => {
    expect(newShareCode(() => 0)).toBe("AAAAAA");
    for (let i = 0; i < 50; i++) expect(newShareCode()).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  });
});
