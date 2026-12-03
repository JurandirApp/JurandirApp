import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { methodToKey } from "@/lib/panel/adapters";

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

// ---- Impressora ----------------------------------------------------------

export type PrintStats = {
  counts: { PRINTED: number; FAILED: number; PENDING: number };
  failures: { at: Date; error: string | null; kind: string; printer: string | null; orderNumber: number | null }[];
  lastPrintedAt: Date | null;
  oldestPendingAt: Date | null;
  printers: { id: string; name: string; connection: string; categories: string[]; isDefault: boolean; fullOrder: boolean; active: boolean }[];
  autoPrint: boolean;
  /** Só se existe — o token em si nunca sai daqui. */
  agentConfigured: boolean;
};

/** Impressões do período + situação atual. Não expõe token do agente nem IP. */
export async function printStats(establishmentId: string, range: { from: Date; to: Date }): Promise<PrintStats> {
  const inRange = { establishmentId, createdAt: { gte: range.from, lt: range.to } };
  const [groups, fails, lastPrinted, oldestPending, printers, est] = await Promise.all([
    prisma.printJob.groupBy({ by: ["status"], where: inRange, _count: { _all: true } }),
    prisma.printJob.findMany({
      where: { ...inRange, status: "FAILED" },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { createdAt: true, error: true, kind: true, orderId: true, printer: { select: { name: true } } },
    }),
    prisma.printJob.findFirst({
      where: { establishmentId, status: "PRINTED" },
      orderBy: { printedAt: "desc" },
      select: { printedAt: true },
    }),
    prisma.printJob.findFirst({
      where: { establishmentId, status: "PENDING" },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
    prisma.printer.findMany({ where: { establishmentId }, orderBy: { createdAt: "asc" } }),
    prisma.establishment.findUnique({ where: { id: establishmentId }, select: { printEnabled: true, printAgentToken: true } }),
  ]);
  const counts = { PRINTED: 0, FAILED: 0, PENDING: 0 };
  for (const g of groups) counts[g.status] = g._count._all;
  const orderIds = fails.map((f) => f.orderId).filter((x): x is string => Boolean(x));
  const orders = orderIds.length
    ? await prisma.order.findMany({ where: { id: { in: orderIds }, establishmentId }, select: { id: true, number: true } })
    : [];
  const numById = new Map(orders.map((o) => [o.id, o.number]));
  return {
    counts,
    failures: fails.map((f) => ({
      at: f.createdAt,
      error: sanitizePrintError(f.error),
      kind: f.kind,
      printer: f.printer?.name ?? null,
      orderNumber: f.orderId ? (numById.get(f.orderId) ?? null) : null,
    })),
    lastPrintedAt: lastPrinted?.printedAt ?? null,
    oldestPendingAt: oldestPending?.createdAt ?? null,
    printers: printers.map((p) => ({
      id: p.id,
      name: p.name,
      connection: p.connection,
      categories: p.categories,
      isDefault: p.isDefault,
      fullOrder: p.fullOrder,
      active: p.active,
    })),
    autoPrint: Boolean(est?.printEnabled),
    agentConfigured: Boolean(est?.printAgentToken),
  };
}

/** Erro do agente sem IP/host:porta (rede interna do bar) e curto. */
export function sanitizePrintError(e: string | null): string | null {
  if (!e) return e;
  const clean = e
    .replace(/\[[0-9a-f:]+\](:\d+)?/gi, "[endereço]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "[endereço]")
    .replace(/\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{0,4}\b/gi, "[endereço]")
    .replace(/\b[\w-]+(?:\.[\w-]+)+:\d+\b/g, "[endereço]")
    .replace(/:\d{2,5}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > 160 ? `${clean.slice(0, 157)}...` : clean;
}

export function countActivePrinters(establishmentId: string): Promise<number> {
  return prisma.printer.count({ where: { establishmentId, active: true } });
}

/** Linhas mínimas pro resumo de vendas (sem pagamento/eventos completos). */
export async function listSalesOrders(establishmentId: string, range: { from: Date; to: Date }) {
  const rows = await prisma.order.findMany({
    where: { establishmentId, createdAt: { gte: range.from, lt: range.to } },
    select: {
      status: true,
      items: { select: { qty: true, name: true, unitPrice: true } },
      payment: { select: { method: true } },
      splitShares: { select: { method: true } },
    },
  });
  const ST = { AWAITING_PAYMENT: "aguardando", IN_PRODUCTION: "producao", DELIVERED: "entregue" } as const;
  return rows.map((o) => {
    const m = o.payment?.method ?? o.splitShares.find((s) => s.method)?.method ?? "PIX";
    return {
      st: ST[o.status],
      pay: methodToKey(String(m)),
      items: o.items.map((i) => [i.qty, i.name, Number(i.unitPrice)] as [number, string, number]),
    };
  });
}

export function findEstPrinter(establishmentId: string, id: string) {
  return prisma.printer.findFirst({ where: { id, establishmentId } });
}

export type PrinterPatch = { categories?: string[]; fullOrder?: boolean; isDefault?: boolean; active?: boolean };

/** Roteamento da impressora (o que ela imprime). Mesmas regras do painel:
 *  balcão (pedido completo) não tem categoria nem é padrão; só uma padrão. */
export async function configurePrinter(establishmentId: string, id: string, patch: PrinterPatch): Promise<boolean> {
  const existing = await prisma.printer.findFirst({ where: { id, establishmentId } });
  if (!existing) return false;
  const data: PrinterPatch = {};
  if (patch.fullOrder !== undefined) data.fullOrder = patch.fullOrder;
  if (patch.categories !== undefined) data.categories = [...new Set(patch.categories)];
  if (patch.isDefault !== undefined) data.isDefault = patch.isDefault;
  if (patch.active !== undefined) data.active = patch.active;
  const fullOrder = data.fullOrder ?? existing.fullOrder;
  if (fullOrder) {
    if (data.categories !== undefined || data.fullOrder) data.categories = [];
    if (data.isDefault !== undefined || data.fullOrder) data.isDefault = false;
  }
  await prisma.printer.update({ where: { id }, data });
  if (data.isDefault) {
    await prisma.printer.updateMany({ where: { establishmentId, id: { not: id } }, data: { isDefault: false } });
  }
  return true;
}

export async function setAutoPrint(establishmentId: string, on: boolean): Promise<void> {
  await prisma.establishment.update({ where: { id: establishmentId }, data: { printEnabled: on } });
}

// ---- Display de mesa (QR) ---------------------------------------------------

export async function getEstQrTent(establishmentId: string): Promise<unknown> {
  const e = await prisma.establishment.findUnique({ where: { id: establishmentId }, select: { qrTent: true } });
  return e?.qrTent ?? null;
}

export async function setEstQrTent(establishmentId: string, cfg: object): Promise<void> {
  await prisma.establishment.update({
    where: { id: establishmentId },
    data: { qrTent: cfg as Prisma.InputJsonValue },
  });
}

// ---- Perfil (sem taxa de serviço nem raio) -----------------------------------

export function getEstProfile(establishmentId: string) {
  return prisma.establishment.findUnique({
    where: { id: establishmentId },
    select: {
      name: true, tagline: true, description: true, address: true, weeklyHours: true,
      phone: true, email: true, website: true, whatsapp: true, instagram: true, logoImg: true, coverImg: true,
    },
  });
}

export type EstProfilePatch = Partial<{
  name: string; tagline: string | null; description: string | null; address: string | null;
  phone: string | null; email: string | null; website: string | null; whatsapp: string | null; instagram: string | null;
  weeklyHours: Prisma.InputJsonValue; hours: string | null; dayStartHour: number; dayStartSet: boolean;
}>;

export async function patchEstProfile(establishmentId: string, data: EstProfilePatch): Promise<void> {
  await prisma.establishment.update({ where: { id: establishmentId }, data });
}
