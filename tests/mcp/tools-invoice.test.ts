import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const db = vi.hoisted(() => ({
  loadInvoiceReport: vi.fn(), setInvoiceIssued: vi.fn(), findEstOrder: vi.fn(), emit: vi.fn(),
  estFind: vi.fn(), docFind: vi.fn(), getSession: vi.fn(), connFind: vi.fn(),
}));
vi.mock("@/lib/db/invoice-report", () => ({ loadInvoiceReport: db.loadInvoiceReport, setInvoiceIssued: db.setInvoiceIssued }));
vi.mock("@/lib/db/mcp-ops", () => ({ findEstOrder: db.findEstOrder }));
vi.mock("@/lib/db/fiscal", () => ({ emitFiscalForOrder: db.emit }));
vi.mock("@/lib/auth/session", () => ({ getSession: db.getSession }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: { establishment: { findUnique: db.estFind }, fiscalDocument: { findUnique: db.docFind }, mcpConnection: { findUnique: db.connFind } },
}));

import { registerInvoiceTools } from "@/lib/mcp/tools/invoice";
import { signReportToken, verifyReportToken } from "@/lib/auth/report-link";
import { signPrintToken } from "@/lib/auth/print-link";
import { GET as csvGET } from "@/app/api/painel/relatorio-nf/route";
import type { McpCtx } from "@/lib/mcp/context";

const ctx = { establishmentId: "e1", connectionId: "c1", audit: vi.fn(), assertWriteBudget: vi.fn() } satisfies McpCtx;
async function call(name: string, args: Record<string, unknown> = {}) {
  const server = new McpServer({ name: "t", version: "1" });
  registerInvoiceTools(server, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "c", version: "1" });
  await c.connect(b);
  return (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
}
const txt = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join("\n");

const REPORT = {
  rows: [],
  summary: {
    orders: 3, subtotal: 100, serviceFee: 10, platformFee: 2, total: 110, issued: 1, pending: 2,
    byMethod: { PIX: 60, CREDIT: 50, DEBIT: 0, OTHER: 0 },
    byProduct: [{ name: "Chopp", qty: 5, amount: 60, fiscal: null }, { name: "Batata", qty: 1, amount: 40, fiscal: { ncm: "2004" } }],
  },
};
const order = (over: Record<string, unknown> = {}) => ({ id: "o1", number: 77, code: "PED-1", status: "DELIVERED", total: 30, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  process.env.APP_BASE_URL = "https://jurandir.app.br";
  ctx.assertWriteBudget.mockResolvedValue(undefined);
  db.loadInvoiceReport.mockResolvedValue(REPORT);
  db.findEstOrder.mockResolvedValue(order());
  db.estFind.mockResolvedValue({ fiscalMode: "MANUAL" });
  db.docFind.mockResolvedValue(null);
  db.emit.mockResolvedValue({ ok: true, status: "PROCESSING" });
  db.setInvoiceIssued.mockResolvedValue(2);
  db.getSession.mockResolvedValue(null);
  db.connFind.mockResolvedValue({ id: "c1", establishmentId: "e1", revokedAt: null });
});

describe("token do relatório", () => {
  it("preso ao bar e ao período; outro tipo de token não serve", async () => {
    const t = await signReportToken("e1", "c1", "2026-12-01", "2026-12-03");
    expect(await verifyReportToken(t)).toEqual({ establishmentId: "e1", connectionId: "c1", from: "2026-12-01", to: "2026-12-03" });
    expect(await verifyReportToken(await signPrintToken("e1"))).toBeNull();
    expect(await verifyReportToken("lixo")).toBeNull();
  });
  it("rota CSV aceita o token e usa o bar/período DELE (ignora de/ate da URL)", async () => {
    const t = await signReportToken("e1", "c1", "2026-12-01", "2026-12-03");
    const r = await csvGET(new Request(`https://jurandir.app.br/api/painel/relatorio-nf?t=${t}&de=2020-01-01&ate=2020-01-02`));
    expect(r.status).toBe(200);
    expect(db.loadInvoiceReport).toHaveBeenCalledWith("e1", "2026-12-01", "2026-12-03");
  });
  it("conexão desconectada (ou de outro bar) → link do relatório deixa de valer", async () => {
    const t = await signReportToken("e1", "c1", "2026-12-01", "2026-12-03");
    db.connFind.mockResolvedValue({ id: "c1", establishmentId: "e1", revokedAt: new Date() });
    expect(await verifyReportToken(t)).toBeNull();
    db.connFind.mockResolvedValue({ id: "c1", establishmentId: "e2", revokedAt: null });
    expect(await verifyReportToken(t)).toBeNull();
    const r = await csvGET(new Request(`https://jurandir.app.br/api/painel/relatorio-nf?t=${t}`));
    expect(r.status).toBe(401);
  });
  it("rota CSV sem sessão e sem token → 401", async () => {
    const r = await csvGET(new Request("https://jurandir.app.br/api/painel/relatorio-nf?de=2026-12-01&ate=2026-12-03"));
    expect(r.status).toBe(401);
  });
});

