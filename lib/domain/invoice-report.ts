/**
 * Relatório para nota fiscal (fase sem custo): o Jurandir entrega as vendas
 * pagas organizadas e o bar emite as notas no sistema dele. Funções puras —
 * a busca no banco fica em `lib/db/invoice-report.ts`.
 */

export type PayMethod = "PIX" | "CREDIT" | "DEBIT" | "USDC";
export type MethodKey = "PIX" | "CREDIT" | "DEBIT" | "OTHER";

/** Códigos fiscais do produto (do cardápio; preenchidos pelo contador). */
export type ItemFiscal = {
  ncm: string | null;
  cfop: string | null;
  cst: string | null;
  csosn: string | null;
  cest: string | null;
  origem: string | null;
  unidade: string | null;
  cClassTrib: string | null;
};

export type FiscalDocStatus = "QUEUED" | "PROCESSING" | "AUTHORIZED" | "REJECTED" | "ERROR";

export type ReportOrderInput = {
  id: string;
  number: number;
  code: string;
  createdAt: Date;
  locationLabel: string;
  subtotal: number;
  serviceFee: number;
  platformFee: number;
  total: number;
  invoiceIssuedAt: Date | null;
  /** Estado da nota da emissão automática (null = sem nota automática). */
  fiscalStatus?: FiscalDocStatus | null;
  /** Forma do pagamento único (null em conta dividida). */
  method: PayMethod | null;
  /** Partes da conta dividida (vazio = pagamento único). */
  shares: { amount: number; method: PayMethod | null; paid: boolean }[];
  items: { name: string; qty: number; unitPrice: number; fiscal?: ItemFiscal | null }[];
};

export type ReportRow = {
  id: string;
  number: number;
  code: string;
  at: Date;
  table: string;
  items: { name: string; qty: number; unitPrice: number; amount: number; fiscal: ItemFiscal | null }[];
  subtotal: number;
  serviceFee: number;
  platformFee: number;
  total: number;
  methods: MethodKey[];
  split: boolean;
  issued: boolean;
  /** "auto" = autorizada pela emissão do Jurandir; "manual" = o bar marcou. */
  issuedBy: "auto" | "manual" | null;
};

export type InvoiceReport = {
  rows: ReportRow[];
  summary: {
    orders: number;
    subtotal: number;
    serviceFee: number;
    platformFee: number;
    total: number;
    issued: number;
    pending: number;
    byMethod: Record<MethodKey, number>;
    byProduct: { name: string; qty: number; amount: number; fiscal: ItemFiscal | null }[];
  };
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const key = (m: PayMethod | null): MethodKey =>
  m === "PIX" || m === "CREDIT" || m === "DEBIT" ? m : "OTHER";

export function buildInvoiceReport(orders: ReportOrderInput[]): InvoiceReport {
  const byMethod: Record<MethodKey, number> = { PIX: 0, CREDIT: 0, DEBIT: 0, OTHER: 0 };
  const products = new Map<string, { name: string; qty: number; amount: number; fiscal: ItemFiscal | null }>();
  const sorted = [...orders].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  const rows: ReportRow[] = sorted.map((o) => {
    const split = o.shares.length > 0;
    const issuedBy: ReportRow["issuedBy"] =
      o.fiscalStatus === "AUTHORIZED" ? "auto" : o.invoiceIssuedAt != null ? "manual" : null;
    const methods: MethodKey[] = [];
    if (split) {
      for (const s of o.shares) {
        if (!s.paid) continue;
        const k = key(s.method);
        byMethod[k] = r2(byMethod[k] + s.amount);
        if (!methods.includes(k)) methods.push(k);
      }
    } else {
      const k = key(o.method);
      byMethod[k] = r2(byMethod[k] + o.total);
      methods.push(k);
    }
    const items = o.items.map((i) => {
      const amount = r2(i.qty * i.unitPrice);
      const fiscal = i.fiscal ?? null;
      const p = products.get(i.name) ?? { name: i.name, qty: 0, amount: 0, fiscal };
      p.qty += i.qty;
      p.amount = r2(p.amount + amount);
      if (!p.fiscal && fiscal) p.fiscal = fiscal;
      products.set(i.name, p);
      return { name: i.name, qty: i.qty, unitPrice: i.unitPrice, amount, fiscal };
    });
    return {
      id: o.id,
      number: o.number,
      code: o.code,
      at: o.createdAt,
      table: o.locationLabel,
      items,
      subtotal: o.subtotal,
      serviceFee: o.serviceFee,
      platformFee: o.platformFee,
      total: o.total,
      methods,
      split,
      issued: issuedBy != null,
      issuedBy,
    };
  });

  const sum = (f: (r: ReportRow) => number) => r2(rows.reduce((s, r) => s + f(r), 0));
  const issued = rows.filter((r) => r.issued).length;
  return {
    rows,
    summary: {
      orders: rows.length,
      subtotal: sum((r) => r.subtotal),
      serviceFee: sum((r) => r.serviceFee),
      platformFee: sum((r) => r.platformFee),
      total: sum((r) => r.total),
      issued,
      pending: rows.length - issued,
      byMethod,
      byProduct: [...products.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name)),
    },
  };
}

