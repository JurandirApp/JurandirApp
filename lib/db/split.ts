// Conta dividida flexível — acesso a banco e cobrança por parte.
// Ver docs/superpowers/specs/2026-12-01-conta-dividida-flexivel-design.md.

import { prisma } from "./prisma";
import { toAppPayments } from "@/lib/app/adapters";
import { tunaPublicReadiness } from "@/lib/payments/tuna-public";
import { getProviderByName, resolveGateway, resolveWalletGateway } from "@/lib/payments";
import type { CardPaymentResult, CardTokenPaymentInput, PaymentClientInfo } from "@/lib/payments/types";
import { isDefiniteGatewayFailure } from "@/lib/payments/gateway-errors";
import {
  buildTunaCustomer,
  createTunaSession,
  ensureTunaMode,
  TunaError,
  tunaErrorDiagnostics,
  tunaSafeMessage,
  tunaTokenUrl,
} from "@/lib/payments/tuna";
import { getTunaCardsEnabled } from "./settings";
import { reconcileOrder } from "./payments";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { newShareCode, planSplit, type SharePlanInput, type SplitMode, type SplitPlanError } from "@/lib/domain/split-plan";
import { splitPlatformFee } from "@/lib/domain/pricing";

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
    include: { order: { include: { items: { orderBy: { id: "asc" } }, splitShares: true, establishment: true } } },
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
  // Carteira na Tuna só aparece com a Tuna do bar pronta (mesma regra da lista
  // de bares e do cardápio) — sem isso o Google/Apple Pay nunca aparece na parte.
  const tunaOf = await tunaPublicReadiness([order.establishment]);
  const pay = toAppPayments({
    ...order.establishment,
    tuna: tunaOf(order.establishment),
  } as Parameters<typeof toAppPayments>[0]);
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

type ShareChargeRow = { gatewayChargeId: string | null; provider: string | null; method: string | null };

/** Estado no gateway da última cobrança da parte (só leitura). Erro → "pending":
 *  sem saber, nunca arrisca cobrar duas vezes. */
async function prevChargeStatus(
  share: ShareChargeRow,
  est: Parameters<typeof resolveGateway>[0],
): Promise<"paid" | "pending" | "failed"> {
  if (!share.gatewayChargeId) return "pending";
  try {
    return await getProviderByName((share.provider as never) ?? resolveGateway(est, "PIX")).getChargeStatus(
      est as never,
      share.gatewayChargeId,
      { debit: share.method === "DEBIT" },
    );
  } catch {
    return "pending";
  }
}

const findShare = (code: string) =>
  prisma.splitShare.findUnique({ where: { code }, include: { order: { include: { establishment: true } } } });

export type ShareSessionResult =
  | { ok: true; sessionId: string; tokenUrl: string }
  | { ok: false; error: "notFound" | "closed" | "alreadyPaid" | "inPayment" | "notTuna" | "cardsDisabled" };

/**
 * Sessão de tokenização da Tuna para pagar UMA parte com cartão (o navegador/app
 * manda o cartão direto pra Tuna). O customer é o da PRÓXIMA cobrança desta
 * parte (`shareReference` com a tentativa atual) — o mesmo que
 * `payShareByCode` vai usar. Não cobra nem trava nada.
 */
