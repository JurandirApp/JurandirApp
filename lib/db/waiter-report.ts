import { prisma } from "./prisma";
import { buildWaiterReport, type WaiterDelivery, type WaiterReport } from "@/lib/domain/waiter-report";
import { periodRange, type OrdersPeriod } from "@/lib/domain/period";

/**
 * Entregas feitas por GARÇONS no intervalo (pela hora da entrega). Retiradas
 * confirmadas pelo próprio bar (balcão) também geram DELIVERED, mas em nome do
 * usuário do estabelecimento — ficam de fora (só `role: WAITER`).
 */
export async function listWaiterDeliveries(
  establishmentId: string,
  range: { from: Date; to: Date },
): Promise<WaiterDelivery[]> {
  const events = await prisma.orderEvent.findMany({
    where: {
      type: "DELIVERED",
      at: { gte: range.from, lt: range.to },
      order: { establishmentId },
      waiter: { role: "WAITER", establishmentId },
    },
    select: {
      orderId: true,
      orderItemId: true,
      qty: true,
      waiterId: true,
      waiter: { select: { name: true } },
      order: { select: { locationLabel: true, subtotal: true, serviceFee: true } },
    },
  });

  const itemIds = [...new Set(events.map((e) => e.orderItemId).filter((x): x is string => Boolean(x)))];
  const prices = new Map(
    (
      await prisma.orderItem.findMany({
        where: { id: { in: itemIds } },
        select: { id: true, unitPrice: true },
      })
    ).map((i) => [i.id, Number(i.unitPrice)]),
  );

  return events.map((e) => {
    const subtotal = Number(e.order.subtotal);
    // Por item: unidades × preço. Evento sem item (pedido inteiro) vale o subtotal.
    const value = e.orderItemId ? (e.qty ?? 0) * (prices.get(e.orderItemId) ?? 0) : subtotal;
    return {
      waiterId: e.waiterId!,
      waiterName: e.waiter?.name ?? "",
      orderId: e.orderId,
      table: e.order.locationLabel,
      value,
      // 10% do pedido rateado pelo que este garçom entregou dele.
      serviceFee: subtotal > 0 ? (Number(e.order.serviceFee) * value) / subtotal : 0,
    };
  });
}

/** Relatório dos garçons de um período (painel, planilha e impressão usam o mesmo). */
export async function loadWaiterReport(
  establishmentId: string,
  period: OrdersPeriod,
  waiterId?: string | null,
): Promise<WaiterReport> {
  const est = await prisma.establishment.findUnique({
    where: { id: establishmentId },
    select: { dayStartHour: true },
  });
  const range = periodRange(period, est?.dayStartHour ?? 0, Date.now());
  const rows = await listWaiterDeliveries(establishmentId, range);
  return buildWaiterReport(rows, waiterId);
}
