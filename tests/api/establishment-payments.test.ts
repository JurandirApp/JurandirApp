import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ auth: vi.fn(), view: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/auth/bearer", () => ({ authEstablishment: m.auth }));
vi.mock("@/lib/db/payment-routing", () => ({ getPaymentRoutingView: m.view, savePaymentRouting: m.save }));

import { GET, POST } from "@/app/api/public/establishment/payments/route";

const req = (method: string, body?: unknown) =>
  new Request("https://jurandir.app.br/api/public/establishment/payments", {
    method,
    headers: { Authorization: "Bearer x", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ establishmentId: "e1" });
  m.view.mockResolvedValue({ routing: { pix: "TUNA" }, options: {} });
  m.save.mockResolvedValue({ pix: "TUNA" });
});

describe("/api/public/establishment/payments", () => {
  it("sem login → 401", async () => {
    m.auth.mockResolvedValue(null);
    expect((await GET(req("GET"))).status).toBe(401);
    expect((await POST(req("POST", { routing: {} }))).status).toBe(401);
    expect(m.save).not.toHaveBeenCalled();
  });

  it("GET devolve o que está salvo do PRÓPRIO bar", async () => {
    const body = await (await GET(req("GET"))).json();
    expect(m.view).toHaveBeenCalledWith("e1");
    expect(body).toEqual({ ok: true, routing: { pix: "TUNA" }, options: {} });
  });

  it("POST salva só chaves conhecidas com texto e devolve o efetivo", async () => {
    const res = await POST(req("POST", { routing: { pix: "TUNA", applePayDebit: "", hack: "X", credit: 5 } }));
    expect(m.save).toHaveBeenCalledWith("e1", { pix: "TUNA", applePayDebit: "" });
    expect(await res.json()).toMatchObject({ ok: true, routing: { pix: "TUNA" } });
  });

  it("POST sem routing → 422", async () => {
    expect((await POST(req("POST", {}))).status).toBe(422);
  });
});
