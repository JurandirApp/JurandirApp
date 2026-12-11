import { prisma } from "./prisma";
import type { WaiterDelivery } from "@/lib/domain/waiter-report";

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
      order: { select: { locationLabel: true, subtotal: true } },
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

  return events.map((e) => ({
    waiterId: e.waiterId!,
    waiterName: e.waiter?.name ?? "",
    orderId: e.orderId,
    table: e.order.locationLabel,
    // Por item: unidades × preço. Evento sem item (pedido inteiro) vale o subtotal.
    value: e.orderItemId
      ? (e.qty ?? 0) * (prices.get(e.orderItemId) ?? 0)
      : Number(e.order.subtotal),
  }));
}
