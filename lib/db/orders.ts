import { Prisma, OrderStatus, type PaymentMethod } from "@prisma/client";
import { prisma } from "./prisma";
import {
  GATEWAY_FEE_PCT,
  makeOrderCode,
  splitPlatformFee,
  splitShares,
  splitToEstablishment,
} from "../domain/pricing";
import { orderCreateSchema, type OrderCreateInput } from "../validation";
import { getProvider, resolveGateway, type PixCharge } from "@/lib/payments";
import { enqueuePrintJob } from "./print";
import { allSharesCharged } from "@/lib/app/split";
import { createHash, randomBytes } from "node:crypto";
import { priceItemsFromMenu } from "./order-pricing";
import { newShareCode, planSplit } from "../domain/split-plan";
import { OrderError } from "@/lib/domain/order-errors";
import { minOrderBlocks, minOrderOf } from "@/lib/domain/min-order";
import { totalsWithCoupon } from "@/lib/domain/coupon";
import { resolveCoupon } from "./coupons";

export { OrderError, isClosedError, isCouponError } from "@/lib/domain/order-errors";

// Itens na ordem de criação: o `itemIndex` das partes (conta por item) aponta pra ela.
const ORDER_INCLUDE = { items: { orderBy: { id: "asc" as const } }, payment: true, splitShares: true } as const;

async function uniqueCode(): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const code = makeOrderCode();
    const exists = await prisma.order.findUnique({ where: { code } });
    if (!exists) return code;
  }
  throw new Error("could not generate a unique order code");
}

