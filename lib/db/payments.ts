import { OrderStatus, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getProviderByName, resolveWalletGateway } from "@/lib/payments";
import { isDefiniteGatewayFailure } from "@/lib/payments/gateway-errors";
import { PagarmeError, pagarmeErrorSummary } from "@/lib/payments/pagarme";
import {
  amountCovers,
  buildChargeId,
  checkInfinitePayment,
  parseChargeId,
} from "@/lib/payments/infinitepay";
import { TunaError, tunaChargeFailed, tunaErrorDiagnostics, tunaSafeMessage } from "@/lib/payments/tuna";
import { tunaErrorSummary } from "@/lib/payments/tuna-webhook";
import type {
  CardBillingAddress,
  CardBrickData,
  CardPaymentResult,
  CardTokenPaymentInput,
  PaymentClientInfo,
  ChargeStatus,
} from "@/lib/payments/types";
import { enqueuePrintJob } from "./print";
import { autoEmitFiscal } from "./fiscal";

/** Sincroniza o status do recebedor Pagar.me (webhook recipient.updated). */
export async function syncPagarmeRecipientStatus(
  recipientId: string,
  status: string,
): Promise<void> {
  await prisma.establishment.updateMany({
    where: { pagarmeRecipientId: recipientId },
    data: { pagarmeRecipientStatus: status },
  });
}

/** Flip idempotente do pedido para IN_PRODUCTION quando a cobrança foi paga. */
export async function confirmChargePaid(gatewayChargeId: string): Promise<void> {
  const payment = await prisma.payment.findUnique({
    where: { gatewayChargeId },
    include: { order: { select: { id: true, status: true } } },
  });
  if (!payment?.order) return;
  if (
    payment.order.status === OrderStatus.IN_PRODUCTION ||
    payment.order.status === OrderStatus.DELIVERED
  ) {
    return; // idempotente
  }
  await prisma.$transaction([
    prisma.order.update({
      where: { id: payment.order.id },
      data: { status: OrderStatus.IN_PRODUCTION },
    }),
    prisma.payment.update({ where: { id: payment.id }, data: { confirmedAt: new Date() } }),
  ]);
  await enqueuePrintJob(payment.order.id);
  // Nota fiscal automática (AUTO_ON_PRINT). No-op se o fiscal estiver off/manual.
  await autoEmitFiscal(payment.order.id);
}

/** Consulta o gateway e confirma se pago. Usado pela reconciliação (dev) e pelo webhook do MP. */
export async function reconcileByChargeId(gatewayChargeId: string): Promise<void> {
  const payment = await prisma.payment.findUnique({
    where: { gatewayChargeId },
    include: { order: { include: { establishment: true } } },
  });
  if (!payment) {
    // Pode ser a cobrança de UMA parte da conta dividida (Pix por pessoa) — essas
    // ficam em SplitShare, não em Payment. Sem isto o webhook ignorava as partes.
    const share = await prisma.splitShare.findFirst({
      where: { gatewayChargeId },
      select: { orderId: true },
    });
    if (share) await reconcileOrder(share.orderId);
    return;
  }
  if (!payment.order || payment.order.status !== OrderStatus.AWAITING_PAYMENT) return;
  const status = await getProviderByName(payment.provider ?? "MERCADO_PAGO").getChargeStatus(
    payment.order.establishment,
    gatewayChargeId,
    { debit: payment.method === "DEBIT" },
  );
  if (status === "paid") await confirmChargePaid(gatewayChargeId);
}

/** Decisão PURA (testável) do fluxo resiliente de cobrança, dado o estado do
 *  pedido:
 *  - `notfound`: pedido não existe.
 *  - `settled-paid`: já saiu de AWAITING_PAYMENT (pago/em produção).
 *  - `reconcile`: já tem cobrança no gateway (gatewayChargeId) → reconcilia, não
 *    cobra de novo (evita duplicar).
 *  - `charge`: ainda precisa cobrar.
 *
 *  ⚠️ O createOrder cria uma Payment PLACEHOLDER (gatewayChargeId null) que SEMPRE
 *  existe — por isso a decisão olha `hasGatewayCharge`, NÃO "tem payment". */
