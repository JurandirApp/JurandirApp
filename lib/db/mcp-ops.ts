import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/** Mesmo include do painel (listPanelOrders) — o adaptador toPanelOrder usa isso. */
export const MCP_ORDER_INCLUDE = {
  items: true,
  payment: true,
  splitShares: true,
  events: {
    where: { type: { in: ["PICKED", "DELIVERED"] }, waiterId: { not: null } },
    orderBy: { at: "asc" as const },
    select: { type: true, waiter: { select: { name: true } } },
  },
} satisfies Prisma.OrderInclude;

/** Pedido do bar por número ("#123" / "123") ou código. Null se não for do bar. */
export async function findEstOrder(establishmentId: string, ref: string) {
  const r = ref.trim().replace(/^#/, "");
  if (!r) return null;
  const where = /^\d+$/.test(r)
    ? { establishmentId, number: Number(r) }
    : { establishmentId, code: { equals: r, mode: "insensitive" as const } };
  return prisma.order.findFirst({ where, include: MCP_ORDER_INCLUDE });
}

/** Marca entregue só pedido PAGO (em produção) do próprio bar. */
export async function deliverEstOrder(establishmentId: string, orderId: string): Promise<boolean> {
  const r = await prisma.order.updateMany({
    where: { id: orderId, establishmentId, status: "IN_PRODUCTION" },
    data: { status: "DELIVERED" },
  });
  return r.count > 0;
}
