import { prisma } from "@/lib/db/prisma";
import { isPickupSpot, parsePickupToken } from "@/lib/domain/pickup";

// Retirada no balcão ("Pista/Bar"): o bar ou o garçom lê o QR do pedido do
// cliente, confere o resumo e confirma a entrega. Vale com ou sem o Módulo do
// Garçom — o dono/caixa também valida pelo app do estabelecimento.

export type PickupOrder = {
  orderId: string;
  number: number;
  name: string;
  items: { name: string; qty: number }[];
  delivered: boolean;
  deliveredAt: string | null;
};

type Fail = { ok: false; error: "invalid" | "notfound" | "notPickup" | "unpaid" };

async function loadPickup(establishmentId: string, raw: string) {
  const orderId = parsePickupToken(raw);
  if (!orderId) return { ok: false, error: "invalid" } as Fail;
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      establishmentId: true,
      number: true,
      status: true,
      locationLabel: true,
      customerName: true,
      updatedAt: true,
      items: { select: { id: true, name: true, qty: true, qtyDelivered: true } },
    },
  });
  if (!o || o.establishmentId !== establishmentId) return { ok: false, error: "notfound" } as Fail;
  if (!isPickupSpot(o.locationLabel)) return { ok: false, error: "notPickup" } as Fail;
  if (o.status === "AWAITING_PAYMENT") return { ok: false, error: "unpaid" } as Fail;
  return { ok: true as const, o };
}

async function deliveredAt(orderId: string, fallback: Date): Promise<string> {
  const ev = await prisma.orderEvent.findFirst({
    where: { orderId, type: "DELIVERED" },
    orderBy: { at: "desc" },
    select: { at: true },
  });
  return (ev?.at ?? fallback).toISOString();
}

export async function lookupPickup(
  establishmentId: string,
  raw: string,
): Promise<{ ok: true; order: PickupOrder } | Fail> {
  const r = await loadPickup(establishmentId, raw);
  if (!r.ok) return r;
  const { o } = r;
  const delivered = o.status === "DELIVERED";
  return {
    ok: true,
    order: {
      orderId: o.id,
      number: o.number,
      name: o.customerName ?? "",
      items: o.items.map((i) => ({ name: i.name, qty: i.qty })),
      delivered,
      deliveredAt: delivered ? await deliveredAt(o.id, o.updatedAt) : null,
    },
  };
}

/** Confirma a retirada: o flip IN_PRODUCTION→DELIVERED é o cadeado (um
 *  UPDATE guardado) — duas leituras do mesmo QR, só a primeira entrega. As
 *  linhas que faltavam viram entregues por inteiro, com um DELIVERED por linha
 *  em nome de quem confirmou (alimenta o relatório por garçom). */
export async function confirmPickup(
  establishmentId: string,
  actorUserId: string,
  raw: string,
): Promise<{ ok: true } | Fail | { ok: false; error: "alreadyDelivered"; deliveredAt: string }> {
  const r = await loadPickup(establishmentId, raw);
  if (!r.ok) return r;
  const { o } = r;

  const won = await prisma.$transaction(async (tx) => {
    const flip = await tx.order.updateMany({
      where: { id: o.id, establishmentId, status: "IN_PRODUCTION" },
      data: { status: "DELIVERED" },
    });
    if (flip.count === 0) return false;
    for (const it of o.items) {
      const missing = it.qty - it.qtyDelivered;
      if (missing <= 0) continue;
      await tx.orderItem.update({
        where: { id: it.id },
        data: { qtyDelivered: it.qty, qtyReady: 0, qtyOutForDelivery: 0 },
      });
      await tx.orderEvent.create({
        data: { orderId: o.id, orderItemId: it.id, type: "DELIVERED", qty: missing, waiterId: actorUserId },
      });
    }
    return true;
  });

  if (!won) {
    return { ok: false, error: "alreadyDelivered", deliveredAt: await deliveredAt(o.id, o.updatedAt) };
  }
  return { ok: true };
}
