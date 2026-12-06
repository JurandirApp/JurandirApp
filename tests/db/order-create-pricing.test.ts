import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  estFind: vi.fn(),
  orderFind: vi.fn(),
  orderCreate: vi.fn(),
  menuFind: vi.fn(),
  createPixCharge: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    establishment: { findUnique: m.estFind },
    order: { findUnique: m.orderFind, create: m.orderCreate },
    menuItem: { findMany: m.menuFind },
  },
}));
vi.mock("@/lib/db/print", () => ({ enqueuePrintJob: vi.fn() }));
vi.mock("@/lib/db/kitchen", () => ({ assertKitchenAllows: vi.fn() }));
vi.mock("@/lib/payments", () => ({
  getProvider: () => ({ createPixCharge: m.createPixCharge }),
  resolveGateway: () => "PAGARME",
}));

import { createOrder } from "@/lib/db/orders";
import { OrderError } from "@/lib/domain/order-errors";

// Pedido adulterado: Heineken a R$ 0,01 e com nome trocado.
const body = (items: unknown[]) => ({
  establishmentId: "e1",
  locationLabel: "Mesa 1",
  items,
  payment: { kind: "split", shares: [{ method: "PIX" }, { method: "PIX" }] },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.estFind.mockResolvedValue({ id: "e1", weeklyHours: null, platformFeePct: 0, serviceFeePct: 0 });
  m.orderFind.mockResolvedValue(null);
  m.orderCreate.mockImplementation(async (a: { data: unknown }) => ({ id: "o1", ...(a.data as object), items: [], splitShares: [] }));
  m.createPixCharge.mockResolvedValue({ chargeId: "ch", pixPayload: "p", pixQrImage: "q" });
  m.menuFind.mockResolvedValue([
    { id: "m1", name: "Heineken", price: "12.00", active: true, optionGroups: [] },
  ]);
});

describe("createOrder — preço vem do cardápio do bar", () => {
  it("preço adulterado pelo cliente é ignorado: cobra o do cardápio", async () => {
    await createOrder(body([{ menuItemId: "m1", name: "Água", qty: 10, unitPrice: 0.01 }]) as never);
    const data = m.orderCreate.mock.calls[0][0].data;
    expect(data.subtotal).toBe(120);
    expect(data.items.create[0]).toMatchObject({ menuItemId: "m1", name: "Heineken", unitPrice: 12, qty: 10 });
    // Só procura no cardápio DESTE bar.
    expect(m.menuFind.mock.calls[0][0].where).toEqual({ id: { in: ["m1"] }, establishmentId: "e1" });
  });

  it("item inventado (sem id do cardápio) → itemUnavailable, sem criar pedido", async () => {
    const err = await createOrder(body([{ name: "Uísque", qty: 1, unitPrice: 1 }]) as never).catch((e) => e);
    expect(err).toBeInstanceOf(OrderError);
    expect(err.code).toBe("itemUnavailable");
    expect(m.orderCreate).not.toHaveBeenCalled();
  });

  it("item de outro bar (não volta na busca) → itemUnavailable", async () => {
    m.menuFind.mockResolvedValue([]);
    const err = await createOrder(body([{ menuItemId: "de-outro-bar", name: "x", qty: 1, unitPrice: 1 }]) as never).catch((e) => e);
    expect(err.code).toBe("itemUnavailable");
    expect(m.orderCreate).not.toHaveBeenCalled();
  });
});
