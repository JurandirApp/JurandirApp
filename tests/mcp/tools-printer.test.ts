import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const db = vi.hoisted(() => ({
  printStats: vi.fn(), findEstPrinter: vi.fn(), configurePrinter: vi.fn(), setAutoPrint: vi.fn(),
  findEstOrder: vi.fn(), countActivePrinters: vi.fn(), enqueueOrderReprint: vi.fn(), enqueueTestJob: vi.fn(), estFind: vi.fn(),
}));
// Lista de categorias do bar: a padrão da plataforma (sem banco no teste).
vi.mock("@/lib/db/menu-taxonomy", async () => {
  const { DEFAULT_TAXONOMY } = await import("@/lib/domain/menu-taxonomy");
  return { getMenuTaxonomy: async () => DEFAULT_TAXONOMY };
});
vi.mock("@/lib/db/mcp-ops", () => ({
  printStats: db.printStats, findEstPrinter: db.findEstPrinter, configurePrinter: db.configurePrinter,
  setAutoPrint: db.setAutoPrint, findEstOrder: db.findEstOrder, countActivePrinters: db.countActivePrinters,
}));
vi.mock("@/lib/db/print", () => ({ enqueueOrderReprint: db.enqueueOrderReprint, enqueueTestJob: db.enqueueTestJob }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { establishment: { findUnique: db.estFind } } }));

import { registerPrinterTools } from "@/lib/mcp/tools/printer";
import type { McpCtx } from "@/lib/mcp/context";

const ctx = { establishmentId: "e1", connectionId: "c1", audit: vi.fn(), assertWriteBudget: vi.fn() } satisfies McpCtx;
async function call(name: string, args: Record<string, unknown> = {}) {
  const server = new McpServer({ name: "t", version: "1" });
  registerPrinterTools(server, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "c", version: "1" });
  await c.connect(b);
  return (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
}
const txt = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join("\n");

const STATS = {
  counts: { PRINTED: 40, FAILED: 2, PENDING: 1 },
  failures: [{ at: new Date("2026-12-03T20:00:00Z"), error: "sem papel", kind: "ORDER", printer: "Cozinha", orderNumber: 77 }],
  lastPrintedAt: new Date("2026-12-03T21:00:00Z"),
  oldestPendingAt: new Date(Date.now() - 10 * 60_000),
  printers: [{ id: "p1", name: "Cozinha", connection: "NETWORK", categories: ["Alimentos"], isDefault: true, fullOrder: false, active: true }],
  autoPrint: true,
  agentConfigured: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  ctx.assertWriteBudget.mockResolvedValue(undefined);
  db.estFind.mockResolvedValue({ dayStartHour: 0 });
  db.printStats.mockResolvedValue(STATS);
  db.findEstOrder.mockResolvedValue({ id: "o1", number: 77, status: "IN_PRODUCTION" });
  db.findEstPrinter.mockResolvedValue({ id: "p1", name: "Cozinha" });
  db.enqueueOrderReprint.mockResolvedValue(true);
  db.configurePrinter.mockResolvedValue(true);
  db.countActivePrinters.mockResolvedValue(1);
});

describe("impressora_status", () => {
  it("quantas impressões, falhas e alerta de agente parado", async () => {
    const t = txt(await call("impressora_status", { periodo: "hoje" }));
    expect(db.printStats.mock.calls[0][0]).toBe("e1");
    expect(t).toMatch(/40 impressa/);
    expect(t).toMatch(/2 falha/);
    expect(t).toContain("sem papel");
    expect(t).toContain("#77");
    expect(t).toMatch(/Cozinha/);
    expect(t).toMatch(/parad|offline|desligad/i);
  });
});

describe("impressora_reimprimir", () => {
  it("reimprime pedido do bar e audita", async () => {
    const r = await call("impressora_reimprimir", { pedido: "77" });
    expect(r.isError).toBeFalsy();
    expect(db.enqueueOrderReprint).toHaveBeenCalledWith("o1", "e1");
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("pedido aguardando pagamento → não reimprime (cozinha faria comida não paga)", async () => {
    db.findEstOrder.mockResolvedValue({ id: "o1", number: 77, status: "AWAITING_PAYMENT" });
    const r = await call("impressora_reimprimir", { pedido: "77" });
    expect(r.isError).toBe(true);
    expect(txt(r)).toMatch(/pagamento/i);
    expect(db.enqueueOrderReprint).not.toHaveBeenCalled();
  });
  it("sem impressora ativa → diz isso em vez de 'enviada'", async () => {
    db.countActivePrinters.mockResolvedValue(0);
    const r = await call("impressora_reimprimir", { pedido: "77" });
    expect(r.isError).toBe(true);
    expect(txt(r)).toMatch(/nenhuma impressora ativa/i);
    expect(db.enqueueOrderReprint).not.toHaveBeenCalled();
  });
  it("pedido de outro bar → não encontrado", async () => {
    db.findEstOrder.mockResolvedValue(null);
    const r = await call("impressora_reimprimir", { pedido: "1" });
    expect(r.isError).toBe(true);
    expect(db.enqueueOrderReprint).not.toHaveBeenCalled();
  });
});

describe("impressora_teste", () => {
  it("impressora de outro bar → não encontrada", async () => {
    db.findEstPrinter.mockResolvedValue(null);
    const r = await call("impressora_teste", { impressoraId: "px" });
    expect(r.isError).toBe(true);
    expect(db.enqueueTestJob).not.toHaveBeenCalled();
  });
  it("sem impressora ativa → erro, sem job órfão", async () => {
    db.countActivePrinters.mockResolvedValue(0);
    const r = await call("impressora_teste", {});
    expect(r.isError).toBe(true);
    expect(txt(r)).toMatch(/nenhuma impressora ativa/i);
    expect(db.enqueueTestJob).not.toHaveBeenCalled();
  });
  it("sem id → padrão do bar", async () => {
    await call("impressora_teste", {});
    expect(db.enqueueTestJob).toHaveBeenCalledWith("e1", undefined);
    expect(ctx.audit).toHaveBeenCalled();
  });
});

describe("impressora_configurar", () => {
  it("categoria fora da lista → erro sem gravar", async () => {
    const r = await call("impressora_configurar", { impressoraId: "p1", categorias: ["Pizzas"] });
    expect(r.isError).toBe(true);
    expect(db.configurePrinter).not.toHaveBeenCalled();
  });
  it("mapeia campos e audita", async () => {
    await call("impressora_configurar", { impressoraId: "p1", categorias: ["Bebidas"], padrao: true, ativa: true });
    expect(db.configurePrinter).toHaveBeenCalledWith("e1", "p1", { categories: ["Bebidas"], isDefault: true, active: true });
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("outro bar → não encontrada", async () => {
    db.configurePrinter.mockResolvedValue(false);
    const r = await call("impressora_configurar", { impressoraId: "px", ativa: false });
    expect(r.isError).toBe(true);
    expect(ctx.audit).not.toHaveBeenCalled();
  });
});

describe("impressao_automatica", () => {
  it("liga/desliga e audita", async () => {
    await call("impressao_automatica", { ligada: false });
    expect(db.setAutoPrint).toHaveBeenCalledWith("e1", false);
    expect(ctx.audit).toHaveBeenCalled();
  });
});
