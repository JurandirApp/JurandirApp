import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const db = vi.hoisted(() => ({
  listWaiters: vi.fn(), deleteWaiter: vi.fn(), createWaiterInvite: vi.fn(), listPendingInvites: vi.fn(),
}));
vi.mock("@/lib/db/waiters", () => ({ listWaiters: db.listWaiters, deleteWaiter: db.deleteWaiter }));
vi.mock("@/lib/db/waiter-invites", () => ({ createWaiterInvite: db.createWaiterInvite, listPendingInvites: db.listPendingInvites }));

import { registerWaiterTools } from "@/lib/mcp/tools/waiters";
import type { McpCtx } from "@/lib/mcp/context";

const ctx = { establishmentId: "e1", connectionId: "c1", audit: vi.fn(), assertWriteBudget: vi.fn() } satisfies McpCtx;
async function call(name: string, args: Record<string, unknown> = {}) {
  const server = new McpServer({ name: "t", version: "1" });
  registerWaiterTools(server, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "c", version: "1" });
  await c.connect(b);
  return (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
}
const txt = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join("\n");

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_BASE_URL = "https://jurandir.app.br";
  ctx.assertWriteBudget.mockResolvedValue(undefined);
  db.listWaiters.mockResolvedValue([{ id: "w1", name: "Ana", user: "ana", deliveries: 10, products: 25 }]);
  db.listPendingInvites.mockResolvedValue([{ id: "i1", name: "João", expiresAt: new Date(Date.now() + 3600_000) }]);
  db.createWaiterInvite.mockResolvedValue({ token: "TOKEN123", expiresAt: new Date(Date.now() + 86_400_000) });
});

describe("garcons_listar", () => {
  it("garçons do bar + convites pendentes, sem senha", async () => {
    const t = txt(await call("garcons_listar"));
    expect(db.listWaiters).toHaveBeenCalledWith("e1");
    expect(t).toContain("Ana");
    expect(t).toContain("w1");
    expect(t).toMatch(/João/);
    expect(t).not.toMatch(/senha|password|hash/i);
  });
});

describe("garcom_convidar", () => {
  it("cria convite preso à conexão e devolve o link; nunca pede senha", async () => {
    const t = txt(await call("garcom_convidar", { nome: "João" }));
    expect(db.createWaiterInvite).toHaveBeenCalledWith("e1", "c1", "João");
    expect(t).toContain("https://jurandir.app.br/convite-garcom?t=TOKEN123");
    expect(t).toMatch(/24 h/);
    expect(ctx.audit).toHaveBeenCalled();
    expect(JSON.stringify(ctx.audit.mock.calls)).not.toContain("TOKEN123");
  });
  it("schema não tem campo de senha nem de login", async () => {
    const server = new McpServer({ name: "t", version: "1" });
    registerWaiterTools(server, ctx);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: "c", version: "1" });
    await c.connect(b);
    const tools = (await c.listTools()).tools;
    for (const tl of tools) expect(JSON.stringify(tl.inputSchema)).not.toMatch(/senha|password/i);
  });
});

describe("garcom_remover", () => {
  it("sem confirmar → prévia", async () => {
    const t = txt(await call("garcom_remover", { id: "w1" }));
    expect(t).toContain("Ana");
    expect(db.deleteWaiter).not.toHaveBeenCalled();
  });
  it("confirmar → remove escopado e audita", async () => {
    db.deleteWaiter.mockResolvedValue({ count: 1 });
    await call("garcom_remover", { id: "w1", confirmar: true });
    expect(db.deleteWaiter).toHaveBeenCalledWith("w1", "e1");
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("garçom de outro bar → não encontrado", async () => {
    const r = await call("garcom_remover", { id: "x", confirmar: true });
    expect(r.isError).toBe(true);
    expect(db.deleteWaiter).not.toHaveBeenCalled();
  });
});
