import { prisma } from "./prisma";
import { periodRange } from "@/lib/domain/period";
import { operationalToday } from "@/lib/domain/report-period";
import { buildDailyMovement, type DailyMovement } from "@/lib/domain/daily-movement";
import type { PayMethod } from "@/lib/domain/invoice-report";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Movimento de um dia operacional do bar ("YYYY-MM-DD"; vazio = hoje). */
export async function loadDailyMovement(establishmentId: string, date?: string | null): Promise<DailyMovement> {
  const est = await prisma.establishment.findUnique({
    where: { id: establishmentId },
    select: { dayStartHour: true },
  });
  const h = est?.dayStartHour ?? 0;
  const day = date && YMD.test(date) ? date : operationalToday(Date.now(), h);
  const range = periodRange({ kind: "custom", from: day, to: day }, h, Date.now());

  const orders = await prisma.order.findMany({
    where: {
      establishmentId,
      status: { not: "AWAITING_PAYMENT" },
      createdAt: { gte: range.from, lt: range.to },
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      number: true,
      createdAt: true,
      locationLabel: true,
      subtotal: true,
      discount: true,
      couponPartnerName: true,
      serviceFee: true,
      platformFee: true,
      total: true,
      payment: { select: { method: true, gatewayFeePct: true } },
      splitShares: { select: { amount: true, method: true, paid: true }, orderBy: { personIndex: "asc" } },
      events: {
        where: { type: "DELIVERED", waiter: { role: "WAITER" } },
        select: { waiter: { select: { name: true } } },
      },
    },
  });

  return buildDailyMovement(
    day,
    orders.map((o) => ({
      id: o.id,
      number: o.number,
      at: o.createdAt,
      table: o.locationLabel,
      subtotal: Number(o.subtotal),
      discount: Number(o.discount),
      couponPartner: o.discount && Number(o.discount) > 0 ? (o.couponPartnerName ?? "Cupom") : null,
      serviceFee: Number(o.serviceFee),
      platformFee: Number(o.platformFee),
      total: Number(o.total),
      method: (o.payment?.method ?? null) as PayMethod | null,
      gatewayFeePct: o.payment ? Number(o.payment.gatewayFeePct) : null,
      shares: o.splitShares.map((s) => ({
        amount: Number(s.amount),
        method: (s.method ?? null) as PayMethod | null,
        paid: s.paid,
      })),
      waiters: o.events.map((e) => e.waiter?.name).filter((n): n is string => Boolean(n)),
    })),
  );
}
