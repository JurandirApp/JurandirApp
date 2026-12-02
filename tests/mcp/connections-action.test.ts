import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ getSession: vi.fn(), list: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSession: m.getSession }));
vi.mock("@/lib/db/mcp", () => ({ listMcpConnections: m.list, listMcpAudit: m.audit, revokeMcpConnection: vi.fn() }));

import { listMcpConnectionsAction } from "@/lib/actions/mcp-connections";

beforeEach(() => {
  vi.clearAllMocks();
  m.getSession.mockResolvedValue({ sub: "u", role: "ESTABLISHMENT", establishmentId: "e1", name: "Bar" });
  m.list.mockResolvedValue([]);
  m.audit.mockResolvedValue([]);
});

describe("aba Conexões com IA", () => {
  it("endereço do conector vem do mesmo lugar que o resource do OAuth (APP_BASE_URL)", async () => {
    process.env.APP_BASE_URL = "https://staging.jurandir.app.br";
    expect((await listMcpConnectionsAction()).connectorUrl).toBe("https://staging.jurandir.app.br/api/mcp");
    process.env.APP_BASE_URL = "https://jurandir.app.br";
    expect((await listMcpConnectionsAction()).connectorUrl).toBe("https://jurandir.app.br/api/mcp");
  });
});
