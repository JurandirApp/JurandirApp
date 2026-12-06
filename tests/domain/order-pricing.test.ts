import { describe, it, expect } from "vitest";
import { priceOrderItems, type PricingMenuItem } from "@/lib/domain/order-pricing";

const heineken: PricingMenuItem = {
  id: "m1",
  name: "Heineken",
  price: 12,
  active: true,
  optionGroups: [],
};
const burger: PricingMenuItem = {
  id: "m2",
  name: "Burger",
  price: 30,
  active: true,
  optionGroups: [
    {
      name: "Adicionais",
      maxSelect: 3,
      options: [
        { name: "Bacon", priceDelta: 5, active: true },
        { name: "Queijo", priceDelta: 3.5, active: true },
        { name: "Ovo", priceDelta: 2, active: false },
      ],
    },
    {
      name: "Ponto",
      maxSelect: 1,
      options: [
        { name: "Mal passado", priceDelta: 0, active: true },
        { name: "Sem pão", priceDelta: -4, active: true },
      ],
    },
  ],
};
const menu = new Map([heineken, burger].map((m) => [m.id, m]));

describe("priceOrderItems — o preço vem do cardápio, nunca do cliente", () => {
  it("ignora o preço e o nome mandados pelo cliente", () => {
    const r = priceOrderItems(
      [{ menuItemId: "m1", name: "Água", qty: 10, unitPrice: 0.01 }],
      menu,
    );
    expect(r).toEqual({
      ok: true,
      items: [{ menuItemId: "m1", name: "Heineken", qty: 10, unitPrice: 12, options: [] }],
    });
  });

  it("soma os adicionais com o valor do cardápio (centavos certos)", () => {
    const r = priceOrderItems(
      [
        {
          menuItemId: "m2",
          name: "Burger",
          qty: 2,
          unitPrice: 1,
          options: [
            { group: "Adicionais", name: "Bacon", priceDelta: 0 },
            { group: "Adicionais", name: "Queijo", priceDelta: 0 },
          ],
        },
      ],
      menu,
    );
    expect(r.ok && r.items[0].unitPrice).toBe(38.5);
    expect(r.ok && r.items[0].options).toEqual([
      { group: "Adicionais", name: "Bacon", priceDelta: 5 },
      { group: "Adicionais", name: "Queijo", priceDelta: 3.5 },
    ]);
  });

  it("item sem id do cardápio (inventado) → itemUnavailable", () => {
    expect(priceOrderItems([{ name: "Uísque 18 anos", qty: 1, unitPrice: 1 }], menu)).toEqual({
      ok: false,
      error: "itemUnavailable",
    });
  });

  it("item de outro bar / inexistente / pausado → itemUnavailable", () => {
    expect(priceOrderItems([{ menuItemId: "outro", name: "x", qty: 1, unitPrice: 1 }], menu).ok).toBe(false);
    const paused = new Map([["m1", { ...heineken, active: false }]]);
    expect(priceOrderItems([{ menuItemId: "m1", name: "x", qty: 1, unitPrice: 12 }], paused)).toEqual({
      ok: false,
      error: "itemUnavailable",
    });
  });

  it("adicional inexistente ou desligado → itemUnavailable", () => {
    const opt = (name: string) => [
      { menuItemId: "m2", name: "Burger", qty: 1, unitPrice: 30, options: [{ group: "Adicionais", name, priceDelta: 0 }] },
    ];
    expect(priceOrderItems(opt("Lagosta"), menu).ok).toBe(false);
    expect(priceOrderItems(opt("Ovo"), menu).ok).toBe(false);
  });

  it("repetir adicional de desconto pra baixar o preço → recusado", () => {
    const many = Array.from({ length: 8 }, () => ({ group: "Ponto", name: "Sem pão", priceDelta: -4 }));
    expect(
      priceOrderItems([{ menuItemId: "m2", name: "Burger", qty: 1, unitPrice: 30, options: many }], menu),
    ).toEqual({ ok: false, error: "itemUnavailable" });
  });

  it("mais adicionais que o máximo do grupo → recusado", () => {
    const r = priceOrderItems(
      [
        {
          menuItemId: "m2",
          name: "Burger",
          qty: 1,
          unitPrice: 30,
          options: [
            { group: "Ponto", name: "Mal passado", priceDelta: 0 },
            { group: "Ponto", name: "Sem pão", priceDelta: 0 },
          ],
        },
      ],
      menu,
    );
    expect(r.ok).toBe(false);
  });

  it("preço final nunca fica negativo", () => {
    const cheap = new Map([["m2", { ...burger, price: 2 }]]);
    const r = priceOrderItems(
      [{ menuItemId: "m2", name: "Burger", qty: 1, unitPrice: 0, options: [{ group: "Ponto", name: "Sem pão", priceDelta: 0 }] }],
      cheap,
    );
    expect(r.ok && r.items[0].unitPrice).toBe(0);
  });
});
