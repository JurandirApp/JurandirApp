// Conta dividida flexível — acesso a banco e cobrança por parte.
// Ver docs/superpowers/specs/2026-12-01-conta-dividida-flexivel-design.md.

import { prisma } from "./prisma";
import { toAppPayments } from "@/lib/app/adapters";

/** O que a página pública da parte (`/pagar/<code>`) mostra. Sem dados de quem
 *  abriu (nome/telefone) e sem tokens. */
export type ShareView = {
  code: string;
  label: string | null;
  personIndex: number;
  amount: number;
  paid: boolean;
  inPayment: boolean;
  items: { name: string; units: number; unitPrice: number }[];
  order: {
    code: string;
    status: string;
    total: number;
    paidCount: number;
    shareCount: number;
    remaining: number;
    deadline: string | null;
  };
  est: { name: string; slug: string; logo: string | null };
  methods: { pix: boolean; credit: boolean; debit: boolean; googlePay: boolean; applePay: boolean };
  /** Gateway de cada método (o cliente precisa saber, ex.: tokenização Tuna). */
  gateways: ReturnType<typeof toAppPayments>["gateways"];
};

type ItemUnitJson = { itemIndex: number; units: number };

const asUnits = (v: unknown): ItemUnitJson[] =>
  Array.isArray(v)
    ? v.filter(
        (u): u is ItemUnitJson =>
          !!u && typeof u === "object" && Number.isInteger((u as ItemUnitJson).itemIndex) && Number.isInteger((u as ItemUnitJson).units),
      )
    : [];

const cents = (v: unknown) => Math.round(Number(v) * 100);

/** Visão pública de uma parte pelo código do link; null se não existe. */
export async function getShareView(code: string): Promise<ShareView | null> {
  const share = await prisma.splitShare.findUnique({
    where: { code },
    include: { order: { include: { items: true, splitShares: true, establishment: true } } },
  });
  if (!share) return null;
  const order = share.order;
  const now = Date.now();
  const paidCount = order.splitShares.filter((s) => s.paid).length;
  const remainingC = order.splitShares.filter((s) => !s.paid).reduce((acc, s) => acc + cents(s.amount), 0);
  const items = asUnits(share.items)
    .map((u) => {
      const it = order.items[u.itemIndex];
      return it ? { name: it.name, units: u.units, unitPrice: Number(it.unitPrice) } : null;
    })
    .filter((x): x is { name: string; units: number; unitPrice: number } => x !== null);
  const pay = toAppPayments(order.establishment as Parameters<typeof toAppPayments>[0]);
  return {
    code: share.code as string,
    label: share.label ?? null,
    personIndex: share.personIndex,
    amount: Number(share.amount),
    paid: share.paid,
    inPayment: !share.paid && !!share.payingUntil && share.payingUntil.getTime() > now,
    items,
    order: {
      code: order.code,
      status: order.status,
      total: Number(order.total),
      paidCount,
      shareCount: order.splitShares.length,
      remaining: remainingC / 100,
      deadline: order.splitDeadline ? order.splitDeadline.toISOString() : null,
    },
    est: { name: order.establishment.name, slug: order.establishment.slug, logo: order.establishment.logoImg ?? null },
    methods: { pix: true, credit: true, debit: true, googlePay: pay.googlePay, applePay: pay.applePay },
    gateways: pay.gateways,
  };
}