export const METHOD_LABEL_PT: Record<MethodKey, string> = {
  PIX: "Pix",
  CREDIT: "Crédito",
  DEBIT: "Débito",
  OTHER: "Outro",
};

export function methodText(row: Pick<ReportRow, "methods" | "split">): string {
  const names = row.methods.map((m) => METHOD_LABEL_PT[m]).join(" + ");
  return row.split ? `Dividida (${names})` : names;
}

const BR_OFFSET_MS = 3 * 60 * 60 * 1000; // Brasília = UTC-3 fixo
const pad = (n: number) => String(n).padStart(2, "0");

/** "dd/mm/aaaa" e "hh:mm" no horário de Brasília. */
export function brDateTime(d: Date): { date: string; time: string } {
  const b = new Date(d.getTime() - BR_OFFSET_MS);
  return {
    date: `${pad(b.getUTCDate())}/${pad(b.getUTCMonth() + 1)}/${b.getUTCFullYear()}`,
    time: `${pad(b.getUTCHours())}:${pad(b.getUTCMinutes())}`,
  };
}

/** "1234,50" — número com vírgula (planilha brasileira). */
export const brMoney = (n: number) => n.toFixed(2).replace(".", ",");

/** Campo de CSV: neutraliza fórmula (=,+,-,@) e põe aspas quando precisa. */
export function cell(v: string | number): string {
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const CSV_HEADER = [
  "Pedido", "Código", "Data", "Hora", "Mesa", "Item", "Quantidade", "Preço unitário",
  "Total do item", "Subtotal do pedido", "Taxa de serviço", "Taxa Jurandir", "Total pago",
  "Forma de pagamento", "Nota emitida", "NCM", "CFOP", "CST/CSOSN", "CEST", "Origem", "Unidade",
  "cClassTrib",
];

/** Planilha (CSV que o Excel brasileiro abre direto): uma linha por item. */
export function invoiceReportCsv(report: InvoiceReport): string {
  const lines = [CSV_HEADER.map(cell).join(";")];
  for (const r of report.rows) {
    const { date, time } = brDateTime(r.at);
    for (const i of r.items) {
      lines.push(
        [
          r.number, r.code, date, time, r.table, i.name, i.qty, brMoney(i.unitPrice),
          brMoney(i.amount), brMoney(r.subtotal), brMoney(r.serviceFee), brMoney(r.platformFee),
          brMoney(r.total), methodText(r),
          r.issuedBy === "auto" ? "Sim (automática)" : r.issued ? "Sim" : "Não",
          i.fiscal?.ncm ?? "", i.fiscal?.cfop ?? "", i.fiscal?.cst ?? i.fiscal?.csosn ?? "",
          i.fiscal?.cest ?? "", i.fiscal?.origem ?? "", i.fiscal?.unidade ?? "", i.fiscal?.cClassTrib ?? "",
        ].map(cell).join(";"),
      );
    }
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}
