import type { OrderStatus } from "@prisma/client";
import { prisma } from "./prisma";

export function getEstablishment(id: string) {
  return prisma.establishment.findUnique({ where: { id } });
}
/** Comandas de impressão recentes do estabelecimento (+ código do pedido). */
export async function listPanelPrintJobs(establishmentId: string, limit = 10) {
  const jobs = await prisma.printJob.findMany({
    where: { establishmentId },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, kind: true, status: true, error: true, createdAt: true, orderId: true },
  });
  const orderIds = jobs.map((j) => j.orderId).filter((x): x is string => Boolean(x));
  const orders = orderIds.length
    ? await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, code: true } })
    : [];
  const codeById = new Map(orders.map((o) => [o.id, o.code]));
  return jobs.map((j) => ({
    id: j.id,
    kind: j.kind,
    status: j.status,
    error: j.error,
    createdAt: j.createdAt,
    code: j.orderId ? (codeById.get(j.orderId) ?? "—") : "TESTE",
  }));
}
export function listPanelOrders(
  establishmentId: string,
  range?: { from: Date; to: Date },
  status?: OrderStatus,
  take?: number,
) {
  return prisma.order.findMany({
    where: {
      establishmentId,
      ...(range ? { createdAt: { gte: range.from, lt: range.to } } : {}),
      ...(status ? { status } : {}),
    },
    orderBy: { createdAt: "desc" },
    ...(take ? { take } : {}),
    include: {
      items: true,
      payment: true,
      splitShares: true,
      // Quem pegou/entregou (Módulo do Garçom) → nome do garçom no pedido.
      events: {
        where: { type: { in: ["PICKED", "DELIVERED"] }, waiterId: { not: null } },
        orderBy: { at: "asc" },
        select: { type: true, waiter: { select: { name: true } } },
      },
    },
  });
}
/** Teto da Auditoria (histórico inteiro); acima disso o painel pede filtro por data. */
export const AUDIT_MAX = 3000;

/** Pedidos PAGOS do bar (Auditoria): sem período = histórico inteiro.
 *  Busca AUDIT_MAX + 1 pra saber se passou do teto. */
export function listAuditPanelOrders(
  establishmentId: string,
  createdAt?: { gte?: Date; lt?: Date },
) {
  return prisma.order.findMany({
    where: {
      establishmentId,
      status: { not: "AWAITING_PAYMENT" },
      ...(createdAt ? { createdAt } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: AUDIT_MAX + 1,
    include: {
      items: true,
      payment: true,
      splitShares: true,
      events: {
        where: { type: { in: ["PICKED", "DELIVERED"] }, waiterId: { not: null } },
        orderBy: { at: "asc" },
        select: { type: true, waiter: { select: { name: true } } },
      },
    },
  });
}

export function listPanelMenu(establishmentId: string) {
  return prisma.menuItem.findMany({
    where: { establishmentId },
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }],
  });
}
export function listPanelQrSpots(establishmentId: string) {
  return prisma.qrSpot.findMany({ where: { establishmentId }, orderBy: { createdAt: "asc" } });
}
export function listPanelStats(establishmentId: string) {
  return prisma.monthlyStat.findMany({ where: { establishmentId } });
}
