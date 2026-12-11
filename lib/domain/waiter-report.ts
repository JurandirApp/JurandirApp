import { normTableLabel } from "./tables";

/** Uma entrega feita por um garçom (um evento DELIVERED): `value` = unidades
 *  entregues × preço unitário do item (sem taxa de serviço nem comissão). */
export type WaiterDelivery = {
  waiterId: string;
  waiterName: string;
  orderId: string;
  table: string; // locationLabel do pedido
  value: number;
};

export type WaiterReportRow = {
  id: string;
  name: string;
  tables: number;
  orders: number;
  value: number;
};

export type TableReportRow = {
  label: string;
  orders: number;
  value: number;
  waiters: string[]; // nomes, em ordem alfabética
};

export type WaiterReport = {
  totals: { tables: number; orders: number; value: number };
  byWaiter: WaiterReportRow[]; // maior valor primeiro
  byTable: TableReportRow[]; // maior valor primeiro
};

const cents = (v: number) => Math.round(v * 100);

/**
 * Relatório do trabalho dos garçons a partir das entregas do período.
 * - Pedido entregue: pedido em que o garçom entregou ao menos um item. Um pedido
 *   dividido entre garçons conta pra cada um, mas UMA vez só no total.
 * - Mesas atendidas: mesas distintas (normalizadas: "Mesa 02" = "Mesa 2").
 * - Valor: soma dos itens que cada garçom entregou — dividido certo quando dois
 *   garçons entregam partes do mesmo pedido.
 * `waiterId` filtra tudo (totais e mesas) para um garçom só.
 */
export function buildWaiterReport(rows: WaiterDelivery[], waiterId?: string | null): WaiterReport {
  const data = waiterId ? rows.filter((r) => r.waiterId === waiterId) : rows;

  const waiters = new Map<string, { name: string; tables: Set<string>; orders: Set<string>; cents: number }>();
  const tables = new Map<string, { label: string; orders: Set<string>; cents: number; waiters: Set<string> }>();
  const allTables = new Set<string>();
  const allOrders = new Set<string>();
  let totalCents = 0;

  for (const r of data) {
    const key = normTableLabel(r.table || "Sem mesa");
    const c = cents(r.value);
    allTables.add(key);
    allOrders.add(r.orderId);
    totalCents += c;

    const w = waiters.get(r.waiterId) ?? { name: r.waiterName, tables: new Set(), orders: new Set(), cents: 0 };
    w.tables.add(key);
    w.orders.add(r.orderId);
    w.cents += c;
    waiters.set(r.waiterId, w);

    // Rótulo exibido = a primeira grafia vista dessa mesa.
    const t = tables.get(key) ?? { label: r.table || "Sem mesa", orders: new Set(), cents: 0, waiters: new Set() };
    t.orders.add(r.orderId);
    t.cents += c;
    t.waiters.add(r.waiterName);
    tables.set(key, t);
  }

  const pt = (a: string, b: string) => a.localeCompare(b, "pt-BR");
  return {
    totals: { tables: allTables.size, orders: allOrders.size, value: totalCents / 100 },
    byWaiter: [...waiters.entries()]
      .map(([id, w]) => ({ id, name: w.name, tables: w.tables.size, orders: w.orders.size, value: w.cents / 100 }))
      .sort((a, b) => b.value - a.value || pt(a.name, b.name)),
    byTable: [...tables.values()]
      .map((t) => ({ label: t.label, orders: t.orders.size, value: t.cents / 100, waiters: [...t.waiters].sort(pt) }))
      .sort((a, b) => b.value - a.value || pt(a.label, b.label)),
  };
}
