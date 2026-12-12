/**
 * Movimento diário (fechamento do caixa): tudo o que entrou num dia operacional,
 * por forma de pagamento, com 10%, descontos de cupom, taxas e o líquido do bar.
 * Funções puras — a busca no banco fica em `lib/db/daily-movement.ts`.
 *
 * Valores:
 * - consumo = itens já com o desconto do cupom (subtotal do pedido);
 * - total = o que os clientes pagaram (consumo + 10% + taxa do Jurandir);
 * - taxa de pagamento = ESTIMATIVA pela tabela do meio de pagamento;
 * - líquido estimado = total − taxa do Jurandir − taxa de pagamento.
 */
import { GATEWAY_FEE_PCT } from "./pricing";
import { brDateTime, brMoney, cell, METHOD_LABEL_PT as METHOD_PT, type MethodKey, type PayMethod } from "./invoice-report";

export type MovementOrderInput = {
  id: string;
  number: number;
  at: Date;
  table: string;
  subtotal: number;
  /** Desconto de cupom aplicado no consumo (0 sem cupom). */
  discount: number;
  /** Parceiro do cupom usado (null sem cupom). */
  couponPartner: string | null;
  serviceFee: number;
  platformFee: number;
  total: number;
  /** Pagamento único: forma + % de taxa gravado no pagamento. */
  method: PayMethod | null;
  gatewayFeePct: number | null;
  /** Conta dividida: partes pagas (vazio = pagamento único). */
  shares: { amount: number; method: PayMethod | null; paid: boolean }[];
  /** Garçons que entregaram itens do pedido. */
  waiters: string[];
};

export type MovementRow = {
  id: string;
  number: number;
  at: Date;
  table: string;
  waiters: string[];
  methods: MethodKey[];
  split: boolean;
  subtotal: number;
  discount: number;
  couponPartner: string | null;
  serviceFee: number;
  total: number;
};

export type DailyMovement = {
  date: string;
  rows: MovementRow[]; // em ordem de horário
  summary: {
    orders: number;
    subtotal: number;
    discount: number;
    serviceFee: number;
    platformFee: number;
    total: number;
    gatewayFee: number;
    net: number;
    byMethod: Record<MethodKey, number>;
    byPartner: { partner: string; orders: number; discount: number }[];
  };
};

const C = (n: number) => Math.round(n * 100);
const methodKey = (m: PayMethod | null): MethodKey =>
  m === "PIX" || m === "CREDIT" || m === "DEBIT" ? m : "OTHER";
const feePct = (m: PayMethod | null): number => (m ? GATEWAY_FEE_PCT[m] ?? 0 : 0);