export function decideOrderCharge(
  o: { status: OrderStatus; hasGatewayCharge: boolean } | null,
): "notfound" | "settled-paid" | "reconcile" | "charge" {
  if (!o) return "notfound";
  if (o.status !== OrderStatus.AWAITING_PAYMENT) return "settled-paid";
  return o.hasGatewayCharge ? "reconcile" : "charge";
}

/** Fluxo resiliente do app: o pedido é criado ANTES de cobrar, então o app fica
 *  com o id e nunca trava. Decide se ainda precisamos cobrar (`charge`) ou se já
 *  está resolvido — pago, ou com cobrança em andamento (`settled`) — para NÃO
 *  cobrar o mesmo pedido duas vezes numa retentativa/timeout. */
export async function resolveChargeableOrder(
  orderId: string,
): Promise<
  | { kind: "charge"; id: string }
  | { kind: "settled"; status: "paid" | "pending" }
  | { kind: "notfound" }
> {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true, payment: { select: { gatewayChargeId: true } } },
  });
  const decision = decideOrderCharge(
    o ? { status: o.status, hasGatewayCharge: !!o.payment?.gatewayChargeId } : null,
  );
  if (decision === "notfound") return { kind: "notfound" };
  if (decision === "settled-paid") return { kind: "settled", status: "paid" };
  if (decision === "reconcile") {
    await reconcileOrder(orderId);
    const again = await prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true },
    });
    const paid = !!again && again.status !== OrderStatus.AWAITING_PAYMENT;
    return { kind: "settled", status: paid ? "paid" : "pending" };
  }
  return { kind: "charge", id: o!.id };
}

/** Cartão Tuna no site: pode cobrar (de novo) este pedido? Igual ao
 *  `resolveChargeableOrder`, mas com a RETENTATIVA no mesmo pedido: se a
 *  cobrança anterior foi RECUSADA na Tuna (Status pelo paymentKey), libera um
 *  novo cartão — a Tuna acrescenta o método ao mesmo pagamento, e o provider
 *  ainda consulta o pedido antes do Init. Pago/pendente/sem resposta da Tuna →
 *  `settled` (reconcilia; nunca cobra de novo). Pedido que não é de cartão
 *  Tuna → `notChargeable`. */
export async function resolveTunaCardCharge(
  orderId: string,
): Promise<
  | { kind: "charge"; id: string }
  | { kind: "settled"; status: "paid" | "pending" }
  | { kind: "notfound" }
  | { kind: "notChargeable" }
> {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      payment: { select: { method: true, provider: true, gatewayChargeId: true } },
    },
  });
  if (!o) return { kind: "notfound" };
  if (o.status !== OrderStatus.AWAITING_PAYMENT) return { kind: "settled", status: "paid" };
  const p = o.payment;
  if (!p || p.provider !== "TUNA" || !cardChargeMethod(p.method)) return { kind: "notChargeable" };
  if (!p.gatewayChargeId || (await tunaChargeFailed(p.gatewayChargeId))) return { kind: "charge", id: o.id };
  return resolveChargeableOrder(orderId);
}

export async function reconcileOrder(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { establishment: true, payment: true, splitShares: true },
  });
  if (!order || order.status !== OrderStatus.AWAITING_PAYMENT) return;
  // Split real: reconcilia cada parte (Pix por pessoa).
  if (order.splitShares.length > 0) {
    await reconcileSplitShares(order);
    return;
  }
  if (!order.payment) return;
  // Pix (ou cobrança com id já conhecido): reconcilia pelo id do gateway.
  if (order.payment.gatewayChargeId) {
    await reconcileByChargeId(order.payment.gatewayChargeId);
    return;
  }
  // Checkout Pro (cartão): o id do pagamento só existe depois que o cliente paga —
  // procura pelo external_reference (código do pedido) e confirma se aprovado.
  const provider = getProviderByName(order.payment.provider ?? "MERCADO_PAGO");
  if (!provider.findApprovedPayment) return;
  const found = await provider.findApprovedPayment(order.establishment, order.code);
  if (found) {
    await prisma.payment.update({
      where: { id: order.payment.id },
      data: { gatewayChargeId: found.paymentId },
    });
    await confirmChargePaid(found.paymentId);
  }
}

