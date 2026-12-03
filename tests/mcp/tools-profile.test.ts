import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const db = vi.hoisted(() => ({ estFind: vi.fn(), estUpdate: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { establishment: { findUnique: db.estFind, update: db.estUpdate } } }));

import { registerProfileTools } from "@/lib/mcp/tools/profile";
import { verifyPhotoLinkToken } from "@/lib/mcp/photo-link";
import type { McpCtx } from "@/lib/mcp/context";

const ctx = { establishmentId: "e1", connectionId: "c1", audit: vi.fn(), assertWriteBudget: vi.fn() } satisfies McpCtx;
async function client() {
  const server = new McpServer({ name: "t", version: "1" });
  registerProfileTools(server, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "c", version: "1" });
  await c.connect(b);
  return c;
}
async function call(name: string, args: Record<string, unknown> = {}) {
  return (await (await client()).callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
}
const txt = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join("\n");

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  process.env.APP_BASE_URL = "https://jurandir.app.br";
  ctx.assertWriteBudget.mockResolvedValue(undefined);
  db.estFind.mockResolvedValue({
    name: "Bar do Zé", tagline: null, description: null, address: "Rua A, 1", weeklyHours: [[], [], [], [], [], [{ o: "18:00", c: "02:00" }], []],
    phone: null, email: null, website: null, whatsapp: "11999990000", instagram: "@bardoze", logoImg: null, coverImg: "x", serviceFeePct: 10,
  });
});

describe("perfil_ver", () => {
  it("mostra o perfil e não fala de taxa", async () => {
    const t = txt(await call("perfil_ver"));
    expect(t).toContain("Bar do Zé");
    expect(t).toContain("@bardoze");
    expect(t).toMatch(/Sex/);
    expect(t).not.toMatch(/taxa/i);
  });
});

describe("perfil_editar", () => {
  it("só os campos informados; audita", async () => {
    await call("perfil_editar", { instagram: "@novo", endereco: "Rua B, 2" });
    expect(db.estUpdate).toHaveBeenCalledWith({ where: { id: "e1" }, data: { instagram: "@novo", address: "Rua B, 2" } });
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("horário recalcula texto e virada do dia, como o painel", async () => {
    await call("perfil_editar", { horario: { sexta: [{ abre: "18:00", fecha: "02:00" }], sabado: [{ abre: "18:00", fecha: "02:00" }] } });
    const data = db.estUpdate.mock.calls[0][0].data;
    expect(data.weeklyHours[5]).toEqual([{ o: "18:00", c: "02:00" }]);
    expect(typeof data.hours).toBe("string");
    expect(typeof data.dayStartHour).toBe("number");
    expect(data.dayStartSet).toBe(true);
  });
  it("dias com acento (terça, sábado) não somem; resposta mostra o horário salvo", async () => {
    const r = await call("perfil_editar", { horario: { "terça": [{ abre: "18:00", fecha: "02:00" }], "sábado": [{ abre: "18:00", fecha: "02:00" }] } });
    const data = db.estUpdate.mock.calls[0][0].data;
    expect(data.weeklyHours[2]).toEqual([{ o: "18:00", c: "02:00" }]);
    expect(data.weeklyHours[6]).toEqual([{ o: "18:00", c: "02:00" }]);
    expect(txt(r)).toMatch(/Ter/);
  });
  it("dia desconhecido → erro (não vira fechado em silêncio)", async () => {
    const r = await call("perfil_editar", { horario: { sextou: [{ abre: "18:00", fecha: "02:00" }] } });
    expect(r.isError).toBe(true);
    expect(db.estUpdate).not.toHaveBeenCalled();
  });
  it("campo vazio limpa (exceto nome)", async () => {
    await call("perfil_editar", { site: "" });
    expect(db.estUpdate.mock.calls[0][0].data).toEqual({ website: null });
  });
  it("nome vazio → erro", async () => {
    expect((await call("perfil_editar", { nome: "  " })).isError).toBe(true);
    expect(db.estUpdate).not.toHaveBeenCalled();
  });
  it("nada informado → erro", async () => {
    expect((await call("perfil_editar", {})).isError).toBe(true);
  });
  it("horário inválido → erro sem gravar", async () => {
    expect((await call("perfil_editar", { horario: { sexta: [{ abre: "18h", fecha: "2h" }] } })).isError).toBe(true);
    expect(db.estUpdate).not.toHaveBeenCalled();
  });
  it("taxa de serviço não existe na ferramenta", async () => {
    const tools = (await (await client()).listTools()).tools;
    const schema = JSON.stringify(tools.find((t) => t.name === "perfil_editar")!.inputSchema);
    expect(schema).not.toMatch(/taxa|serviceFee|fee/i);
  });
});

describe("perfil_link_imagens", () => {
  it("link de fotos do bar e da conexão", async () => {
    const t = txt(await call("perfil_link_imagens"));
    const tok = decodeURIComponent(t.match(/t=([^\s]+)/)![1]);
    expect(await verifyPhotoLinkToken(tok)).toEqual({ establishmentId: "e1", connectionId: "c1" });
    expect(t).toMatch(/logo/i);
  });
});
