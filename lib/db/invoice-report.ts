import { prisma } from "./prisma";
import { periodRange } from "@/lib/domain/period";
import {
  buildInvoiceReport,
  type InvoiceReport,
  type ItemFiscal,
  type PayMethod,
} from "@/lib/domain/invoice-report";

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 93;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Vendas pagas do bar num período de datas ("YYYY-MM-DD", dia operacional de
 *  Brasília do bar) já organizadas pro relatório de nota fiscal. */
export async function loadInvoiceReport(
  establishmentId: string,
  from: string,
  to: string,
): Promise<InvoiceReport> {
  if (!YMD.test(from) || !YMD.test(to) || from > to) throw new Error("invalid_range");
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
  if (!(days >= 1 && days <= MAX_DAYS)) throw new Error("invalid_range");

  const est = await prisma.establishment.findUnique({
    where: { id: establishmentId },
    select: { dayStartHour: true },
  });
  const range = periodRange({ kind: "custom", from, to }, est?.dayStartHour ?? 0, Date.now());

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
      code: true,
      createdAt: true,
      locationLabel: true,
      subtotal: true,
      serviceFee: true,
      platformFee: true,
      total: true,
      invoiceIssuedAt: true,
      payment: { select: { method: true } },
      fiscalDocument: { select: { status: true } },
      splitShares: { select: { amount: true, method: true, paid: true }, orderBy: { personIndex: "asc" } },
      items: {
        select: {
          name: true,
          qty: true,
          unitPrice: true,
          menuItemId: true,
        },
        orderBy: { id: "asc" },
      },
    },
  });

  // Códigos fiscais ATUAIS do cardápio (OrderItem não guarda cópia deles).
  const menuIds = [
    ...new Set(orders.flatMap((o) => o.items.map((i) => i.menuItemId)).filter((x): x is string => Boolean(x))),
  ];
  const menu = menuIds.length
    ? await prisma.menuItem.findMany({
        where: { id: { in: menuIds }, establishmentId },
        select: {
          id: true, ncm: true, cfop: true, cstIcms: true, csosnIcms: true, cest: true,
          origem: true, unidadeComercial: true, cClassTrib: true,
        },
      })
    : [];
  const fiscalOf = new Map<string, ItemFiscal>(
    menu.map((m) => [
      m.id,
      {
        ncm: m.ncm, cfop: m.cfop, cst: m.cstIcms, csosn: m.csosnIcms, cest: m.cest,
        origem: m.origem, unidade: m.unidadeComercial, cClassTrib: m.cClassTrib,
      },
    ]),
  );

  return buildInvoiceReport(
    orders.map((o) => ({
      id: o.id,
      number: o.number,
      code: o.code,
      createdAt: o.createdAt,
      locationLabel: o.locationLabel,
      subtotal: Number(o.subtotal),
      serviceFee: Number(o.serviceFee),
      platformFee: Number(o.platformFee),
      total: Number(o.total),
      invoiceIssuedAt: o.invoiceIssuedAt,
      fiscalStatus: o.fiscalDocument?.status ?? null,
      method: (o.payment?.method ?? null) as PayMethod | null,
      shares: o.splitShares.map((s) => ({
        amount: Number(s.amount),
        method: (s.method ?? null) as PayMethod | null,
        paid: s.paid,
      })),
      items: o.items.map((i) => ({
        name: i.name,
        qty: i.qty,
        unitPrice: Number(i.unitPrice),
        fiscal: (i.menuItemId && fiscalOf.get(i.menuItemId)) || null,
      })),
    })),
  );
}

/** Marca/desmarca "nota emitida" em pedidos pagos do próprio bar. */
export async function setInvoiceIssued(
  establishmentId: string,
  orderIds: string[],
  issued: boolean,
): Promise<number> {
  const ids = [...new Set(orderIds.filter((x) => typeof x === "string" && x.length > 0))];
  if (ids.length === 0) return 0;
  if (ids.length > 500) throw new Error("too_many");
  const r = await prisma.order.updateMany({
    where: { id: { in: ids }, establishmentId, status: { not: "AWAITING_PAYMENT" } },
    data: { invoiceIssuedAt: issued ? new Date() : null },
  });
  return r.count;
}
