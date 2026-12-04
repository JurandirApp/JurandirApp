import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";

const m = vi.hoisted(() => ({
  orderFind: vi.fn(),
  eventFind: vi.fn(),
  txOrderUpdateMany: vi.fn(),
  txItemUpdate: vi.fn(),
  txEventCreate: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => {
  const tx = {
    order: { updateMany: m.txOrderUpdateMany },
    orderItem: { update: m.txItemUpdate },
    orderEvent: { create: m.txEventCreate },
  };
  const prisma = {
    order: { findUnique: m.orderFind },
    orderEvent: { findFirst: m.eventFind },
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  };
  return { prisma };
});

import { confirmPickup, lookupPickup } from "@/lib/db/pickup";
import { pickupToken } from "@/lib/domain/pickup";

beforeAll(() => {
  process.env.AUTH_SECRET = "segredo-de-teste";
});

const order = (o: Record<string, unknown> = {}) => ({
  id: "o1",
  establishmentId: "e1",
  number: 1234,
  status: "IN_PRODUCTION",
  locationLabel: "Pista/Bar",
  customerName: "Ana",
  updatedAt: new Date("2026-12-04T22:00:00Z"),
  items: [
    { id: "i1", name: "Caipirinha", qty: 2, qtyDelivered: 0 },
    { id: "i2", name: "Água", qty: 1, qtyDelivered: 1 },
  ],
  ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.orderFind.mockResolvedValue(order());
  m.txOrderUpdateMany.mockResolvedValue({ count: 1 });
  m.eventFind.mockResolvedValue(null);
});

describe("lookupPickup", () => {
  it("QR válido do bar → resumo do pedido para conferir", async () => {
    const r = await lookupPickup("e1", pickupToken("o1"));
    expect(r).toEqual({
      ok: true,
      order: {
        orderId: "o1",
        number: 1234,
        name: "Ana",
        items: [{ name: "Caipirinha", qty: 2 }, { name: "Água", qty: 1 }],
        delivered: false,
        deliveredAt: null,
      },
    });
  });
  it("QR que não é de retirada → invalid, sem consultar o banco", async () => {
    expect(await lookupPickup("e1", "https://jurandir.app.br/bar?local=Mesa")).toEqual({ ok: false, error: "invalid" });
    expect(m.orderFind).not.toHaveBeenCalled();
  });
  it("pedido de outro bar → notfound", async () => {
    m.orderFind.mockResolvedValue(order({ establishmentId: "outro" }));
    expect(await lookupPickup("e1", pickupToken("o1"))).toEqual({ ok: false, error: "notfound" });
  });
  it("pedido de mesa (não é Pista/Bar) → notPickup", async () => {
    m.orderFind.mockResolvedValue(order({ locationLabel: "Mesa 3" }));
    expect(await lookupPickup("e1", pickupToken("o1"))).toEqual({ ok: false, error: "notPickup" });
  });
  it("pedido não pago → unpaid", async () => {
    m.orderFind.mockResolvedValue(order({ status: "AWAITING_PAYMENT" }));
    expect(await lookupPickup("e1", pickupToken("o1"))).toEqual({ ok: false, error: "unpaid" });
  });
  it("já entregue → mostra quando", async () => {
    m.orderFind.mockResolvedValue(order({ status: "DELIVERED" }));
    m.eventFind.mockResolvedValue({ at: new Date("2026-12-04T23:10:00Z") });
    const r = await lookupPickup("e1", pickupToken("o1"));
    expect(r.ok && r.order.delivered).toBe(true);
    expect(r.ok && r.order.deliveredAt).toBe("2026-12-04T23:10:00.000Z");
  });
});

describe("confirmPickup", () => {
  it("entrega o pedido inteiro e registra quem entregou", async () => {
    expect(await confirmPickup("e1", "u9", pickupToken("o1"))).toEqual({ ok: true });
    expect(m.txOrderUpdateMany).toHaveBeenCalledWith({
      where: { id: "o1", establishmentId: "e1", status: "IN_PRODUCTION" },
      data: { status: "DELIVERED" },
    });
    // Só a linha que faltava; a Água já tinha sido entregue.
    expect(m.txItemUpdate).toHaveBeenCalledTimes(1);
    expect(m.txItemUpdate).toHaveBeenCalledWith({
      where: { id: "i1" },
      data: { qtyDelivered: 2, qtyReady: 0, qtyOutForDelivery: 0 },
    });
    expect(m.txEventCreate).toHaveBeenCalledWith({
      data: { orderId: "o1", orderItemId: "i1", type: "DELIVERED", qty: 2, waiterId: "u9" },
    });
  });
  it("lido duas vezes (corrida ou QR reaproveitado) → alreadyDelivered, sem mexer nos itens", async () => {
    m.txOrderUpdateMany.mockResolvedValue({ count: 0 });
    m.eventFind.mockResolvedValue({ at: new Date("2026-12-04T23:10:00Z") });
    expect(await confirmPickup("e1", "u9", pickupToken("o1"))).toEqual({
      ok: false,
      error: "alreadyDelivered",
      deliveredAt: "2026-12-04T23:10:00.000Z",
    });
    expect(m.txItemUpdate).not.toHaveBeenCalled();
    expect(m.txEventCreate).not.toHaveBeenCalled();
  });
  it("não pago → unpaid, sem transação", async () => {
    m.orderFind.mockResolvedValue(order({ status: "AWAITING_PAYMENT" }));
    expect(await confirmPickup("e1", "u9", pickupToken("o1"))).toEqual({ ok: false, error: "unpaid" });
    expect(m.txOrderUpdateMany).not.toHaveBeenCalled();
  });
  it("QR adulterado → invalid", async () => {
    expect(await confirmPickup("e1", "u9", pickupToken("o1") + "x")).toEqual({ ok: false, error: "invalid" });
  });
});