/** Reconcilia as partes de um pedido dividido: consulta cada cobrança Pix, marca
 *  as pagas e, quando TODAS caem, o pedido vai pra produção (+ impressão). */
async function reconcileSplitShares(
  order: Prisma.OrderGetPayload<{ include: { establishment: true; splitShares: true } }>,
): Promise<void> {
  let changed = false;
  for (const sh of order.splitShares) {
    if (sh.paid || !sh.gatewayChargeId) continue;
    const status = await getProviderByName(sh.provider ?? "PAGARME").getChargeStatus(
      order.establishment,
      sh.gatewayChargeId,
      { debit: sh.method === "DEBIT" },
    );
    if (status === "paid") {
      await prisma.splitShare.update({
        where: { id: sh.id },
        data: { paid: true, paidAt: new Date() },
      });
      changed = true;
    }
  }
  if (!changed) return;
  const remaining = await prisma.splitShare.count({
    where: { orderId: order.id, paid: false },
  });
  if (remaining === 0) {
    await prisma.order.update({
      where: { id: order.id },
      data: { status: OrderStatus.IN_PRODUCTION },
    });
    await enqueuePrintJob(order.id);
    await autoEmitFiscal(order.id);
  }
}

/** Extrai um motivo legível de um erro do MP (ex.: 400 na criação do pagamento). */
function mpErrorDetail(e: unknown): string {
  if (!(e instanceof Error)) return "erro";
  const m = e.message.match(/MP \d+: ([\s\S]+)$/); // MpError = `MP <status>: <body>`
  if (!m) return e.message.slice(0, 140);
  try {
    const j = JSON.parse(m[1]) as {
      message?: string;
      cause?: { description?: string; code?: string }[];
    };
    return j.cause?.[0]?.description || j.message || m[1].slice(0, 140);
  } catch {
    return m[1].slice(0, 140);
  }
}

/** Cobra o cartão do pedido via token (checkout transparente / Payment Brick).
 *  Aprovado → confirma e vai pra produção. Devolve o status pra UI reagir. */
export async function payOrderWithCard(
  orderId: string,
  brick: CardBrickData,
): Promise<{ status: ChargeStatus; statusDetail?: string }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { establishment: true, payment: true },
  });
  if (!order?.payment || order.status !== OrderStatus.AWAITING_PAYMENT) {
    return { status: "failed" };
  }
  const provider = getProviderByName(order.payment.provider ?? "MERCADO_PAGO");
  if (!provider.createCardPayment) return { status: "failed" };
  let res;
  try {
    res = await provider.createCardPayment({
      est: order.establishment,
      reference: order.code,
      total: Number(order.total),
      platformFee: Number(order.platformFee),
      description: `Pedido ${order.code}`,
      brick,
    });
  } catch (e) {
    // Erro do MP (ex.: token inválido / conta divergente) → surfacia o motivo.
    return { status: "failed", statusDetail: mpErrorDetail(e) };
  }
  // Guarda o id do pagamento (permite reconciliar pending depois, se for o caso).
  await prisma.payment.update({
    where: { id: order.payment.id },
    data: { gatewayChargeId: res.chargeId },
  });
  if (res.status === "paid") await confirmChargePaid(res.chargeId);
  return { status: res.status, statusDetail: res.statusDetail };
}

/** Tipo de cobrança de cartão derivado do método GRAVADO no pagamento do pedido
 *  (nunca do cliente). Não-cartão (PIX/USDC/null) → null. */
export function cardChargeMethod(orderMethod: string | null | undefined): "credit" | "debit" | null {
  if (orderMethod === "DEBIT") return "debit";
  if (orderMethod === "CREDIT") return "credit";
  return null;
}

