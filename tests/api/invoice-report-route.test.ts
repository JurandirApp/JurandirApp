import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  load: vi.fn(),
  setIssued: vi.fn(),
  sign: vi.fn(),
}));
vi.mock("@/lib/auth/bearer", () => ({ authEstablishment: m.auth }));
vi.mock("@/lib/db/invoice-report", () => ({ loadInvoiceReport: m.load, setInvoiceIssued: m.setIssued }));
vi.mock("@/lib/auth/print-link", () => ({ signPrintToken: m.sign }));

import { GET, POST } from "@/app/api/public/establishment/invoice-report/route";

const get = (qs: string) => GET(new Request(`https://jurandir.app.br/api/public/establishment/invoice-report?${qs}`));
const post = (body: unknown) =>
  POST(new Request("https://jurandir.app.br/api/public/establishment/invoice-report", { method: "POST", body: JSON.stringify(body) }));

const REPORT = {
  rows: [{ id: "o1", at: new Date("2026-12-02T00:35:00Z"), issued: false, issuedBy: null }],
  summary: { orders: 1 },
};

describe("/api/public/establishment/invoice-report (app do bar)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.auth.mockResolvedValue({ establishmentId: "est1" });
    m.load.mockResolvedValue(REPORT);
    m.sign.mockResolvedValue("TOKEN");
  });

  it("sem login → 401", async () => {
    m.auth.mockResolvedValue(null);
    expect((await get("de=2026-12-01&ate=2026-12-01")).status).toBe(401);
    expect((await post({ orderIds: ["o1"], issued: true })).status).toBe(401);
    expect(m.load).not.toHaveBeenCalled();
  });

  it("GET devolve o relatório do bar logado + links de planilha e PDF", async () => {
    const res = await get("de=2026-12-01&ate=2026-12-01&lang=es");
    expect(res.status).toBe(200);
    expect(m.load).toHaveBeenCalledWith("est1", "2026-12-01", "2026-12-01");
    expect(m.sign).toHaveBeenCalledWith("est1", undefined, "invoice-report");
    const j = await res.json();
    expect(j.report.rows[0].at).toBe("2026-12-02T00:35:00.000Z");
    expect(j.sheetUrl).toBe("https://jurandir.app.br/api/painel/relatorio-nf?de=2026-12-01&ate=2026-12-01&t=TOKEN");
    expect(j.pdfUrl).toBe("https://jurandir.app.br/es/painel/relatorio-nf?de=2026-12-01&ate=2026-12-01&t=TOKEN");
  });

  it("período inválido → 400", async () => {
    m.load.mockRejectedValue(new Error("invalid_range"));
    const res = await get("de=x&ate=y");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_range" });
  });

  it("POST marca/desmarca só no bar logado", async () => {
    m.setIssued.mockResolvedValue(2);
    const res = await post({ orderIds: ["a", "b"], issued: true });
    expect(res.status).toBe(200);
    expect(m.setIssued).toHaveBeenCalledWith("est1", ["a", "b"], true);
    expect(await res.json()).toEqual({ ok: true, count: 2 });
  });

  it("POST com corpo fora do formato → 422 sem tocar no banco", async () => {
    expect((await post({ orderIds: "a", issued: true })).status).toBe(422);
    expect((await post({ orderIds: ["a"], issued: "sim" })).status).toBe(422);
    expect((await post({ orderIds: [1, 2], issued: true })).status).toBe(422);
    expect(m.setIssued).not.toHaveBeenCalled();
  });
});