describe("nf_relatorio", () => {
  it("resumo + links de planilha e PDF do período", async () => {
    const t = txt(await call("nf_relatorio", { de: "2026-12-01", ate: "2026-12-03" }));
    expect(db.loadInvoiceReport).toHaveBeenCalledWith("e1", "2026-12-01", "2026-12-03");
    expect(t).toContain("R$ 110,00");
    expect(t).toMatch(/2 .*pendente/);
    expect(t).toMatch(/Chopp.*sem NCM/i);
    const urls = t.match(/https:\/\/\S+/g)!;
    expect(urls.some((u) => u.startsWith("https://jurandir.app.br/api/painel/relatorio-nf?t="))).toBe(true);
    expect(urls.some((u) => u.startsWith("https://jurandir.app.br/painel/relatorio-nf?t="))).toBe(true);
  });
  it("período inválido → erro claro", async () => {
    db.loadInvoiceReport.mockRejectedValue(new Error("invalid_range"));
    const r = await call("nf_relatorio", { de: "2026-01-01", ate: "2026-12-01" });
    expect(r.isError).toBe(true);
    expect(txt(r)).toMatch(/93 dias/);
  });
});

describe("nf_marcar_emitidas", () => {
  it("resolve pedidos do bar, marca e audita; avisa os não encontrados", async () => {
    db.findEstOrder.mockImplementation(async (_e: string, ref: string) => (ref === "999" ? null : order({ id: `o${ref}`, number: Number(ref) })));
    const t = txt(await call("nf_marcar_emitidas", { pedidos: ["77", "78", "999"] }));
    expect(db.setInvoiceIssued).toHaveBeenCalledWith("e1", ["o77", "o78"], true);
    expect(t).toMatch(/2 pedido/);
    expect(t).toContain("999");
    expect(ctx.audit).toHaveBeenCalled();
  });
});

describe("nf_emitir", () => {
  it("sem confirmar → prévia, nada emitido", async () => {
    const t = txt(await call("nf_emitir", { pedido: "77" }));
    expect(t).toMatch(/PRÉVIA/);
    expect(db.emit).not.toHaveBeenCalled();
  });
  it("confirmar → emite manual e audita", async () => {
    const r = await call("nf_emitir", { pedido: "77", confirmar: true });
    expect(r.isError).toBeFalsy();
    expect(db.emit).toHaveBeenCalledWith("o1", { manual: true });
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("aguardando pagamento → recusa", async () => {
    db.findEstOrder.mockResolvedValue(order({ status: "AWAITING_PAYMENT" }));
    const r = await call("nf_emitir", { pedido: "77", confirmar: true });
    expect(r.isError).toBe(true);
    expect(db.emit).not.toHaveBeenCalled();
  });
  it("emissão desligada → recusa e manda configurar no painel", async () => {
    db.estFind.mockResolvedValue({ fiscalMode: "OFF" });
    const r = await call("nf_emitir", { pedido: "77", confirmar: true });
    expect(r.isError).toBe(true);
    expect(txt(r)).toMatch(/painel/i);
    expect(db.emit).not.toHaveBeenCalled();
  });
  it("já tem nota autorizada → não emite de novo", async () => {
    db.docFind.mockResolvedValue({ status: "AUTHORIZED", numero: 12, danfeUrl: "https://x/danfe.pdf" });
    const t = txt(await call("nf_emitir", { pedido: "77", confirmar: true }));
    expect(t).toMatch(/já tem nota/i);
    expect(db.emit).not.toHaveBeenCalled();
  });
  it("última tentativa terminou em ERRO → não reemite pelo assistente (evita nota em dobro), manda conferir no painel", async () => {
    db.docFind.mockResolvedValue({ status: "ERROR", numero: null, danfeUrl: null });
    const r = await call("nf_emitir", { pedido: "77", confirmar: true });
    expect(r.isError).toBe(true);
    expect(txt(r)).toMatch(/painel/i);
    expect(db.emit).not.toHaveBeenCalled();
  });
  it("pedido de outro bar → não encontrado", async () => {
    db.findEstOrder.mockResolvedValue(null);
    expect((await call("nf_emitir", { pedido: "1", confirmar: true })).isError).toBe(true);
  });
  it("falha do emissor → erro com a mensagem do emissor", async () => {
    db.emit.mockResolvedValue({ ok: false, error: "NCM ausente no item Chopp" });
    const r = await call("nf_emitir", { pedido: "77", confirmar: true });
    expect(r.isError).toBe(true);
    expect(txt(r)).toContain("NCM ausente");
  });
});
