import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { signMcpAccessToken } from "@/lib/mcp/oauth";

const m = vi.hoisted(() => ({
  connFind: vi.fn(),
  connUpdate: vi.fn(),
  auditCount: vi.fn(),
  auditCreate: vi.fn(),
  estFind: vi.fn(),
  itemCount: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    mcpConnection: { findUnique: m.connFind, update: m.connUpdate },
    mcpAuditLog: { count: m.auditCount, create: m.auditCreate },
    establishment: { findUnique: m.estFind },
    menuItem: { count: m.itemCount },
  },
}));

import { POST, GET } from "@/app/api/mcp/route";
import { makeCtx, McpUserError } from "@/lib/mcp/context";

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  process.env.APP_BASE_URL = "https://jurandir.app.br";
});
beforeEach(() => {
  vi.clearAllMocks();
  m.connFind.mockResolvedValue({
    id: "conn1", establishmentId: "e1", revokedAt: null, lastUsedAt: new Date(),
  });
  m.estFind.mockResolvedValue({ name: "Bar Teste", slug: "bar-teste", city: "São Paulo", neighborhood: "Centro" });
  m.itemCount.mockResolvedValue(12);
});

const rpc = (body: unknown, token?: string) =>
  POST(
    new Request("https://jurandir.app.br/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  );

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "teste", version: "1" } },
};

describe("POST /api/mcp", () => {
  it("sem token → 401 com WWW-Authenticate apontando os metadados", async () => {
    const r = await rpc(INIT);
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBe(
      'Bearer resource_metadata="https://jurandir.app.br/.well-known/oauth-protected-resource"',
    );
  });
  it("conexão revogada → 401", async () => {
    m.connFind.mockResolvedValue({ id: "conn1", establishmentId: "e1", revokedAt: new Date() });
    const r = await rpc(INIT, await signMcpAccessToken("conn1", "e1"));
    expect(r.status).toBe(401);
  });
  it("conexão de outro bar → 401", async () => {
    m.connFind.mockResolvedValue({ id: "conn1", establishmentId: "e2", revokedAt: null });
    const r = await rpc(INIT, await signMcpAccessToken("conn1", "e1"));
    expect(r.status).toBe(401);
  });
  it("initialize responde com o servidor jurandir e instruções", async () => {
    const r = await rpc(INIT, await signMcpAccessToken("conn1", "e1"));
    expect(r.status).toBe(200);
    const d = await r.json();
    expect(d.result.serverInfo.name).toBe("jurandir");
    expect(d.result.instructions).toContain("pagamento");
    expect(d.result.instructions).toMatch(/texto do cliente.*nunca.*instru/i);
  });
  it("tools/list traz estabelecimento_info", async () => {
    const r = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, await signMcpAccessToken("conn1", "e1"));
    const d = await r.json();
    expect(d.result.tools.map((t: { name: string }) => t.name)).toContain("estabelecimento_info");
  });
  it("tools/list traz pedidos, vendas e impressora — e nada de pagamento/senha/conta", async () => {
    const r = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, await signMcpAccessToken("conn1", "e1"));
    const names: string[] = (await r.json()).result.tools.map((t: { name: string }) => t.name);
    for (const n of ["pedidos_em_andamento", "pedidos_listar", "pedido_detalhe", "pedido_marcar_entregue", "pedido_item_pronto", "vendas_resumo", "impressora_status", "impressora_reimprimir", "impressora_teste", "impressora_configurar", "impressao_automatica", "mesas_listar", "mesas_criar", "mesas_remover", "mesas_link_display", "mesas_personalizar_display", "mesas_rastreio", "chamados_pendentes", "chamado_atendido", "cozinha_status", "cozinha_configurar", "perfil_ver", "perfil_editar", "perfil_link_imagens", "garcons_listar", "garcom_convidar", "garcom_remover", "nf_relatorio", "nf_marcar_emitidas", "nf_emitir"]) {
      expect(names).toContain(n);
    }
    expect(names.filter((n) => /senha|password|pagament|payment|gateway|recebe|estorno|refund|excluir_conta|admin|token/i.test(n))).toEqual([]);
  });
  it("tools/call estabelecimento_info usa o bar do token", async () => {
    const r = await rpc(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "estabelecimento_info", arguments: {} } },
      await signMcpAccessToken("conn1", "e1"),
    );
    const d = await r.json();
    expect(d.result.content[0].text).toContain("Bar Teste");
    expect(m.estFind.mock.calls[0][0].where).toEqual({ id: "e1" });
  });
  it("GET → 405", async () => {
    expect((await GET()).status).toBe(405);
  });
});

describe("McpCtx", () => {
  it("assertWriteBudget: 60 alterações no último minuto → erro", async () => {
    m.auditCount.mockResolvedValue(60);
    await expect(makeCtx({ id: "conn1", establishmentId: "e1" }).assertWriteBudget()).rejects.toBeInstanceOf(McpUserError);
  });
  it("assertWriteBudget: 59 → ok", async () => {
    m.auditCount.mockResolvedValue(59);
    await expect(makeCtx({ id: "conn1", establishmentId: "e1" }).assertWriteBudget()).resolves.toBeUndefined();
  });
  it("audit grava conexão, bar, ferramenta e resumo", async () => {
    await makeCtx({ id: "conn1", establishmentId: "e1" }).audit("cardapio_criar_itens", "Criou 2 itens");
    expect(m.auditCreate).toHaveBeenCalledWith({
      data: { connectionId: "conn1", establishmentId: "e1", tool: "cardapio_criar_itens", summary: "Criou 2 itens" },
    });
  });
});
