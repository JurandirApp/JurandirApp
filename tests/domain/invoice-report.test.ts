import { describe, expect, it } from "vitest";
import {
  buildInvoiceReport,
  invoiceReportCsv,
  type ReportOrderInput,
} from "@/lib/domain/invoice-report";

// 2026-12-01 21:35 em Brasília = 2026-12-02 00:35 UTC.
const AT = new Date("2026-12-02T00:35:00Z");

function order(p: Partial<ReportOrderInput> = {}): ReportOrderInput {
  return {
    id: "o1",
    number: 101,
    code: "PED-ABC",
    createdAt: AT,
    locationLabel: "Mesa 4",
    subtotal: 50,
    serviceFee: 5,
    platformFee: 0.55,
    total: 55.55,
    invoiceIssuedAt: null,
    method: "PIX",
    shares: [],
    items: [
      { name: "Chopp", qty: 2, unitPrice: 15 },
      { name: "Porção de batata", qty: 1, unitPrice: 20 },
    ],
    ...p,
  };
}

describe("buildInvoiceReport", () => {
  it("resume total pago, itens, forma de pagamento e pendentes", () => {
    const r = buildInvoiceReport([
      order(),
      order({ id: "o2", number: 102, method: "CREDIT", total: 22.22, subtotal: 20, serviceFee: 2, platformFee: 0.22, items: [{ name: "Chopp", qty: 1, unitPrice: 20 }], invoiceIssuedAt: AT }),
    ]);
    expect(r.summary.orders).toBe(2);
    expect(r.summary.total).toBe(77.77);
    expect(r.summary.subtotal).toBe(70);
    expect(r.summary.serviceFee).toBe(7);
    expect(r.summary.issued).toBe(1);
    expect(r.summary.pending).toBe(1);
    expect(r.summary.byMethod).toEqual({ PIX: 55.55, CREDIT: 22.22, DEBIT: 0, OTHER: 0 });
  });

  it("agrupa os produtos por nome somando quantidade e valor", () => {
    const r = buildInvoiceReport([
      order(),
      order({ id: "o2", items: [{ name: "Chopp", qty: 3, unitPrice: 15 }] }),
    ]);
    expect(r.summary.byProduct).toEqual([
      { name: "Chopp", qty: 5, amount: 75 },
      { name: "Porção de batata", qty: 1, amount: 20 },
    ]);
  });

  it("conta dividida: soma cada parte paga na forma dela", () => {
    const r = buildInvoiceReport([
      order({
        method: null,
        shares: [
          { amount: 30, method: "PIX", paid: true },
          { amount: 25.55, method: "DEBIT", paid: true },
        ],
      }),
    ]);
    expect(r.summary.byMethod).toEqual({ PIX: 30, CREDIT: 0, DEBIT: 25.55, OTHER: 0 });
    expect(r.rows[0].methods).toEqual(["PIX", "DEBIT"]);
  });

  it("ordena os pedidos do mais antigo para o mais novo", () => {
    const r = buildInvoiceReport([
      order({ id: "b", number: 2, createdAt: new Date("2026-12-02T02:00:00Z") }),
      order({ id: "a", number: 1, createdAt: new Date("2026-12-02T01:00:00Z") }),
    ]);
    expect(r.rows.map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("invoiceReportCsv", () => {
  it("uma linha por item, separador ; e valores no formato brasileiro", () => {
    const csv = invoiceReportCsv(buildInvoiceReport([order()]));
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines[0]).toBe(
      "Pedido;Código;Data;Hora;Mesa;Item;Quantidade;Preço unitário;Total do item;Subtotal do pedido;Taxa de serviço;Taxa Jurandir;Total pago;Forma de pagamento;Nota emitida",
    );
    expect(lines[1]).toBe(
      "101;PED-ABC;01/12/2026;21:35;Mesa 4;Chopp;2;15,00;30,00;50,00;5,00;0,55;55,55;Pix;Não",
    );
    expect(lines[2]).toContain(";Porção de batata;1;20,00;20,00;");
    expect(lines).toHaveLength(3);
  });

  it("protege campos com ; aspas e fórmulas", () => {
    const csv = invoiceReportCsv(
      buildInvoiceReport([order({ items: [{ name: '=HYPERLINK("x");a', qty: 1, unitPrice: 1 }] })]),
    );
    expect(csv).toContain(`;"'=HYPERLINK(""x"");a";`);
  });

  it("conta dividida aparece como as formas das partes", () => {
    const csv = invoiceReportCsv(
      buildInvoiceReport([
        order({ method: null, shares: [{ amount: 30, method: "PIX", paid: true }, { amount: 25.55, method: "CREDIT", paid: true }], invoiceIssuedAt: AT }),
      ]),
    );
    expect(csv).toContain(";Dividida (Pix + Crédito);Sim");
  });
});