/** Cobra o cartão do pedido via token do cartão (tokenização/criptografia do
 *  gateway). O CPF vem por parâmetro (não é gravado no Order). Aprovado →
 *  confirma e vai pra produção; devolve o status pra UI reagir.
 *  O parâmetro `method` é mantido só por compatibilidade: o tipo da cobrança
 *  vem de `order.payment.method` (evita crédito cobrado como débito sem split
 *  e vice-versa).
 *  Tuna: `tuna` (sessão/bandeira/3DS) vai pro provider e o desafio 3DS volta em
 *  `challenge`. Erro da Tuna nunca expõe o corpo cru (só `tunaSafeMessage`), e
 *  erro INCERTO (5xx/rede/timeout/-108) vira `pending` — o app vai pra tela de
 *  processamento e a cobrança é recuperada pelo webhook (anexa pelo código do
 *  pedido) ou pela reconciliação (`findApprovedPayment`).
 *  Retentativa no MESMO pedido: a idempotência da Tuna não segura (homologação
 *  2026-10-29 — Init repetido cobrou de novo ou deu -120), então o provider
 *  consulta o pedido na Tuna antes do Init: pago/pendente → não cobra e devolve
 *  o que existe; recusado → cobra o novo cartão. Mesmo assim o cliente (Fase 2)
 *  não deve cobrar de novo o mesmo orderId depois de `pending` (só consultar o
 *  status): duas requisições simultâneas ainda passam pela consulta. */
export async function payOrderWithCardToken(
  orderId: string,
  cardToken: string,
  installments: number,
  method: "credit" | "debit",
  customerDocument?: string,
  billing?: CardBillingAddress,
  authenticationId?: string,
  tuna?: CardTokenPaymentInput["tuna"],
  client?: PaymentClientInfo,
): Promise<{ status: ChargeStatus; statusDetail?: string; challenge?: CardPaymentResult["challenge"] }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { establishment: true, payment: true },
  });
  if (!order?.payment || order.status !== OrderStatus.AWAITING_PAYMENT) {
    return { status: "failed" };
  }
  const chargeMethod = cardChargeMethod(order.payment.method);
  if (!chargeMethod) return { status: "failed", statusDetail: "pedido não é de cartão" };
  const provider = getProviderByName(order.payment.provider ?? "PAGARME");
  if (!provider.createCardTokenPayment) return { status: "failed" };
  let res;
  try {
    res = await provider.createCardTokenPayment({
      est: order.establishment,
      reference: order.code,
      total: Number(order.total),
      platformFee: Number(order.platformFee),
      description: `Pedido ${order.code}`,
      cardToken,
      installments,
      method: chargeMethod,
      customerName: order.customerName ?? undefined,
      customerDocument: customerDocument ?? undefined,
      customerPhone: order.customerPhone ?? undefined,
      billing,
      authenticationId,
      ...(tuna ? { tuna } : {}),
      ...(client ? { client } : {}),
    });
  } catch (e) {
    if (provider.name === "TUNA") {
      // Só um 4xx prova que NÃO cobrou; o resto pode ter cobrado → pending.
      if (!isDefiniteGatewayFailure(e)) {
        const why = e instanceof TunaError ? tunaSafeMessage(e) : tunaErrorSummary(e);
        console.warn("[cartao] cobranca incerta (tuna)", order.code, why);
        return { status: "pending" };
      }
      const detail = e instanceof TunaError ? tunaSafeMessage(e) : "tuna:erro";
      console.warn("[cartao] gateway recusou", order.code, detail);
      // Motivo detalhado (seguro) guardado pra investigar — o log da Vercel no
      // plano grátis só guarda 1 h.
      if (e instanceof TunaError) {
        const diag = { order: order.code, method: chargeMethod, saved: Boolean(tuna?.deviceKey), threeDs: Boolean(tuna?.threeDs), ...tunaErrorDiagnostics(e) };
        console.warn("[cartao] tuna detalhe", JSON.stringify(diag));
        try {
          await prisma.diagEvent.create({ data: { ev: "pay_fail", data: diag as never } });
        } catch {
          /* diagnóstico nunca muda o resultado do pagamento */
        }
      }
      return { status: "failed", statusDetail: detail };
    }
    const detail = e instanceof Error ? e.message : String(e);
    // Sem isso a recusa do gateway some (o app só mostra "não aprovado").
    console.warn("[cartao] gateway recusou", order.code, detail.slice(0, 400));
    return { status: "failed", statusDetail: detail };
  }
  await prisma.payment.update({
    where: { id: order.payment.id },
    data: { gatewayChargeId: res.chargeId },
  });
  if (res.status === "paid") await confirmChargePaid(res.chargeId);
  if (res.status === "failed") {
    console.warn("[cartao] nao aprovado", order.code, (res.statusDetail ?? "").slice(0, 400));
  }
  return {
    status: res.status,
    statusDetail: res.statusDetail,
    ...(res.challenge ? { challenge: res.challenge } : {}),
  };
}

