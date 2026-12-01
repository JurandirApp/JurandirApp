import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ createOrder: vi.fn() }));
vi.mock("@/lib/db/orders", async () => {
  const { OrderError } = await import("@/lib/domain/order-errors");
  return { createOrder: m.createOrder, getOrdersByIds: vi.fn(), OrderError };
});
vi.mock("@/lib/db/payments", () => ({ reconcileOrder: vi.fn() }));
vi.mock("@/lib/app/adapters", () => ({ toClientOrder: (o: { id: string }) => ({ dbId: o.id }) }));

import { POST } from "@/app/api/public/orders/route";
import { OrderError } from "@/lib/domain/order-errors";

const req = (body: unknown) => new Request("http://x/api/public/orders", { method: "POST", body: JSON.stringify(body) });
const body = {
  establishmentId: "e1",
  locationLabel: "Mesa 1",
  items: [{ name: "Conta", qty: 1, unitPrice: 100 }],
  payment: { kind: "split", mode: "AMOUNTS", shares: [{ amount: 60 }, { amount: 40 }] },
};

describe("POST /api/public/orders — conta dividida flexível", () => {
  beforeEach(() => vi.clearAllMocks());

  it("plano inválido → 422 com o código do erro", async () => {
    m.createOrder.mockRejectedValue(new OrderError("split_sum"));
    const res = await POST(req(body));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "split_sum" });
  });

  it("criado → devolve o token de quem abriu e o código/valor de cada parte", async () => {
    m.createOrder.mockResolvedValue({
      id: "o1",
      splitOwnerToken: "tok_123",
      splitShares: [
        { personIndex: 0, code: "AAAAAA", amount: 60, label: "Ana" },
        { personIndex: 1, code: "BBBBBB", amount: 40, label: null },
      ],
    });
    const res = await POST(req(body));
    expect(res.status).toBe(201);
    const j = await res.json();
    expect(j.split).toEqual({
      ownerToken: "tok_123",
      shares: [
        { personIndex: 0, code: "AAAAAA", amount: 60, label: "Ana" },
        { personIndex: 1, code: "BBBBBB", amount: 40, label: null },
      ],
    });
  });
});
