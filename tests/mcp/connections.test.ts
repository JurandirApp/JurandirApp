import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn(), auditFindMany: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    mcpConnection: { findMany: m.findMany, updateMany: m.updateMany },
    mcpAuditLog: { findMany: m.auditFindMany },
  },
}));

import { listMcpConnections, revokeMcpConnection, listMcpAudit } from "@/lib/db/mcp";

beforeEach(() => vi.clearAllMocks());

describe("conexões com IA do bar", () => {
  it("revogar conexão de outro bar → false", async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    expect(await revokeMcpConnection("e1", "conn-de-outro")).toBe(false);
    expect(m.updateMany).toHaveBeenCalledWith({
      where: { id: "conn-de-outro", establishmentId: "e1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });
  it("revogar a própria → true", async () => {
    m.updateMany.mockResolvedValue({ count: 1 });
    expect(await revokeMcpConnection("e1", "conn1")).toBe(true);
  });
  it("lista ativas primeiro, depois revogadas", async () => {
    const d = (s: string) => new Date(s);
    m.findMany.mockResolvedValue([
      { id: "a", clientName: "Claude", createdAt: d("2026-12-01"), lastUsedAt: null, revokedAt: d("2026-12-02") },
      { id: "b", clientName: "ChatGPT", createdAt: d("2026-11-30"), lastUsedAt: d("2026-12-02"), revokedAt: null },
    ]);
    const r = await listMcpConnections("e1");
    expect(r.map((c) => c.id)).toEqual(["b", "a"]);
    expect(m.findMany.mock.calls[0][0].where.establishmentId).toBe("e1");
  });
  it("histórico traz o nome do assistente", async () => {
    m.auditFindMany.mockResolvedValue([
      { tool: "cardapio_criar_itens", summary: "Criou 2 itens", createdAt: new Date(), connection: { clientName: "Claude" } },
    ]);
    const r = await listMcpAudit("e1");
    expect(r[0].clientName).toBe("Claude");
    expect(m.auditFindMany.mock.calls[0][0].where).toEqual({ establishmentId: "e1" });
  });
});