export async function openShareCardSession(code: string, method: "credit" | "debit"): Promise<ShareSessionResult> {
  const share = await findShare(code);
  if (!share) return { ok: false, error: "notFound" };
  const order = share.order;
  if (order.status !== "AWAITING_PAYMENT") return { ok: false, error: "closed" };
  if (share.paid) return { ok: false, error: "alreadyPaid" };
  const est = order.establishment;
  if (resolveGateway(est, method === "credit" ? "CREDIT" : "DEBIT") !== "TUNA") return { ok: false, error: "notTuna" };
  if (!(await getTunaCardsEnabled())) return { ok: false, error: "cardsDisabled" };
  if (share.gatewayChargeId) {
    const prev = await prevChargeStatus(share, est);
    if (prev === "paid") {
      await reconcileOrder(order.id);
      return { ok: false, error: "alreadyPaid" };
    }
    if (prev === "pending") return { ok: false, error: "inPayment" };
  } else if (share.payingUntil && share.payingUntil.getTime() > Date.now()) {
    return { ok: false, error: "inPayment" };
  }
  const mode = await ensureTunaMode();
  const customer = buildTunaCustomer(shareReference(order.code, share.personIndex, share.attempt ?? 0), {}, mode);
  const sessionId = await createTunaSession({ id: customer.id, email: customer.email });
  return { ok: true, sessionId, tokenUrl: tunaTokenUrl() };
}

/** Desfecho da cobrança da parte (ex.: depois do desafio 3DS). Só consulta —
 *  nunca cobra. Pago no gateway → confirma o pedido (reconcileOrder). */
export async function shareChargeStatus(code: string): Promise<"paid" | "pending" | "failed"> {
  const share = await findShare(code);
  if (!share) return "pending";
  if (share.paid) return "paid";
  if (!share.gatewayChargeId) return "pending";
  const st = await prevChargeStatus(share, share.order.establishment);
  if (st === "paid") await reconcileOrder(share.order.id);
  return st;
}

/** Visão da parte depois de reconciliar a cobrança aberta (Pix pago sem webhook
 *  ainda, cartão confirmado). Falha na reconciliação não impede a leitura. */
export async function refreshShareView(code: string): Promise<ShareView | null> {
  const share = await findShare(code);
  if (share && !share.paid && share.gatewayChargeId && share.order.status === "AWAITING_PAYMENT") {
    try {
      await reconcileOrder(share.orderId);
    } catch {
      /* a leitura segue com o último estado conhecido */
    }
  }
  return getShareView(code);
}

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

/** Referência da cobrança de uma parte: `PED-X-P2` na 1ª tentativa, `PED-X-P2-R<n>`
 *  nas seguintes (n = cobranças já criadas). A sessão do cartão usa a MESMA. */
export function shareReference(orderCode: string, personIndex: number, attempt: number): string {
  return `${orderCode}-P${personIndex + 1}${attempt > 0 ? `-R${attempt}` : ""}`;
}

/** Trava "em pagamento": cartão/carteira (o tempo de uma cobrança + 3DS) e Pix
 *  (até o QR vencer — enquanto isso a mesma parte devolve o MESMO QR, nunca
 *  um segundo Pix que poderia ser pago junto). */
const LOCK_CARD_MS = 10 * 60_000; // cobre a confirmação no app do banco (3DS)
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

  // Já houve tentativa nesta parte: antes de cobrar de novo, olha a anterior.
  // Paga → confirma; em andamento (ex.: confirmação do banco demorando) → não
  // cobra outra; falhou/venceu → nova cobrança com referência NOVA (a Tuna
  // identifica o pagamento pela referência e reaproveitaria o anterior) — a
  // referência sai do nº da tentativa (`attempt`), previsível pra sessão do
  // cartão (`openShareCardSession`) usar o mesmo customer.
  let prevFailed = false;
  if (share.gatewayChargeId) {
    const prev = await prevChargeStatus(share, order.establishment);
    if (prev === "paid") {
      await reconcileOrder(order.id);
      return { status: "paid", error: "alreadyPaid" };
    }
    if (prev === "pending") return { status: "pending", error: "inPayment" };
    prevFailed = true;
  }

  // Reivindica a parte pela tentativa (`attempt` igual = um único vencedor entre
  // celulares concorrentes). Anterior RECUSADA no gateway → a trava antiga não
  // vale (quem paga tenta outro cartão na hora).
  const attempt = share.attempt ?? 0;
  const lock = await prisma.splitShare.updateMany({
    where: {
      id: share.id,
      paid: false,
      attempt,
      ...(prevFailed ? {} : { OR: [{ payingUntil: null }, { payingUntil: { lt: new Date(now) } }] }),
    },
    data: { payingUntil: new Date(now + (input.method === "pix" ? LOCK_PIX_MS : LOCK_CARD_MS)), attempt: attempt + 1 },
  });
  if (lock.count === 0) return { status: "pending", error: "inPayment" };

  const est = order.establishment;
  const reference = shareReference(order.code, share.personIndex, attempt);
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
      gateway = resolveWalletGateway(est, w.method, w.funding === "debit" ? "debit" : "credit");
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

