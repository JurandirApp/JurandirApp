import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const db = vi.hoisted(() => ({
  listQrSpots: vi.fn(), createQrSpotsBatch: vi.fn(), deleteQrSpot: vi.fn(),
  getEstQrTent: vi.fn(), setEstQrTent: vi.fn(),
  listTableTracking: vi.fn(), listTableDetail: vi.fn(),
}));
vi.mock("@/lib/db/qr", () => ({ listQrSpots: db.listQrSpots, createQrSpotsBatch: db.createQrSpotsBatch, deleteQrSpot: db.deleteQrSpot }));
vi.mock("@/lib/db/mcp-ops", () => ({ getEstQrTent: db.getEstQrTent, setEstQrTent: db.setEstQrTent }));
vi.mock("@/lib/db/tracking", () => ({ listTableTracking: db.listTableTracking, listTableDetail: db.listTableDetail }));

import { registerTableTools } from "@/lib/mcp/tools/tables";
import { verifyPrintToken } from "@/lib/auth/print-link";
import type { McpCtx } from "@/lib/mcp/context";

const ctx = { establishmentId: "e1", connectionId: "c1", audit: vi.fn(), assertWriteBudget: vi.fn() } satisfies McpCtx;
async function call(name: string, args: Record<string, unknown> = {}) {
  const server = new McpServer({ name: "t", version: "1" });
  registerTableTools(server, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "c", version: "1" });
  await c.connect(b);
  return (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
}
const txt = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join("\n");

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  process.env.APP_BASE_URL = "https://jurandir.app.br";
  ctx.assertWriteBudget.mockResolvedValue(undefined);
  db.listQrSpots.mockResolvedValue([{ id: "q1", label: "Mesa 1" }, { id: "q2", label: "Mesa 2" }]);
  db.createQrSpotsBatch.mockResolvedValue({ created: 2, skipped: 1, spots: [] });
  db.getEstQrTent.mockResolvedValue({ showLabel: true, showLogo: true, headline1: "Peça aqui" });
});

describe("mesas_listar", () => {
  it("lista as mesas do bar", async () => {
    const t = txt(await call("mesas_listar"));
    expect(db.listQrSpots).toHaveBeenCalledWith("e1");
    expect(t).toContain("Mesa 1");
    expect(t).toContain("q2");
  });
});

