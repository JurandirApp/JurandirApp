import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Order } from "@/lib/data/panel";

const db = vi.hoisted(() => ({ listPanelOrders: vi.fn(), listSalesOrders: vi.fn(), reconcileOrder: vi.fn(), estFind: vi.fn() }));
vi.mock("@/lib/db/panel", () => ({ listPanelOrders: db.listPanelOrders }));
vi.mock("@/lib/db/mcp-ops", () => ({ listSalesOrders: db.listSalesOrders }));
vi.mock("@/lib/db/payments", () => ({ reconcileOrder: db.reconcileOrder }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { establishment: { findUnique: db.estFind } } }));

import { summarizeSales } from "@/lib/mcp/sales-summary";
import { registerSalesTools } from "@/lib/mcp/tools/sales";

const o = (st: Order["st"], pay: Order["pay"], items: Order["items"]): Order => ({
  id: 1, code: "X", st, pay, loc: "Mesa 1", ts: 0, items,
});

describe("summarizeSales (igual ao painel)", () => {
  const orders = [
    o("producao", "pix", [[2, "Chopp", 12], [1, "Batata", 30]]),
    o("entregue", "credito", [[3, "Chopp", 12]]),
    o("aguardando", "pix", [[10, "Chopp", 12]]),
  ];
  const s = summarizeSales(orders);
  it("aguardando pagamento não conta como venda", () => {
    expect(s.count).toBe(2);
    expect(s.awaiting).toBe(1);
  });
  it("faturamento = soma qty × preço dos itens", () => {
    expect(s.revenue).toBe(2 * 12 + 30 + 3 * 12);
    expect(s.avgTicket).toBe(45);
  });
  it("por forma de pagamento", () => {
    expect(s.byPay).toEqual({ pix: 54, credito: 36, debito: 0, usdc: 0 });
  });
  it("mais vendidos por quantidade, com valor", () => {
    expect(s.top[0]).toEqual({ name: "Chopp", qty: 5, revenue: 60 });
    expect(s.top[1]).toEqual({ name: "Batata", qty: 1, revenue: 30 });
  });
  it("sem vendas → zeros", () => {
    expect(summarizeSales([])).toMatchObject({ revenue: 0, count: 0, avgTicket: 0, top: [] });
  });
});

describe("vendas_resumo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.estFind.mockResolvedValue({ dayStartHour: 0 });
  });
  it("resume o período do bar com consulta leve (sem carregar pedido inteiro)", async () => {
    db.listSalesOrders.mockResolvedValue([]);
    const server = new McpServer({ name: "t", version: "1" });
    registerSalesTools(server, { establishmentId: "e1", connectionId: "c", audit: vi.fn(), assertWriteBudget: vi.fn() });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: "c", version: "1" });
    await c.connect(b);
    const r = (await c.callTool({ name: "vendas_resumo", arguments: { periodo: "ontem" } })) as { content: { text: string }[] };
    expect(db.listSalesOrders.mock.calls[0][0]).toBe("e1");
    expect(db.listPanelOrders).not.toHaveBeenCalled(); // ontem: não reconcilia
    expect(r.content[0].text).toMatch(/ontem/);
    expect(r.content[0].text).toMatch(/R\$ 0,00/);
  });
  it("hoje: confere pagamentos pendentes antes de somar (igual ao painel)", async () => {
    db.listSalesOrders.mockResolvedValue([]);
    db.listPanelOrders.mockResolvedValue([{ id: "o9", status: "AWAITING_PAYMENT", payment: { method: "PIX" }, splitShares: [] }]);
    const server = new McpServer({ name: "t", version: "1" });
    registerSalesTools(server, { establishmentId: "e1", connectionId: "c", audit: vi.fn(), assertWriteBudget: vi.fn() });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: "c", version: "1" });
    await c.connect(b);
    await c.callTool({ name: "vendas_resumo", arguments: { periodo: "hoje" } });
    expect(db.listPanelOrders.mock.calls[0][2]).toBe("AWAITING_PAYMENT");
    expect(db.reconcileOrder).toHaveBeenCalledWith("o9");
  });
});
