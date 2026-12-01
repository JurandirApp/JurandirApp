// Conta dividida flexível — acesso a banco e cobrança por parte.
// Ver docs/superpowers/specs/2026-12-01-conta-dividida-flexivel-design.md.

import { prisma } from "./prisma";
import { toAppPayments } from "@/lib/app/adapters";
import { getProviderByName, resolveGateway, resolveWalletGateway } from "@/lib/payments";
import type { CardPaymentResult, CardTokenPaymentInput, PaymentClientInfo } from "@/lib/payments/types";
import { isDefiniteGatewayFailure } from "@/lib/payments/gateway-errors";
import { TunaError, tunaErrorDiagnostics, tunaSafeMessage } from "@/lib/payments/tuna";
import { reconcileOrder } from "./payments";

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

// ---- Pagar uma parte -------------------------------------------------------

export type SharePayInput =
  | { method: "pix" }
  | {
      method: "credit" | "debit";
      cardToken: string;
      installments?: number;
      customerDocument?: string;
      tuna?: CardTokenPaymentInput["tuna"];
      client?: PaymentClientInfo;
    }
  | {
      method: "google_pay" | "apple_pay";
      token: string;
      funding?: "credit" | "debit";
      deviceSessionId?: string;
      client?: PaymentClientInfo;
    };

export type SharePayResult = {
  status: "paid" | "pending" | "failed";
  statusDetail?: string;
  pix?: { payload: string; qrImage: string };
  challenge?: CardPaymentResult["challenge"];
  error?: "notFound" | "alreadyPaid" | "inPayment" | "closed";
};

/** Trava "em pagamento": cartão/carteira (o tempo de uma cobrança + 3DS) e Pix
 *  (até o QR vencer — enquanto isso a mesma parte devolve o MESMO QR, nunca
 *  um segundo Pix que poderia ser pago junto). */
const LOCK_CARD_MS = 3 * 60_000;
const LOCK_PIX_MS = 15 * 60_000;

/**
 * Cobra UMA parte da conta dividida pelo método escolhido por quem paga. O valor
 * e a fatia da taxa são os gravados na parte (nunca vêm do cliente). Só uma
 * cobrança por vez por parte (trava atômica `payingUntil`). Aprovado → confirma
 * pela reconciliação (a última parte manda o pedido pra cozinha).
 */
export async function payShareByCode(code: string, input: SharePayInput): Promise<SharePayResult> {
  const share = await prisma.splitShare.findUnique({
    where: { code },
    include: { order: { include: { establishment: true } } },
  });
  if (!share) return { status: "failed", error: "notFound" };
  const order = share.order;
  if (order.status !== "AWAITING_PAYMENT") return { status: "failed", error: "closed" };
  if (share.paid) return { status: "paid", error: "alreadyPaid" };

  const now = Date.now();
  // Pix desta parte já gerado e ainda válido → o mesmo QR (sem 2ª cobrança).
  if (
    input.method === "pix" &&
    share.gatewayChargeId &&
    share.pixPayload &&
    share.payingUntil &&
    share.payingUntil.getTime() > now
  ) {
    return { status: "pending", pix: { payload: share.pixPayload, qrImage: share.pixQrImage ?? "" } };
  }

  const lock = await prisma.splitShare.updateMany({
    where: { id: share.id, paid: false, OR: [{ payingUntil: null }, { payingUntil: { lt: new Date(now) } }] },
    data: { payingUntil: new Date(now + (input.method === "pix" ? LOCK_PIX_MS : LOCK_CARD_MS)) },
  });
  if (lock.count === 0) return { status: "pending", error: "inPayment" };

  const est = order.establishment;
  const reference = `${order.code}-P${share.personIndex + 1}`;
  const total = Number(share.amount);
  const platformFee = Number(share.platformFee ?? 0);
  const description = `Pedido ${order.code} — parte ${share.personIndex + 1}`;
  const release = () => prisma.splitShare.update({ where: { id: share.id }, data: { payingUntil: null } });

  try {
    if (input.method === "pix") {
      const gateway = resolveGateway(est, "PIX");
      const pix = await getProviderByName(gateway).createPixCharge({ est, reference, total, platformFee, description });
      await prisma.splitShare.update({
        where: { id: share.id },
        data: {
          provider: gateway,
          gatewayChargeId: pix.chargeId,
          method: "PIX",
          pixPayload: pix.pixPayload,
          pixQrImage: pix.pixQrImage,
        },
      });
      return { status: "pending", pix: { payload: pix.pixPayload, qrImage: pix.pixQrImage } };
    }

    let res: CardPaymentResult;
    let gateway;
    if (input.method === "credit" || input.method === "debit") {
      gateway = resolveGateway(est, input.method === "credit" ? "CREDIT" : "DEBIT");
      const provider = getProviderByName(gateway);
      if (!provider.createCardTokenPayment) {
        await release();
        return { status: "failed", statusDetail: "gateway sem cartão" };
      }
      res = await provider.createCardTokenPayment({
        est,
        reference,
        total,
        platformFee,
        description,
        cardToken: input.cardToken,
        installments: input.method === "debit" ? 1 : Math.max(1, Math.trunc(input.installments ?? 1)),
        method: input.method,
        ...(input.customerDocument ? { customerDocument: input.customerDocument } : {}),
        ...(input.tuna ? { tuna: input.tuna } : {}),
        ...(input.client ? { client: input.client } : {}),
      });
    } else {
      const w = input as Extract<SharePayInput, { method: "google_pay" | "apple_pay" }>;
      gateway = resolveWalletGateway(est, w.method);
      const provider = getProviderByName(gateway);
      if (!provider.createWalletPayment) {
        await release();
        return { status: "failed", statusDetail: "gateway sem carteira" };
      }
      res = await provider.createWalletPayment({
        est,
        reference,
        total,
        platformFee,
        description,
        walletType: w.method,
        token: w.token,
        funding: w.funding === "debit" ? "debit" : "credit",
        ...(w.deviceSessionId ? { deviceSessionId: w.deviceSessionId } : {}),
        ...(w.client ? { client: w.client } : {}),
      });
    }
    const isDebit = input.method === "debit" || ("funding" in input && input.funding === "debit");
    await prisma.splitShare.update({
      where: { id: share.id },
      data: { provider: gateway, gatewayChargeId: res.chargeId, method: isDebit ? "DEBIT" : "CREDIT" },
    });
    if (res.status === "paid") await reconcileOrder(order.id);
    if (res.status === "failed") await release();
    return {
      status: res.status,
      ...(res.statusDetail ? { statusDetail: res.statusDetail } : {}),
      ...(res.challenge ? { challenge: res.challenge } : {}),
    };
  } catch (e) {
    // Só um 4xx do gateway prova que NÃO cobrou: libera a parte. O resto
    // (5xx/rede) pode ter cobrado → pending, trava mantida (reconciliação decide).
    if (isDefiniteGatewayFailure(e)) {
      await release();
      if (e instanceof TunaError) {
        const diag = { order: order.code, share: share.personIndex + 1, method: input.method, ...tunaErrorDiagnostics(e) };
        console.warn("[split] tuna recusou", JSON.stringify(diag));
        try {
          await prisma.diagEvent.create({ data: { ev: "pay_fail", data: diag as never } });
        } catch {
          /* diagnóstico nunca muda o resultado */
        }
      }
      return { status: "failed", statusDetail: e instanceof TunaError ? tunaSafeMessage(e) : "recusado" };
    }
    console.warn("[split] cobranca incerta", order.code, share.personIndex + 1);
    return { status: "pending" };
  }
}
