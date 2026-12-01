import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ editSplitShares: vi.fn() }));
vi.mock("@/lib/db/split", () => ({ editSplitShares: m.editSplitShares }));

import { PATCH } from "@/app/api/public/split/order/[orderId]/route";

const call = (body: unknown) =>
  PATCH(new Request("http://x/api/public/split/order/o1", { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ orderId: "o1" }),
  });

describe("PATCH /api/public/split/order/[orderId]", () => {
  beforeEach(() => vi.clearAllMocks());

  it("ok → 200 e repassa token + partes", async () => {
    m.editSplitShares.mockResolvedValue({ ok: true });
    const res = await call({ ownerToken: "tok", shares: [{ amount: 60, label: "Ana" }, { amount: 40 }] });
    expect(res.status).toBe(200);
    expect(m.editSplitShares).toHaveBeenCalledWith("o1", "tok", [{ amount: 60, label: "Ana" }, { amount: 40 }]);
  });

  it("forbidden → 403; started → 409; plano inválido → 422", async () => {
    m.editSplitShares.mockResolvedValueOnce({ ok: false, error: "forbidden" });
    expect((await call({ ownerToken: "x", shares: [{ amount: 50 }, { amount: 50 }] })).status).toBe(403);
    m.editSplitShares.mockResolvedValueOnce({ ok: false, error: "started" });
    expect((await call({ ownerToken: "x", shares: [{ amount: 50 }, { amount: 50 }] })).status).toBe(409);
    m.editSplitShares.mockResolvedValueOnce({ ok: false, error: "sum" });
    const res = await call({ ownerToken: "x", shares: [{ amount: 50 }, { amount: 40 }] });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ ok: false, error: "split_sum" });
  });

  it("corpo sem token ou com partes fora do formato → 422 sem chamar nada", async () => {
    expect((await call({ shares: [{ amount: 50 }, { amount: 50 }] })).status).toBe(422);
    expect((await call({ ownerToken: "x", shares: "nada" })).status).toBe(422);
    expect(m.editSplitShares).not.toHaveBeenCalled();
  });
});