/** Cobra o pedido via carteira nativa (Google Pay / Apple Pay) usando o token do
 *  app. Aprovado → confirma e vai pra produção. `fraud` (opcional): id do Device
 *  Fingerprint + IP/UA do cliente pro antifraude da Tuna (outros ignoram). */
export async function payOrderWithWallet(
  orderId: string,
  walletType: "google_pay" | "apple_pay",
  token: string,
  fraud?: { deviceSessionId?: string; client?: PaymentClientInfo },
): Promise<{ status: ChargeStatus; statusDetail?: string; uncertain?: boolean }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { establishment: true, payment: true },
  });
  if (!order?.payment || order.status !== OrderStatus.AWAITING_PAYMENT) {
    return { status: "failed" };
  }
  // O pedido nasce como CREDIT (provider = gateway do crédito); a carteira tem
  // gateway próprio, então cobra por ele e grava no payment (reconcile/webhook).
  // Pedido de carteira criado como DEBIT = cliente escolheu débito na carteira.
  const funding = order.payment.method === "DEBIT" ? "debit" : "credit";
  const gateway = resolveWalletGateway(order.establishment, walletType, funding);
  const provider = getProviderByName(gateway);
  if (!provider.createWalletPayment) return { status: "failed", statusDetail: "gateway sem wallet" };
  let res;
  try {
    res = await provider.createWalletPayment({
      est: order.establishment,
      reference: order.code,
      total: Number(order.total),
      platformFee: Number(order.platformFee),
      description: `Pedido ${order.code}`,
      walletType,
      token,
      funding,
      ...(fraud?.deviceSessionId ? { deviceSessionId: fraud.deviceSessionId } : {}),
      ...(fraud?.client ? { client: fraud.client } : {}),
    });
  } catch (e) {
    // Tuna: nunca o corpo cru da resposta (pode ter CPF/sessão) — só a mensagem curta.
    const statusDetail =
      e instanceof TunaError
        ? tunaSafeMessage(e)
        : e instanceof PagarmeError
          ? pagarmeErrorSummary(e)
          : e instanceof Error
            ? e.message.slice(0, 160)
            : "erro";
    // Pagar.me: loga o motivo (campos recusados) — o app não mostra o detalhe.
    if (e instanceof PagarmeError) console.warn("[carteira] pagarme recusou", order.code, walletType, statusDetail);
    // Só um 4xx do gateway prova que NÃO cobrou; 5xx/rede/timeout/parse → incerto
    // (pode ter cobrado): quem chama não pode tratar como recusa.
    if (isDefiniteGatewayFailure(e)) return { status: "failed", statusDetail };
    return { status: "failed", statusDetail, uncertain: true };
  }
  await prisma.payment.update({
    where: { id: order.payment.id },
    data: { gatewayChargeId: res.chargeId, provider: gateway },
  });
  if (res.status === "paid") await confirmChargePaid(res.chargeId);
  return { status: res.status, statusDetail: res.statusDetail };
}