export async function createOrder(input: OrderCreateInput) {
  const data = orderCreateSchema.parse(input);
  const est = await prisma.establishment.findUnique({ where: { id: data.establishmentId } });
  if (!est) throw new Error("establishment not found");
  // Bar fechado (horário semanal) NÃO bloqueia mais: o cliente vê o aviso e
  // confirma no app/site antes de pagar. (OrderError("closed") continua
  // existindo só por compatibilidade com apps antigos.)
  // Cozinha fechada também NÃO bloqueia mais (mesma regra do bar fechado): o
  // cliente vê um aviso bem claro e confirma antes de pagar.

  // Preço/nome de cada item saem do CARDÁPIO (nunca do que o cliente mandou).
  const items = await priceItemsFromMenu(est.id, data.items);
  const subtotal = items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
  // Consumo mínimo no modo "bloquear": recusa aqui também (o app/site já avisa
  // antes — isto garante a regra mesmo em app antigo ou chamada direta).
  if (minOrderBlocks(minOrderOf(est), subtotal)) throw new OrderError("minOrder");
  // Cupom de parceiro: desconto só no consumo; as taxas saem do valor com desconto.
  const coupon = data.couponCode ? await resolveCoupon(est.id, data.couponCode) : null;
  if (data.couponCode && !coupon) throw new OrderError("coupon");
  const { discount, platformFee, serviceFee, total } = totalsWithCoupon(
    subtotal,
    coupon?.pct ?? 0,
    est.platformFeePct,
    est.serviceFeePct,
  );
  const code = await uniqueCode();

  const payment = data.payment;
  // Conta dividida flexível (`mode` presente): valores livres/por item/igual,
  // partes cobradas sob demanda pelo link — nada é cobrado aqui.
  const flexMode = payment.kind === "split" ? payment.mode : undefined;
  let amounts: number[] = [];
  if (payment.kind === "split") {
    if (flexMode) {
      const plan = planSplit({
        mode: flexMode,
        total,
        subtotal,
        items: items.map((i) => ({ qty: i.qty, unitPrice: i.unitPrice })),
        shares: payment.shares,
      });
      if (!plan.ok) throw new OrderError(`split_${plan.error}`);
      amounts = plan.amounts;
    } else {
      amounts = splitShares(total, payment.shares.length);
    }
  }
  // Comissão da plataforma também na conta dividida: cada Pix leva a sua fatia
  // proporcional (soma = platformFee do pedido); o bar recebe parte − fatia.
  const shareFees = payment.kind === "split" ? splitPlatformFee(platformFee, amounts) : [];

  // Gateway FIXO por método; toda cobrança cheia (Pix/cartão) é real.
  //  - Pix (cheio)  → cobrança direta (QR na hora, aqui).
  //  - Split        → uma cobrança Pix POR PESSOA (compartilhável); o pedido vai
  //    pra produção quando TODAS as partes forem pagas (reconcile).
  //  - Cartão (crédito/débito) → Checkout Pro; aqui o pedido só nasce
  //    AWAITING_PAYMENT e a preferência/URL é criada na action (createCardCheckout).
  // Gateway resolvido pelo método escolhido (split é sempre Pix).
  const providerName =
    payment.kind === "full" ? resolveGateway(est, payment.method) : null;
  //  - Pix via InfinitePay → também CHECKOUT HOSPEDADO (não há QR por API): o
  //    pedido nasce AWAITING_PAYMENT e o link vem do createCardCheckout.
  const isHostedPix =
    payment.kind === "full" && payment.method === "PIX" && providerName === "INFINITEPAY";
  const isPixGateway = payment.kind === "full" && payment.method === "PIX" && !isHostedPix;
  const isCardGateway =
    payment.kind === "full" &&
    (payment.method === "CREDIT" || payment.method === "DEBIT");
  // Só o split ANTIGO gera os Pix na criação; o flexível cobra pelo link.
  const isSplit = payment.kind === "split" && !flexMode;
  const isFlexSplit = payment.kind === "split" && Boolean(flexMode);
  const useGateway = isPixGateway || isCardGateway || isHostedPix;
  const splitProvider = isSplit ? resolveGateway(est, "PIX") : null;

  let pix: PixCharge | null = null;
  if (isPixGateway) {
    pix = await getProvider(est, "PIX").createPixCharge({
      est,
      reference: code,
      total,
      platformFee,
      customerName: data.customerName ?? undefined,
      customerDocument: data.customerDocument ?? undefined,
      customerPhone: data.customerPhone ?? undefined,
      description: `Pedido ${code}`,
    });
  }

  // Split: uma cobrança Pix por parte (o valor de cada pessoa), cada uma com a
  // sua fatia da comissão da plataforma.
  let shareCharges: (PixCharge | null)[] = [];
  if (isSplit) {
    const provider = getProvider(est, "PIX");
    shareCharges = await Promise.all(
      amounts.map((amt, i) =>
        provider
          .createPixCharge({
            est,
            reference: `${code}-P${i + 1}`,
            total: amt,
            platformFee: shareFees[i],
            customerName: data.customerName ?? undefined,
            customerDocument: data.customerDocument ?? undefined,
            customerPhone: data.customerPhone ?? undefined,
            description: `Pedido ${code} — parte ${i + 1}/${amounts.length}`,
          })
          .catch(() => null),
      ),
    );
    // Parte sem cobrança nunca é paga → o pedido ficaria preso em
    // AWAITING_PAYMENT e nunca chegaria ao bar. Falha visível em vez de pedido morto.
    if (!allSharesCharged(shareCharges)) {
      throw new Error("split: não foi possível gerar o Pix de todas as partes");
    }
  }

  // Flexível: códigos dos links (únicos) + token de quem abriu (só o hash no banco).
  let shareCodes: string[] = [];
  let splitOwnerToken: string | undefined;
  if (isFlexSplit) {
    shareCodes = await uniqueShareCodes(amounts.length);
    splitOwnerToken = randomBytes(24).toString("base64url");
  }

  // Split fica AWAITING até todas as partes caírem (reconcile).
  const status =
    useGateway || isSplit || isFlexSplit ? OrderStatus.AWAITING_PAYMENT : OrderStatus.IN_PRODUCTION;

  const created = await prisma.order.create({
    data: {
      establishment: { connect: { id: data.establishmentId } },
      code,
      status,
      locationLabel: data.locationLabel,
      posto: data.posto ?? null,
      customerName: data.customerName ?? null,
      customerPhone: data.customerPhone ?? null,
      clientId: data.clientId ?? null,
      note: data.note ?? null,
      subtotal,
      discount,
      couponPartner: coupon ? { connect: { id: coupon.partnerId } } : undefined,
      couponPartnerName: coupon?.partnerName ?? null,
      couponCode: coupon?.code ?? null,
      platformFee,
      serviceFee,
      total,
      items: {
        create: items.map((i) => ({
          menuItemId: i.menuItemId,
          name: i.name,
          qty: i.qty,
          unitPrice: i.unitPrice,
          // Snapshot dos adicionais escolhidos (o unitPrice já embute o preço deles).
          options:
            i.options.length > 0
              ? (i.options as Prisma.InputJsonValue)
              : Prisma.JsonNull,
        })),
      },
      ...(payment.kind === "full"
        ? {
            payment: {
              create: {
                method: payment.method,
                installments: payment.installments,
                gatewayFeePct: new Prisma.Decimal(GATEWAY_FEE_PCT[payment.method]),
                cardMask: payment.cardMask ?? null,
                provider: useGateway ? providerName : null,
                gatewayChargeId: pix?.chargeId ?? null,
                pixPayload: pix?.pixPayload ?? null,
                pixQrImage: pix?.pixQrImage ?? null,
                splitToEstablishment: useGateway
                  ? new Prisma.Decimal(splitToEstablishment(total, platformFee))
                  : null,
              },
            },
          }
        : isFlexSplit && payment.kind === "split"
          ? {
              splitMode: flexMode,
              splitOwnerTokenHash: createHash("sha256").update(splitOwnerToken as string).digest("hex"),
              splitDeadline: new Date(Date.now() + SPLIT_DEADLINE_MIN * 60_000),
              splitGraceUntil: new Date(Date.now() + (SPLIT_DEADLINE_MIN + SPLIT_GRACE_MIN) * 60_000),
              splitShares: {
                create: payment.shares.map((s, idx) => ({
                  personIndex: idx,
                  amount: amounts[idx],
                  platformFee: shareFees[idx],
                  label: s.label || null,
                  code: shareCodes[idx],
                  items: s.items && s.items.length > 0 ? (s.items as Prisma.InputJsonValue) : Prisma.JsonNull,
                  method: null,
                  paid: false,
                  paidAt: null,
                  provider: null,
                  gatewayChargeId: null,
                })),
              },
            }
          : {
            splitShares: {
              create: payment.shares.map((_s, idx) => ({
                personIndex: idx,
                amount: amounts[idx],
                method: "PIX" as PaymentMethod,
                paid: false,
                paidAt: null,
                provider: splitProvider,
                gatewayChargeId: shareCharges[idx]?.chargeId ?? null,
                pixPayload: shareCharges[idx]?.pixPayload ?? null,
                pixQrImage: shareCharges[idx]?.pixQrImage ?? null,
              })),
            },
          }),
    },
    include: ORDER_INCLUDE,
  });
  if (created.status === OrderStatus.IN_PRODUCTION) await enqueuePrintJob(created.id);
  // Token de quem abriu a conta dividida: só vai na resposta (o app guarda pra
  // editar os valores); no banco fica o hash.
  return splitOwnerToken ? Object.assign(created, { splitOwnerToken }) : created;
}

