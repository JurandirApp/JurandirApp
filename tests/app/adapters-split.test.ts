import { describe, it, expect } from "vitest";
import { toClientOrder } from "@/lib/app/adapters";

const base = {
  id: "o1", number: 12, code: "PED-ABC", status: "AWAITING_PAYMENT",
  customerName: null, customerPhone: null, note: null,
  establishment: { waiterModuleEnabled: false },
  createdAt: new Date("2026-12-01T12:00:00Z"),
  subtotal: 100, platformFee: 0, serviceFee: 0,
  items: [{ qty: 1, name: "Porção", unitPrice: 100 }],
  payment: null,
};

describe("toClientOrder — partes da conta dividida com link", () => {
  it("leva código, apelido, em pagamento e itens da parte", () => {
    const o = toClientOrder({
      ...base,
      splitShares: [
        { personIndex: 0, method: null, paid: false, amount: 60, code: "K7Q2MD", label: "Ana",
          payingUntil: new Date(Date.now() + 60_000), items: [{ itemIndex: 0, units: 1 }] },
        { personIndex: 1, method: null, paid: false, amount: 40, code: "AB23CD", label: null,
          payingUntil: new Date(Date.now() - 60_000), items: null },
      ],
    } as never);
    expect(o.splits?.[0]).toMatchObject({ code: "K7Q2MD", label: "Ana", inPayment: true, items: [{ itemIndex: 0, units: 1 }] });
    expect(o.splits?.[1]).toMatchObject({ code: "AB23CD", inPayment: false });
    expect(o.splits?.[1].label).toBeUndefined();
    expect(o.splits?.[1].items).toBeUndefined();
  });

  it("parte antiga (sem código) continua sem code", () => {
    const o = toClientOrder({
      ...base,
      splitShares: [
        { personIndex: 0, method: "PIX", paid: false, amount: 50, pixPayload: "p" },
        { personIndex: 1, method: "PIX", paid: true, amount: 50 },
      ],
    } as never);
    expect(o.splits?.[0].code).toBeUndefined();
    expect(o.splits?.[0].inPayment).toBe(false);
  });
});