/** Cria o checkout HOSPEDADO (Checkout Pro do MP / link da InfinitePay) de um
 *  pedido e devolve a URL de redirecionamento. Null se o pedido não for de
 *  cartão — ou de Pix via InfinitePay, que também é hospedado. */
export async function createCardCheckout(orderId: string): Promise<string | null> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { establishment: true, payment: true },
  });
  if (!order?.payment || order.status !== OrderStatus.AWAITING_PAYMENT) return null;
  const hostedPix = order.payment.method === "PIX" && order.payment.provider === "INFINITEPAY";
  if (order.payment.method !== "CREDIT" && order.payment.method !== "DEBIT" && !hostedPix) return null;
  // Débito Pagar.me vai pela conta dedicada (conta B) via token path (createCardTokenPayment).
  // O checkout hospedado do débito ainda manda split + chave principal e NÃO reconcilia na conta B
  // (findApprovedPayment usa a chave principal) — desabilitado aqui até ter o wiring completo da conta B (3DS).
  if (order.payment.method === "DEBIT") return null;
  const provider = getProviderByName(order.payment.provider ?? "MERCADO_PAGO");
  if (!provider.createCheckoutPreference) return null;
  const pref = await provider.createCheckoutPreference({
    est: order.establishment,
    reference: order.code,
    total: Number(order.total),
    platformFee: Number(order.platformFee),
    items: [{ title: `Pedido ${order.code}`, quantity: 1, unitPrice: Number(order.total) }],
    description: `Pedido ${order.code}`,
    method: hostedPix ? undefined : (order.payment.method as "CREDIT" | "DEBIT"),
  });
  // Gateway que reconcilia pelo próprio link (InfinitePay): já grava o id.
  if (pref.chargeId) {
    await prisma.payment.update({
      where: { id: order.payment.id },
      data: { gatewayChargeId: pref.chargeId },
    });
  }
  return pref.checkoutUrl;
}

export type InfinitePayConfirm =
  | "paid"
  | "already"
  | "pending"
  | "ignored"
  | "mismatch";

/** Confirma um pagamento InfinitePay vindo do webhook OU do retorno da página.
 *  O webhook não é assinado e criar link não exige auth — então nada do payload é
 *  confiável: (1) o pedido tem que ser InfinitePay e estar aguardando; (2) se já
 *  temos o slug do NOSSO link, tem que bater; (3) o `payment_check` tem que dizer
 *  pago; (4) o valor tem que cobrir o total do pedido. Só aí confirma. */
export async function confirmInfinitePayment(input: {
  orderNsu: string;
  slug: string;
  transactionNsu?: string;
}): Promise<{ result: InfinitePayConfirm; estSlug?: string }> {
  const order = await prisma.order.findUnique({
    where: { code: input.orderNsu },
    include: { payment: true, establishment: { select: { slug: true } } },
  });
  const estSlug = order?.establishment?.slug;
  if (!order?.payment || order.payment.provider !== "INFINITEPAY") {
    return { result: "ignored", estSlug };
  }
  if (order.status !== OrderStatus.AWAITING_PAYMENT) return { result: "already", estSlug };
  const known = order.payment.gatewayChargeId ? parseChargeId(order.payment.gatewayChargeId) : null;
  if (known && known.slug !== input.slug) {
    console.warn("[infinitepay] slug divergente — ignorado", JSON.stringify({ input, known }));
    return { result: "mismatch", estSlug };
  }
  const r = await checkInfinitePayment(input);
  if (!r.paid) return { result: "pending", estSlug };
  if (!amountCovers(Number(order.total), r.amount ?? r.paid_amount)) {
    console.warn(
      "[infinitepay] valor não cobre o pedido — NÃO confirmado",
      JSON.stringify({ code: order.code, total: Number(order.total), r }),
    );
    return { result: "mismatch", estSlug };
  }
  const chargeId = buildChargeId(input.orderNsu, input.slug, input.transactionNsu);
  await prisma.payment.update({ where: { id: order.payment.id }, data: { gatewayChargeId: chargeId } });
  await confirmChargePaid(chargeId);
  return { result: "paid", estSlug };
}
