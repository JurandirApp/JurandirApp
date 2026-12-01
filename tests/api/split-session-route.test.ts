import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ openShareCardSession: vi.fn(), shareChargeStatus: vi.fn() }));
vi.mock("@/lib/db/split", () => ({ openShareCardSession: m.openShareCardSession, shareChargeStatus: m.shareChargeStatus }));

import { POST } from "@/app/api/public/split/[code]/session/route";
import { GET } from "@/app/api/public/split/[code]/status/route";

const session = (body: unknown, code = "BBBBBB") =>
  POST(new Request(`http://x/api/public/split/${code}/session`, { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ code }),
  });

describe("POST /api/public/split/[code]/session", () => {
  beforeEach(() => vi.clearAllMocks());

  it("200 com { sessionId, tokenUrl }", async () => {
    m.openShareCardSession.mockResolvedValue({ ok: true, sessionId: "sess", tokenUrl: "https://token" });
    const res = await session({ method: "debit" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessionId: "sess", tokenUrl: "https://token" });
    expect(m.openShareCardSession).toHaveBeenCalledWith("BBBBBB", "debit");
  });

  it("notTuna → 403; inPayment → 409; notFound → 404", async () => {
    m.openShareCardSession.mockResolvedValueOnce({ ok: false, error: "notTuna" });
    expect((await session({ method: "credit" })).status).toBe(403);
    m.openShareCardSession.mockResolvedValueOnce({ ok: false, error: "inPayment" });
    expect((await session({ method: "credit" })).status).toBe(409);
    m.openShareCardSession.mockResolvedValueOnce({ ok: false, error: "notFound" });
    expect((await session({ method: "credit" })).status).toBe(404);
  });

  it("código fora do formato → 404 sem chamar nada; método inválido → 422", async () => {
    expect((await session({ method: "credit" }, "abc")).status).toBe(404);
    expect((await session({ method: "pix" })).status).toBe(422);
    expect(m.openShareCardSession).not.toHaveBeenCalled();
  });
});

describe("GET /api/public/split/[code]/status", () => {
  it("devolve { status }", async () => {
    m.shareChargeStatus.mockResolvedValue("paid");
    const res = await GET(new Request("http://x"), { params: Promise.resolve({ code: "BBBBBB" }) });
    expect(await res.json()).toEqual({ status: "paid" });
  });
});
