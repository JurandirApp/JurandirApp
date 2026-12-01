import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn(), estFind: vi.fn(), menuFind: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    order: { findMany: m.findMany, updateMany: m.updateMany },
    establishment: { findUnique: m.estFind },
    menuItem: { findMany: m.menuFind },
  },
}));

import { loadInvoiceReport, setInvoiceIssued } from "@/lib/db/invoice-report";

describe("loadInvoiceReport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.estFind.mockResolvedValue({ dayStartHour: 0 });
    m.findMany.mockResolvedValue([
      {
        id: "o1", number: 7, code: "PED-1", createdAt: new Date("2026-12-01T15:00:00Z"), locationLabel: "Mesa 1",
        subtotal: 10, serviceFee: 1, platformFee: 0.11, total: 11.11, invoiceIssuedAt: null,
        payment: { method: "PIX" }, splitShares: [], fiscalDocument: { status: "AUTHORIZED" },
        items: [{ name: "Água", qty: 1, unitPrice: 10, menuItemId: "m1" }],
      },
    ]);
    m.menuFind.mockResolvedValue([
      { id: "m1", ncm: "22011000", cfop: "5102", cstIcms: null, csosnIcms: "102", cest: null, origem: "0", unidadeComercial: "UN", cClassTrib: null },
    ]);
  });

  it("traz a nota automática e os códigos fiscais do cardápio", async () => {
    const r = await loadInvoiceReport("est1", "2026-12-01", "2026-12-01");
    expect(m.menuFind.mock.calls[0][0].where).toEqual({ id: { in: ["m1"] }, establishmentId: "est1" });
    expect(r.rows[0].issuedBy).toBe("auto");
    expect(r.rows[0].items[0].fiscal).toEqual({
      ncm: "22011000", cfop: "5102", cst: null, csosn: "102", cest: null, origem: "0", unidade: "UN", cClassTrib: null,
    });
  });

  it("busca só pedidos pagos do bar no período (dia de Brasília)", async () => {
    const r = await loadInvoiceReport("est1", "2026-12-01", "2026-12-01");
    const where = m.findMany.mock.calls[0][0].where;
    expect(where.establishmentId).toBe("est1");
    expect(where.status).toEqual({ not: "AWAITING_PAYMENT" });
    expect(where.createdAt.gte.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(where.createdAt.lt.toISOString()).toBe("2026-12-02T03:00:00.000Z");
    expect(r.summary.byMethod.PIX).toBe(11.11);
    expect(r.rows[0].items[0].name).toBe("Água");
  });

  it("recusa período invertido ou maior que 93 dias", async () => {
    await expect(loadInvoiceReport("est1", "2026-12-05", "2026-12-01")).rejects.toThrow("invalid_range");
    await expect(loadInvoiceReport("est1", "2026-01-01", "2026-12-01")).rejects.toThrow("invalid_range");
    await expect(loadInvoiceReport("est1", "x", "2026-12-01")).rejects.toThrow("invalid_range");
  });
});

describe("setInvoiceIssued", () => {
  beforeEach(() => vi.clearAllMocks());

  it("marca só pedidos pagos do próprio bar", async () => {
    m.updateMany.mockResolvedValue({ count: 2 });
    const n = await setInvoiceIssued("est1", ["a", "b"], true);
    const arg = m.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id: { in: ["a", "b"] }, establishmentId: "est1", status: { not: "AWAITING_PAYMENT" } });
    expect(arg.data.invoiceIssuedAt).toBeInstanceOf(Date);
    expect(n).toBe(2);
  });

  it("desmarcar limpa a data", async () => {
    m.updateMany.mockResolvedValue({ count: 1 });
    await setInvoiceIssued("est1", ["a"], false);
    expect(m.updateMany.mock.calls[0][0].data).toEqual({ invoiceIssuedAt: null });
  });

  it("lista vazia ou grande demais não toca no banco", async () => {
    expect(await setInvoiceIssued("est1", [], true)).toBe(0);
    await expect(setInvoiceIssued("est1", Array.from({ length: 501 }, (_, i) => `o${i}`), true)).rejects.toThrow();
    expect(m.updateMany).not.toHaveBeenCalled();
  });
});