// ---- Quem abriu edita os valores ---------------------------------------------

/**
 * Quem abriu a conta muda os valores/itens das partes — só com o token dele e
 * só enquanto NENHUMA parte tem pagamento (pago, cobrança criada ou em
 * pagamento). Mantém os códigos das partes que continuam (`personIndex`), cria
 * as novas com código novo e apaga as que sobraram.
 */
export async function editSplitShares(
  orderId: string,
  ownerToken: string,
  shares: SharePlanInput[],
): Promise<{ ok: true } | { ok: false; error: "forbidden" | "started" | SplitPlanError }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: { orderBy: { id: "asc" } }, splitShares: true },
  });
  if (!order || !order.splitOwnerTokenHash || !order.splitMode) return { ok: false, error: "forbidden" };
  const hash = createHash("sha256").update(String(ownerToken ?? "")).digest("hex");
  if (hash !== order.splitOwnerTokenHash) return { ok: false, error: "forbidden" };
  const now = Date.now();
  const started =
    order.status !== "AWAITING_PAYMENT" ||
    order.splitShares.some((s) => s.paid || s.gatewayChargeId || (s.payingUntil && s.payingUntil.getTime() > now));
  if (started) return { ok: false, error: "started" };

  const plan = planSplit({
    mode: order.splitMode as SplitMode,
    total: Number(order.total),
    subtotal: Number(order.subtotal),
    items: order.items.map((i) => ({ qty: i.qty, unitPrice: Number(i.unitPrice) })),
    shares,
  });
  if (!plan.ok) return { ok: false, error: plan.error };
  const fees = splitPlatformFee(Number(order.platformFee), plan.amounts);

  const existing = [...order.splitShares].sort((a, b) => a.personIndex - b.personIndex);
  const extra = Math.max(0, shares.length - existing.length);
  const newCodes = extra > 0 ? await freshCodes(extra) : [];
  const fieldsOf = (i: number) => ({
    amount: plan.amounts[i],
    platformFee: fees[i],
    label: shares[i].label || null,
    items: shares[i].items && shares[i].items!.length > 0 ? (shares[i].items as Prisma.InputJsonValue) : Prisma.JsonNull,
  });

  const ops: Prisma.PrismaPromise<unknown>[] = [];
  shares.forEach((_s, i) => {
    if (i < existing.length) {
      ops.push(prisma.splitShare.update({ where: { id: existing[i].id }, data: fieldsOf(i) }));
    } else {
      ops.push(
        prisma.splitShare.create({
          data: { orderId: order.id, personIndex: i, code: newCodes[i - existing.length], paid: false, ...fieldsOf(i) },
        }),
      );
    }
  });
  if (existing.length > shares.length) {
    ops.push(prisma.splitShare.deleteMany({ where: { orderId: order.id, personIndex: { gte: shares.length } } }));
  }
  await prisma.$transaction(ops);
  return { ok: true };
}

/** Códigos de link novos (distintos entre si e ainda não usados). */
async function freshCodes(n: number): Promise<string[]> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const set = new Set<string>();
    while (set.size < n) set.add(newShareCode());
    const list = [...set];
    const taken = await prisma.splitShare.findMany({ where: { code: { in: list } }, select: { code: true } });
    if (taken.length === 0) return list;
  }
  throw new Error("split: não foi possível gerar códigos únicos");
}
