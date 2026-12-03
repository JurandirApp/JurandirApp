import type { Order, PayMethod } from "@/lib/data/panel";

export type SalesSummary = {
  revenue: number;
  count: number;
  avgTicket: number;
  byPay: Record<PayMethod, number>;
  top: { name: string; qty: number; revenue: number }[];
  /** Pedidos aguardando pagamento (não contam como venda). */
  awaiting: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Mesma regra do painel (KpisSection): venda = pedido pago; valor = Σ itens. */
export function summarizeSales(orders: Pick<Order, "st" | "pay" | "items">[], topN = 10): SalesSummary {
  const paid = orders.filter((o) => o.st !== "aguardando");
  const byPay: Record<PayMethod, number> = { pix: 0, credito: 0, debito: 0, usdc: 0 };
  const items = new Map<string, { qty: number; revenue: number }>();
  let revenue = 0;
  for (const o of paid) {
    let t = 0;
    for (const [q, name, price] of o.items) {
      t += q * price;
      const cur = items.get(name) ?? { qty: 0, revenue: 0 };
      cur.qty += q;
      cur.revenue += q * price;
      items.set(name, cur);
    }
    revenue += t;
    byPay[o.pay] = r2(byPay[o.pay] + t);
  }
  const top = [...items.entries()]
    .map(([name, v]) => ({ name, qty: v.qty, revenue: r2(v.revenue) }))
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
    .slice(0, topN);
  return {
    revenue: r2(revenue),
    count: paid.length,
    avgTicket: paid.length ? r2(revenue / paid.length) : 0,
    byPay,
    top,
    awaiting: orders.length - paid.length,
  };
}