describe("mesas_criar", () => {
  it("faixa → rótulos com prefixo; repetidos contados; audita", async () => {
    const t = txt(await call("mesas_criar", { prefixo: "Mesa", de: 1, ate: 3 }));
    expect(db.createQrSpotsBatch).toHaveBeenCalledWith("e1", ["Mesa 1", "Mesa 2", "Mesa 3"]);
    expect(t).toMatch(/2 criada/);
    expect(t).toMatch(/1 .*(já existia|repetid)/);
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("lista de nomes", async () => {
    await call("mesas_criar", { nomes: ["Guarda-sol 1", " Bar "] });
    expect(db.createQrSpotsBatch).toHaveBeenCalledWith("e1", ["Guarda-sol 1", "Bar"]);
  });
  it("mais de 200 → erro sem gravar", async () => {
    const r = await call("mesas_criar", { prefixo: "Mesa", de: 1, ate: 201 });
    expect(r.isError).toBe(true);
    expect(db.createQrSpotsBatch).not.toHaveBeenCalled();
  });
  it("rótulo grande demais → erro", async () => {
    const r = await call("mesas_criar", { nomes: ["x".repeat(61)] });
    expect(r.isError).toBe(true);
    expect(db.createQrSpotsBatch).not.toHaveBeenCalled();
  });
  it("sem nomes nem faixa → erro", async () => {
    expect((await call("mesas_criar", {})).isError).toBe(true);
  });
});

describe("mesas_remover", () => {
  it("sem confirmar → prévia com nomes, nada removido", async () => {
    const t = txt(await call("mesas_remover", { ids: ["q1"] }));
    expect(t).toContain("Mesa 1");
    expect(db.deleteQrSpot).not.toHaveBeenCalled();
  });
  it("confirmar → remove escopado e audita", async () => {
    await call("mesas_remover", { ids: ["q1", "de-outro-bar"], confirmar: true });
    expect(db.deleteQrSpot).toHaveBeenCalledTimes(1);
    expect(db.deleteQrSpot).toHaveBeenCalledWith("q1", "e1");
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("só ids de outro bar → erro", async () => {
    const r = await call("mesas_remover", { ids: ["x"], confirmar: true });
    expect(r.isError).toBe(true);
    expect(db.deleteQrSpot).not.toHaveBeenCalled();
  });
});

describe("mesas_link_display", () => {
  it("link de impressão de 30 min do bar, com a mesa opcional", async () => {
    const t = txt(await call("mesas_link_display", { mesa: "Mesa 1" }));
    const url = new URL(t.match(/https:\/\/\S+/)![0]);
    expect(`${url.origin}${url.pathname}`).toBe("https://jurandir.app.br/painel/qr-lote");
    expect(url.searchParams.get("mesa")).toBe("Mesa 1");
    expect(await verifyPrintToken(url.searchParams.get("t"))).toBe("e1");
    expect(t).toMatch(/30 min/);
  });
});

describe("mesas_personalizar_display", () => {
  it("mescla com o atual, normaliza e audita", async () => {
    await call("mesas_personalizar_display", { balao: "  Escaneie  e peça ", mostrarLogo: false, fundoLogo: "#FF0000" });
    expect(db.setEstQrTent).toHaveBeenCalledWith("e1", {
      showLabel: true, showLogo: false, headline1: "Peça aqui", bubble: "Escaneie e peça", logoBg: "#ff0000",
    });
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("texto maior que o display comporta → erro, nada salvo", async () => {
    const r = await call("mesas_personalizar_display", { titulo1: "x".repeat(29) });
    expect(r.isError).toBe(true);
    expect(db.setEstQrTent).not.toHaveBeenCalled();
  });
  it("cor de fundo inválida → erro (não apaga a cor atual)", async () => {
    const r = await call("mesas_personalizar_display", { fundoLogo: "preto" });
    expect(r.isError).toBe(true);
    expect(db.setEstQrTent).not.toHaveBeenCalled();
  });
  it("texto vazio volta ao padrão", async () => {
    await call("mesas_personalizar_display", { titulo1: "" });
    expect(db.setEstQrTent.mock.calls[0][1].headline1).toBeUndefined();
  });
});

describe("mesas_rastreio", () => {
  it("resumo do dia", async () => {
    db.listTableTracking.mockResolvedValue({ tables: [{ label: "Mesa 1", registered: true, customers: 2, orderCount: 3, revenue: 90, lastOrderAt: new Date("2026-12-03T22:00:00Z") }] });
    const t = txt(await call("mesas_rastreio", { dia: "2026-12-03" }));
    expect(db.listTableTracking).toHaveBeenCalledWith("e1", "2026-12-03");
    expect(t).toContain("Mesa 1");
    expect(t).toContain("R$ 90,00");
  });
  it("detalhe de uma mesa sem telefone do cliente", async () => {
    db.listTableDetail.mockResolvedValue({
      label: "Mesa 1", registered: true, customers: 1, orderCount: 1, total: 30,
      clients: [{ key: "k", name: "Ana", phone: "11999990000", orderCount: 1, total: 30, orders: [
        { number: 5, code: "X", items: [{ name: "Chopp", qty: 2 }], placedAt: new Date(), deliveredAt: null, waiter: null, total: 30 },
      ] }],
    });
    const t = txt(await call("mesas_rastreio", { dia: "2026-12-03", mesa: "Mesa 1" }));
    expect(db.listTableDetail).toHaveBeenCalledWith("e1", "2026-12-03", "Mesa 1");
    expect(t).toContain("Ana");
    expect(t).toContain("2x Chopp");
    expect(t).not.toContain("11999990000");
  });
  it("dia inválido → erro", async () => {
    expect((await call("mesas_rastreio", { dia: "03/12/2026" })).isError).toBe(true);
    expect(db.listTableTracking).not.toHaveBeenCalled();
  });
});
