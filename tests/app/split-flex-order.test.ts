import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash } from "node:crypto";

const m = vi.hoisted(() => ({
  estFind: vi.fn(),
  orderFind: vi.fn(),
  orderCreate: vi.fn(),
  shareFindMany: vi.fn(),
  createPixCharge: vi.fn(),
}));
// Preço pelo cardápio tem teste próprio (order-pricing / order-create-pricing);
// aqui o foco é outro, então os itens passam como vieram.
vi.mock("@/lib/db/order-pricing", () => ({
  priceItemsFromMenu: async (_est: string, items: { menuItemId?: string; options?: unknown[] }[]) =>
    items.map((i) => ({ ...i, menuItemId: i.menuItemId ?? null, options: i.options ?? [] })),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    establishment: { findUnique: m.estFind },
    order: { findUnique: m.orderFind, create: m.orderCreate },
    splitShare: { findMany: m.shareFindMany },
  },
}));
vi.mock("@/lib/db/print", () => ({ enqueuePrintJob: vi.fn() }));
vi.mock("@/lib/payments", () => ({
  getProvider: () => ({ createPixCharge: m.createPixCharge }),
  resolveGateway: () => "TUNA",
}));

import { createOrder, OrderError } from "@/lib/db/orders";

// subtotal 100, comissão 0% → total 100 (valores redondos pros testes de valor livre)
const body = (payment: unknown, items = [{ name: "Conta", qty: 1, unitPrice: 100 }]) => ({
  establishmentId: "e1",
  locationLabel: "Mesa 1",
  items,
  payment,
});

describe("createOrder — conta dividida flexível", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.estFind.mockResolvedValue({ id: "e1", weeklyHours: null, platformFeePct: 0, serviceFeePct: 0 });
    m.orderFind.mockResolvedValue(null);
    m.shareFindMany.mockResolvedValue([]);
    m.orderCreate.mockImplementation(async (a: { data: Record<string, unknown> }) => ({ ...a.data, id: "o1", status: "AWAITING_PAYMENT" }));
  });

  it("valores livres 15/25/20/40: partes com códigos distintos, sem cobrar nada na criação", async () => {
    const r = await createOrder(
      body({ kind: "split", mode: "AMOUNTS", shares: [{ amount: 15, label: "Ana" }, { amount: 25 }, { amount: 20 }, { amount: 40 }] }) as never,
    );
    expect(m.createPixCharge).not.toHaveBeenCalled();
    const data = m.orderCreate.mock.calls[0][0].data;
    const shares = data.splitShares.create as { amount: number; code: string; label: string | null; platformFee: number; gatewayChargeId: string | null }[];
    expect(shares.map((s) => s.amount)).toEqual([15, 25, 20, 40]);
    expect(shares[0].label).toBe("Ana");
    expect(new Set(shares.map((s) => s.code)).size).toBe(4);
    shares.forEach((s) => expect(s.code).toMatch(/^[A-Z2-9]{6}$/));
    expect(shares.every((s) => s.gatewayChargeId === null)).toBe(true);
    expect(data.splitMode).toBe("AMOUNTS");
    expect(data.splitDeadline).toBeInstanceOf(Date);
    expect(data.splitGraceUntil).toBeInstanceOf(Date);
    expect(r.status).toBe("AWAITING_PAYMENT");
  });

  it("a fatia da comissão das partes soma a comissão do pedido", async () => {
    m.estFind.mockResolvedValue({ id: "e1", weeklyHours: null, platformFeePct: 8, serviceFeePct: 0 });
    // subtotal 100, fee 8 → total 108; 54 + 54
    await createOrder(body({ kind: "split", mode: "AMOUNTS", shares: [{ amount: 54 }, { amount: 54 }] }) as never);
    const shares = m.orderCreate.mock.calls[0][0].data.splitShares.create as { platformFee: number }[];
    expect(shares.map((s) => s.platformFee)).toEqual([4, 4]);
  });

  it("por item: grava os itens de cada parte", async () => {
    await createOrder(
      body(
        {
          kind: "split",
          mode: "ITEMS",
          shares: [
            { items: [{ itemIndex: 0, units: 1 }, { itemIndex: 1, units: 1 }] },
            { items: [{ itemIndex: 0, units: 1 }] },
          ],
        },
        [
          { name: "Chope", qty: 2, unitPrice: 10 },
          { name: "Porção", qty: 1, unitPrice: 30 },
        ],
      ) as never,
    );
    const shares = m.orderCreate.mock.calls[0][0].data.splitShares.create as { amount: number; items: unknown }[];
    expect(shares.map((s) => s.amount)).toEqual([40, 10]);
    expect(shares[1].items).toEqual([{ itemIndex: 0, units: 1 }]);
  });

  it("soma errada: recusa com OrderError split_sum e não cria pedido", async () => {
    const err = await createOrder(
      body({ kind: "split", mode: "AMOUNTS", shares: [{ amount: 30 }, { amount: 30 }] }) as never,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(OrderError);
    expect((err as OrderError).code).toBe("split_sum");
    expect(m.orderCreate).not.toHaveBeenCalled();
  });

  it("devolve o token de quem abriu; o banco guarda só o hash", async () => {
    const r = await createOrder(body({ kind: "split", mode: "EQUAL", shares: [{}, {}] }) as never);
    const token = (r as { splitOwnerToken?: string }).splitOwnerToken;
    expect(token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    const data = m.orderCreate.mock.calls[0][0].data;
    expect(data.splitOwnerTokenHash).toBe(createHash("sha256").update(token!).digest("hex"));
    expect(data.splitOwnerTokenHash).not.toBe(token);
  });

  it("formato antigo (sem mode) continua gerando um Pix por parte na criação", async () => {
    m.createPixCharge.mockImplementation(async (i: { reference: string }) => ({ chargeId: `ch-${i.reference}`, pixPayload: "p", pixQrImage: "q", status: "pending" }));
    await createOrder(body({ kind: "split", shares: [{ method: "PIX" }, { method: "PIX" }] }) as never);
    expect(m.createPixCharge).toHaveBeenCalledTimes(2);
    const data = m.orderCreate.mock.calls[0][0].data;
    expect(data.splitMode).toBeUndefined();
  });
});