/** Prazo da conta dividida flexível (decisão do desenho: 20 min + 10 de extra). */
export const SPLIT_DEADLINE_MIN = 20;
export const SPLIT_GRACE_MIN = 10;

/** `n` códigos de link distintos entre si e ainda não usados no banco. */
async function uniqueShareCodes(n: number): Promise<string[]> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const codes = new Set<string>();
    while (codes.size < n) codes.add(newShareCode());
    const list = [...codes];
    const taken = await prisma.splitShare.findMany({ where: { code: { in: list } }, select: { code: true } });
    if (taken.length === 0) return list;
  }
  throw new Error("split: não foi possível gerar códigos únicos");
}

/** Mark a friend's share paid; when all shares are paid the order goes to production. */
export async function payShare(
  orderId: string,
  personIndex: number,
  method: PaymentMethod,
) {
  const order = await prisma.$transaction(async (tx) => {
    await tx.splitShare.update({
      where: { orderId_personIndex: { orderId, personIndex } },
      data: { method, paid: true, paidAt: new Date() },
    });
    const remaining = await tx.splitShare.count({ where: { orderId, paid: false } });
    if (remaining === 0) {
      await tx.order.update({
        where: { id: orderId },
        data: { status: OrderStatus.IN_PRODUCTION },
      });
    }
    return tx.order.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
  });
  if (order?.status === OrderStatus.IN_PRODUCTION) await enqueuePrintJob(orderId);
  return order;
}

/** Cancela (remove) um pedido AINDA não pago. Usado quando o cliente edita o
 *  pedido no app: o antigo AWAITING_PAYMENT é descartado e um novo é criado no
 *  lugar. `deleteMany` com o guard de status é atômico — só apaga se ainda está
 *  aguardando (o cascade remove itens/pagamento/partes). Retorna false se o
 *  pedido não existe ou já saiu de AWAITING_PAYMENT (ex.: já foi pago). */
export async function cancelPendingOrder(orderId: string): Promise<boolean> {
  const r = await prisma.order.deleteMany({
    where: { id: orderId, status: OrderStatus.AWAITING_PAYMENT },
  });
  return r.count > 0;
}

export function deliverOrder(orderId: string) {
  return prisma.order.update({
    where: { id: orderId },
    data: { status: OrderStatus.DELIVERED },
    include: ORDER_INCLUDE,
  });
}

export function listOrders(establishmentId: string, status?: OrderStatus) {
  return prisma.order.findMany({
    where: { establishmentId, ...(status ? { status } : {}) },
    orderBy: { createdAt: "desc" },
    include: ORDER_INCLUDE,
  });
}

export function getOrdersByIds(ids: string[]) {
  return prisma.order.findMany({
    where: { id: { in: ids } },
    orderBy: { createdAt: "desc" },
    include: {
      items: true,
      payment: true,
      splitShares: { orderBy: { personIndex: "asc" } },
      establishment: { select: { waiterModuleEnabled: true, slug: true } },
    },
  });
}
