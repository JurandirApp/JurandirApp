import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  list: vi.fn(),
  audit: vi.fn(),
  revoke: vi.fn(),
}));
vi.mock("@/lib/auth/bearer", () => ({ authEstablishment: m.auth }));
vi.mock("@/lib/db/mcp", () => ({
  listMcpConnections: m.list,
  listMcpAudit: m.audit,
  revokeMcpConnection: m.revoke,
}));

import { GET, POST } from "@/app/api/public/establishment/ai-connections/route";

const URL_ = "https://jurandir.app.br/api/public/establishment/ai-connections";
const get = () => GET(new Request(URL_));
const post = (body: unknown) => POST(new Request(URL_, { method: "POST", body: JSON.stringify(body) }));

describe("/api/public/establishment/ai-connections (app do bar)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.APP_BASE_URL = "https://jurandir.app.br";
    m.auth.mockResolvedValue({ establishmentId: "est1" });
    m.list.mockResolvedValue([
      {
        id: "c1",
        clientName: "Claude",
        createdAt: new Date("2026-12-01T12:00:00Z"),
        lastUsedAt: null,
        revokedAt: null,
      },
    ]);
    m.audit.mockResolvedValue([
      { tool: "cardapio_criar_itens", summary: "3 itens", clientName: "Claude", createdAt: new Date("2026-12-02T10:00:00Z") },
    ]);
    m.revoke.mockResolvedValue(true);
  });

  it("sem login → 401 e nada lido/alterado", async () => {
    m.auth.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await post({ connectionId: "c1" })).status).toBe(401);
    expect(m.list).not.toHaveBeenCalled();
    expect(m.revoke).not.toHaveBeenCalled();
  });

  it("GET devolve endereço do conector, conexões e histórico do bar logado (datas ISO)", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(m.list).toHaveBeenCalledWith("est1");
    expect(m.audit).toHaveBeenCalledWith("est1");
    const j = await res.json();
    expect(j.connectorUrl).toBe("https://jurandir.app.br/api/mcp");
    expect(j.connections).toEqual([
      { id: "c1", clientName: "Claude", createdAt: "2026-12-01T12:00:00.000Z", lastUsedAt: null, revokedAt: null },
    ]);
    expect(j.audit[0]).toEqual({
      tool: "cardapio_criar_itens",
      summary: "3 itens",
      clientName: "Claude",
      createdAt: "2026-12-02T10:00:00.000Z",
    });
  });

  it("POST desconecta só no bar logado", async () => {
    const res = await post({ connectionId: "c1" });
    expect(res.status).toBe(200);
    expect(m.revoke).toHaveBeenCalledWith("est1", "c1");
    expect(await res.json()).toEqual({ ok: true });
  });

  it("POST de conexão de outro bar / inexistente → 404", async () => {
    m.revoke.mockResolvedValue(false);
    expect((await post({ connectionId: "x" })).status).toBe(404);
  });

  it("POST sem connectionId → 400", async () => {
    expect((await post({})).status).toBe(400);
    expect(m.revoke).not.toHaveBeenCalled();
  });
});
