import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  orderFind: vi.fn(),
  orderCreate: vi.fn(),
  menuFind: vi.fn(),
  resolveCoupon: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    establishment: {
      findUnique: vi.fn(async () => ({ id: "e1", weeklyHours: null, platformFeePct: 2, serviceFeePct: 10 })),
    },
    order: { findUnique: m.orderFind, create: m.orderCreate },
    menuItem: { findMany: m.menuFind },
  },
}));
vi.mock("@/lib/db/coupons", () => ({ resolveCoupon: m.resolveCoupon }));
vi.mock("@/lib/db/print", () => ({ enqueuePrintJob: vi.fn() }));
vi.mock("@/lib/db/kitchen", () => ({ assertKitchenAllows: vi.fn() }));
vi.mock("@/lib/payments", () => ({ getProvider: () => ({}), resolveGateway: () => null }));

import { createOrder } from "@/lib/db/orders";
import { OrderError } from "@/lib/domain/order-errors";

// Pedido "em dinheiro" (USDC sem gateway) — só pra ver a conta, sem cobrança.
const body = (couponCode?: string) => ({
  establishmentId: "e1",
  locationLabel: "Mesa 1",
  couponCode,
  items: [{ menuItemId: "m1", name: "Porção", qty: 1, unitPrice: 250 }],
  payment: { kind: "full", method: "USDC", installments: 1 },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.orderFind.mockResolvedValue(null);
  m.orderCreate.mockImplementation(async (a: { data: unknown }) => ({ id: "o1", status: "AWAITING_PAYMENT", ...(a.data as object) }));
  m.menuFind.mockResolvedValue([{ id: "m1", name: "Porção", price: "250.00", active: true, optionGroups: [] }]);
});

describe("createOrder — cupom de parceiro", () => {
  it("desconto só no consumo; 10% e 2% sobre o valor com desconto", async () => {
    m.resolveCoupon.mockResolvedValue({ partnerId: "p1", partnerName: "Gave", code: "GAVEABCDEF", pct: 10 });
    await createOrder(body("gave abcdef") as never);
    const data = m.orderCreate.mock.calls[0][0].data;
    expect(m.resolveCoupon).toHaveBeenCalledWith("e1", "gave abcdef");
    expect(data).toMatchObject({
      subtotal: 250,
      discount: 25,
      serviceFee: 22.5,
      platformFee: 4.95,
      total: 252.45,
      couponPartnerName: "Gave",
      couponCode: "GAVEABCDEF",
      couponPartner: { connect: { id: "p1" } },
    });
  });

  it("cupom inválido → OrderError coupon, sem criar pedido", async () => {
    m.resolveCoupon.mockResolvedValue(null);
    const err = await createOrder(body("XXXX1234") as never).catch((e) => e);
    expect(err).toBeInstanceOf(OrderError);
    expect(err.code).toBe("coupon");
    expect(m.orderCreate).not.toHaveBeenCalled();
  });

  it("sem cupom: conta normal e nem consulta cupom", async () => {
    await createOrder(body() as never);
    const data = m.orderCreate.mock.calls[0][0].data;
    expect(m.resolveCoupon).not.toHaveBeenCalled();
    expect(data).toMatchObject({ subtotal: 250, discount: 0, serviceFee: 25, total: 280.5, couponPartnerName: null });
  });
});