export function buildDailyMovement(date: string, orders: MovementOrderInput[]): DailyMovement {
  const byMethodC: Record<MethodKey, number> = { PIX: 0, CREDIT: 0, DEBIT: 0, OTHER: 0 };
  const partners = new Map<string, { orders: number; c: number }>();
  let gatewayC = 0;
  const sorted = [...orders].sort((a, b) => a.at.getTime() - b.at.getTime());

  const rows: MovementRow[] = sorted.map((o) => {
    const split = o.shares.length > 0;
    const methods: MethodKey[] = [];
    const pay = (amount: number, m: PayMethod | null, pct: number) => {
      const k = methodKey(m);
      byMethodC[k] += C(amount);
      gatewayC += Math.round((C(amount) * pct) / 100);
      if (!methods.includes(k)) methods.push(k);
    };
    if (split) {
      for (const s of o.shares) if (s.paid) pay(s.amount, s.method, feePct(s.method));
    } else {
      pay(o.total, o.method, o.gatewayFeePct ?? feePct(o.method));
    }
    if (o.couponPartner && o.discount > 0) {
      const p = partners.get(o.couponPartner) ?? { orders: 0, c: 0 };
      p.orders += 1;
      p.c += C(o.discount);
      partners.set(o.couponPartner, p);
    }
    return {
      id: o.id,
      number: o.number,
      at: o.at,
      table: o.table,
      waiters: [...new Set(o.waiters)].sort((a, b) => a.localeCompare(b, "pt-BR")),
      methods,
      split,
      subtotal: o.subtotal,
      discount: o.discount,
      couponPartner: o.couponPartner,
      serviceFee: o.serviceFee,
      total: o.total,
    };
  });

  const sumC = (f: (o: MovementOrderInput) => number) => sorted.reduce((s, o) => s + C(f(o)), 0);
  const totalC = sumC((o) => o.total);
  const platformC = sumC((o) => o.platformFee);
  const byMethod = Object.fromEntries(
    Object.entries(byMethodC).map(([k, v]) => [k, v / 100]),
  ) as Record<MethodKey, number>;

  return {
    date,
    rows,
    summary: {
      orders: rows.length,
      subtotal: sumC((o) => o.subtotal) / 100,
      discount: sumC((o) => o.discount) / 100,
      serviceFee: sumC((o) => o.serviceFee) / 100,
      platformFee: platformC / 100,
      total: totalC / 100,
      gatewayFee: gatewayC / 100,
      net: (totalC - platformC - gatewayC) / 100,
      byMethod,
      byPartner: [...partners.entries()]
        .map(([partner, p]) => ({ partner, orders: p.orders, discount: p.c / 100 }))
        .sort((a, b) => b.discount - a.discount || a.partner.localeCompare(b.partner, "pt-BR")),
    },
  };
}

/** "Pix", "Crédito + Pix (dividida)". */
export function movementMethodText(r: Pick<MovementRow, "methods" | "split">): string {
  const s = r.methods.map((m) => METHOD_PT[m]).join(" + ") || "—";
  return r.split ? `${s} (dividida)` : s;
}

/** Planilha do movimento do dia (CSV que o Excel brasileiro abre direto). */
export function dailyMovementCsv(m: DailyMovement, estName: string): string {
  const row = (cells: (string | number)[]) => cells.map(cell).join(";");
  const s = m.summary;
  const dateBr = m.date.split("-").reverse().join("/");
  const lines = [
    row(["Movimento diário", estName, dateBr]),
    "",
    row(["Pedidos", s.orders]),
    row(["Consumo (itens)", brMoney(s.subtotal)]),
    row(["Descontos de cupom", brMoney(s.discount)]),
    row(["Taxa de serviço (10%)", brMoney(s.serviceFee)]),
    row(["Taxa Jurandir", brMoney(s.platformFee)]),
    row(["Total pago pelos clientes", brMoney(s.total)]),
    row(["Taxas de pagamento (estimadas)", brMoney(s.gatewayFee)]),
    row(["Líquido estimado do bar", brMoney(s.net)]),
    "",
    row(["Forma de pagamento", "Valor"]),
    ...(Object.keys(s.byMethod) as MethodKey[])
      .filter((k) => s.byMethod[k] > 0)
      .map((k) => row([METHOD_PT[k], brMoney(s.byMethod[k])])),
  ];
  if (s.byPartner.length) {
    lines.push("", row(["Cupom do parceiro", "Pedidos", "Desconto"]));
    for (const p of s.byPartner) lines.push(row([p.partner, p.orders, brMoney(p.discount)]));
  }
  lines.push(
    "",
    row(["Horário", "Pedido", "Mesa", "Garçom", "Pagamento", "Consumo", "Desconto", "Cupom", "10%", "Total"]),
    ...m.rows.map((r) =>
      row([
        brDateTime(r.at).time,
        `#${r.number}`,
        r.table,
        r.waiters.join(", "),
        movementMethodText(r),
        brMoney(r.subtotal),
        brMoney(r.discount),
        r.couponPartner ?? "",
        brMoney(r.serviceFee),
        brMoney(r.total),
      ]),
    ),
  );
  return "﻿" + lines.join("\r\n") + "\r\n";
}
