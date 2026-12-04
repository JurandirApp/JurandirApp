import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ auth: vi.fn(), get: vi.fn(), change: vi.fn() }));
vi.mock("@/lib/auth/bearer", () => ({ authEstablishment: m.auth }));
vi.mock("@/lib/db/tuna", () => ({ getEstablishmentTunaBank: m.get, changeEstablishmentTunaBank: m.change }));

import { GET, POST } from "@/app/api/public/establishment/tuna/bank/route";

const req = (body?: unknown) =>
  new Request("https://x/api/public/establishment/tuna/bank", {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer t" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ sub: "u1", establishmentId: "e1", role: "ESTABLISHMENT" });
});

describe("/api/public/establishment/tuna/bank", () => {
  it("sem bearer do bar → 401", async () => {
    m.auth.mockResolvedValue(null);
    expect((await GET(req())).status).toBe(401);
    expect((await POST(req({}))).status).toBe(401);
    expect(m.change).not.toHaveBeenCalled();
  });
  it("GET devolve a conta mascarada", async () => {
    m.get.mockResolvedValue({ bankCode: "260", account: "•••567-8" });
    const r = await GET(req());
    expect(await r.json()).toEqual({ bank: { bankCode: "260", account: "•••567-8" } });
    expect(m.get).toHaveBeenCalledWith("e1");
  });
  it("POST usa o bar e o usuário do token", async () => {
    m.change.mockResolvedValue({ ok: true });
    const r = await POST(req({ bank: {}, password: "p" }));
    expect(r.status).toBe(200);
    expect(m.change).toHaveBeenCalledWith("e1", "u1", { bank: {}, password: "p" });
  });
  it("senha errada → 403", async () => {
    m.change.mockResolvedValue({ ok: false, error: "wrongPassword" });
    expect((await POST(req({}))).status).toBe(403);
  });
});
