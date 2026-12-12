import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const db = vi.hoisted(() => ({
  listPendingCalls: vi.fn(), handleCall: vi.fn(), helpFind: vi.fn(),
  getKitchenConfig: vi.fn(), saveKitchenConfig: vi.fn(),
}));
// Lista de categorias do bar: a padrão da plataforma (sem banco no teste).
vi.mock("@/lib/db/menu-taxonomy", async () => {
  const { DEFAULT_TAXONOMY } = await import("@/lib/domain/menu-taxonomy");
  return { getMenuTaxonomy: async () => DEFAULT_TAXONOMY };
});
vi.mock("@/lib/db/help", () => ({ listPendingCalls: db.listPendingCalls, handleCall: db.handleCall }));
vi.mock("@/lib/db/kitchen", () => ({ getKitchenConfig: db.getKitchenConfig, saveKitchenConfig: db.saveKitchenConfig }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { helpRequest: { findFirst: db.helpFind } } }));

import { registerCallTools } from "@/lib/mcp/tools/calls";
import { registerKitchenTools } from "@/lib/mcp/tools/kitchen";
import { parseWeekArg } from "@/lib/mcp/week-arg";
import type { McpCtx } from "@/lib/mcp/context";

const ctx = { establishmentId: "e1", connectionId: "c1", audit: vi.fn(), assertWriteBudget: vi.fn() } satisfies McpCtx;
async function call(name: string, args: Record<string, unknown> = {}) {
  const server = new McpServer({ name: "t", version: "1" });
  registerCallTools(server, ctx);
  registerKitchenTools(server, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "c", version: "1" });
  await c.connect(b);
  return (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
}
const txt = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join("\n");
const WEEK_EMPTY = [[], [], [], [], [], [], []];

beforeEach(() => {
  vi.clearAllMocks();
  ctx.assertWriteBudget.mockResolvedValue(undefined);
  db.handleCall.mockResolvedValue({ ok: true });
  db.getKitchenConfig.mockResolvedValue({ config: { hours: WEEK_EMPTY, categories: [] }, categories: ["Alimentos", "Bebidas"] });
  db.saveKitchenConfig.mockImplementation(async (_e: string, hours: unknown, categories: unknown) => ({ hours, categories }));
});

describe("parseWeekArg", () => {
  it("dias informados → janelas; omitidos = fechado", () => {
    const w = parseWeekArg({ sexta: [{ abre: "18:00", fecha: "02:00" }], segunda: [{ abre: "9:00", fecha: "14:00" }, { abre: "18:00", fecha: "23:00" }] });
    expect(w[5]).toEqual([{ o: "18:00", c: "02:00" }]);
    expect(w[1]).toEqual([{ o: "09:00", c: "14:00" }, { o: "18:00", c: "23:00" }]);
    expect(w[0]).toEqual([]);
  });
  it.each([
    [{ sexta: [{ abre: "25:00", fecha: "02:00" }] }],
    [{ sexta: [{ abre: "18:00", fecha: "18:00" }] }],
    [{ sexta: [{ abre: "1", fecha: "2" }, { abre: "3", fecha: "4" }, { abre: "5", fecha: "6" }] }],
  ])("inválido %j → erro", (arg) => {
    expect(() => parseWeekArg(arg as never)).toThrow();
  });
});

describe("chamados", () => {
  it("lista pendentes do bar", async () => {
    db.listPendingCalls.mockResolvedValue([{ id: "h1", locationLabel: "Mesa 3", reason: "PAYMENT", createdAt: new Date(Date.now() - 5 * 60_000), orderId: null }]);
    const t = txt(await call("chamados_pendentes"));
    expect(db.listPendingCalls).toHaveBeenCalledWith("e1");
    expect(t).toContain("Mesa 3");
    expect(t).toContain("h1");
  });
  it("marcar atendido: só chamado pendente do bar; audita", async () => {
    db.helpFind.mockResolvedValue({ id: "h1", locationLabel: "Mesa 3" });
    await call("chamado_atendido", { id: "h1" });
    expect(db.helpFind.mock.calls[0][0].where).toEqual({ id: "h1", establishmentId: "e1", status: "PENDING" });
    expect(db.handleCall).toHaveBeenCalledWith("h1", null, "e1");
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("chamado de outro bar / já atendido → erro sem gravar", async () => {
    db.helpFind.mockResolvedValue(null);
    const r = await call("chamado_atendido", { id: "x" });
    expect(r.isError).toBe(true);
    expect(db.handleCall).not.toHaveBeenCalled();
  });
});

describe("cozinha", () => {
  it("status: sem configuração → sempre aberta", async () => {
    const t = txt(await call("cozinha_status"));
    expect(t).toMatch(/sempre aberta|sem horário/i);
  });
  it("configurar horário e categorias", async () => {
    await call("cozinha_configurar", { horario: { sexta: [{ abre: "18:00", fecha: "23:00" }] }, categorias: ["Alimentos"] });
    const [est, hours, cats] = db.saveKitchenConfig.mock.calls[0];
    expect(est).toBe("e1");
    expect((hours as unknown[])[5]).toEqual([{ o: "18:00", c: "23:00" }]);
    expect(cats).toEqual(["Alimentos"]);
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("só categorias mantém o horário atual", async () => {
    const cur = [[], [], [], [], [], [{ o: "18:00", c: "23:00" }], []];
    db.getKitchenConfig.mockResolvedValue({ config: { hours: cur, categories: ["Alimentos"] }, categories: [] });
    await call("cozinha_configurar", { categorias: ["Alimentos", "Snacks"] });
    expect(db.saveKitchenConfig.mock.calls[0][1]).toEqual(cur);
  });
  it("semana sem horário com categorias → avisa que fica SEMPRE aberta", async () => {
    const r = await call("cozinha_configurar", { horario: {}, categorias: ["Alimentos"] });
    expect(txt(r)).toMatch(/sempre aberta/i);
    expect(txt(r)).toMatch(/não dá para fechar|nao da para fechar|não fecha/i);
  });
  it("descrição explica que semana vazia = sempre aberta", async () => {
    const server = new McpServer({ name: "t", version: "1" });
    registerKitchenTools(server, ctx);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: "c", version: "1" });
    await c.connect(b);
    const d = (await c.listTools()).tools.find((t) => t.name === "cozinha_configurar")!.description!;
    expect(d).toMatch(/sem nenhum horário.*sempre aberta/i);
  });
  it("categoria fora da lista → erro", async () => {
    const r = await call("cozinha_configurar", { categorias: ["Pizzas"] });
    expect(r.isError).toBe(true);
    expect(db.saveKitchenConfig).not.toHaveBeenCalled();
  });
  it("horário inválido → erro sem gravar", async () => {
    const r = await call("cozinha_configurar", { horario: { sexta: [{ abre: "18:00", fecha: "99:00" }] } });
    expect(r.isError).toBe(true);
    expect(db.saveKitchenConfig).not.toHaveBeenCalled();
  });
});
