"use server";

import { cookies, headers } from "next/headers";
import { createOrder, getOrdersByIds } from "@/lib/db/orders";
import { isClosedError, isCouponError, isMinOrderError, OrderError } from "@/lib/domain/order-errors";
import {
  createCardCheckout,
  reconcileOrder,
  payOrderWithCard,
  payOrderWithCardToken,
  payOrderWithWallet,
  resolveChargeableOrder,
  resolveTunaCardCharge,
} from "@/lib/db/payments";
import { orderCreateSchema, type OrderCreateInput } from "@/lib/validation";
import { toClientOrder } from "@/lib/app/adapters";
import { needsReconcile } from "@/lib/app/split";
import type { ClientOrder } from "@/lib/app/helpers";
import type { CardBrickData, ChargeStatus } from "@/lib/payments/types";
import { isValidCpf, onlyDigits } from "@/lib/app/card-form";
import { clientInfoFromHeaders, sanitizeDeviceSessionId } from "@/lib/payments/tuna-fingerprint";
import type { CardPaymentResult, PaymentClientInfo } from "@/lib/payments/types";
import { parseTunaThreeDs, sanitizeTunaBrowserInfo } from "@/lib/payments/tuna-3ds";
import { KitchenClosedError } from "@/lib/domain/kitchen";
import { getSession } from "@/lib/auth/session";
import { resolveCoupon } from "@/lib/db/coupons";
import { isStaffOf } from "@/lib/auth/preview";

/** Quem chama tem sessão de estabelecimento/garçom DESTE bar (cookie do
 *  painel)? Então é o modo visualização / a equipe — o site não cria pedido
 *  de cliente com essa sessão (erro `previewMode`). Só as actions do site; as
 *  rotas `/api/public/*` do app não passam por aqui. */
async function staffSessionFor(establishmentId: string): Promise<boolean> {
  // Só no modo visualização (marca `jur_preview` = este bar, posta pela
  // página com ?preview=1): fora dele, o dono logado no painel pode pagar
  // normalmente no próprio bar (ex.: testar um pagamento real).
  let previewOn = false;
  try {
    previewOn = (await cookies()).get("jur_preview")?.value === establishmentId;
  } catch {
    previewOn = false;
  }
  if (!previewOn) return false;
  return isStaffOf(await getSession(), establishmentId);
}

/** IP/UA de quem chamou a action (antifraude da Tuna, origem "WEBSITE"). Sem
 *  contexto de requisição → undefined; nunca derruba a cobrança. Nunca logar. */
async function siteClientInfo(): Promise<PaymentClientInfo | undefined> {
  try {
    return clientInfoFromHeaders(await headers(), "WEBSITE");
  } catch {
    return undefined;
  }
}

// Public (anonymous QR customer) — no session required.
export async function createOrderAction(
  input: OrderCreateInput,
): Promise<{ ok: boolean; order?: ClientOrder; checkoutUrl?: string; error?: string; splitOwnerToken?: string }> {
  const parsed = orderCreateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  if (await staffSessionFor(parsed.data.establishmentId)) return { ok: false, error: "previewMode" };
  try {
    const created = await createOrder(parsed.data);
    // Cartão (e Pix via InfinitePay) nasce AWAITING_PAYMENT → cria o checkout
    // hospedado e devolve a URL pro cliente ser redirecionado ao gateway.
    let checkoutUrl: string | undefined;
    if (
      created.status === "AWAITING_PAYMENT" &&
      (created.payment?.method === "CREDIT" ||
        created.payment?.method === "DEBIT" ||
        (created.payment?.method === "PIX" && created.payment?.provider === "INFINITEPAY"))
    ) {
      checkoutUrl = (await createCardCheckout(created.id)) ?? undefined;
    }
    // Conta dividida com link: o token de quem abriu (edição) só vai pro navegador dele.
    const ownerToken = (created as { splitOwnerToken?: string }).splitOwnerToken;
    return { ok: true, order: toClientOrder(created), checkoutUrl, ...(ownerToken ? { splitOwnerToken: ownerToken } : {}) };
  } catch (e) {
    // "closed" = bar fechado agora (o site mostra o aviso).
    if (isClosedError(e)) return { ok: false, error: "closed" };
    if (isMinOrderError(e)) return { ok: false, error: "minOrder" };
    if (isCouponError(e)) return { ok: false, error: "coupon" };
    // Item que não bate com o cardápio (mudou/pausou) — o site pede pra atualizar.
    if (e instanceof OrderError && e.code === "itemUnavailable") return { ok: false, error: e.code };
    // Divisão inválida (soma/mínimo/itens) — o site mostra a regra.
    if (e instanceof OrderError && e.code.startsWith("split_")) return { ok: false, error: e.code };
    return { ok: false, error: e instanceof KitchenClosedError ? e.code : "failed" };
  }
}

/** Checkout transparente (Payment Brick): cria o pedido de cartão (AWAITING) e
 *  cobra na hora com o token do Brick. Aprovado → pedido já volta "producao". */
export async function payCardAction(
  input: OrderCreateInput,
  brick: CardBrickData,
): Promise<{ ok: boolean; status: ChargeStatus; order?: ClientOrder; detail?: string }> {
  const parsed = orderCreateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, status: "failed" };
  if (await staffSessionFor(parsed.data.establishmentId)) {
    return { ok: false, status: "failed", detail: "previewMode" };
  }
  try {
    const created = await createOrder(parsed.data); // nasce AWAITING_PAYMENT (cartão)
    const res = await payOrderWithCard(created.id, brick);
    const [fresh] = await getOrdersByIds([created.id]);
    return {
      ok: res.status !== "failed",
      status: res.status,
      order: fresh ? toClientOrder(fresh) : undefined,
      detail: res.statusDetail,
    };
  } catch (e) {
    return {
      ok: false,
      status: "failed",
      ...(isClosedError(e)
        ? { detail: "closed" }
        : isMinOrderError(e)
          ? { detail: "minOrder" }
          : isCouponError(e)
            ? { detail: "coupon" }
            : e instanceof KitchenClosedError
            ? { detail: e.code }
            : {}),
    };
  }
}

/** Carteira (Apple/Google Pay) no site, passo 1: cria o pedido CREDIT SEM checkout
 *  hospedado; o id fica no cliente e a cobrança é feita por chargeWalletAction. */
export async function createWalletOrderAction(
  input: OrderCreateInput,
): Promise<{ ok: boolean; order?: ClientOrder; error?: string }> {
  const parsed = orderCreateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const pay = parsed.data.payment;
  if (!pay || pay.kind !== "full" || pay.method !== "CREDIT") return { ok: false, error: "invalid" };
  if (await staffSessionFor(parsed.data.establishmentId)) return { ok: false, error: "previewMode" };
  try {
    // Carteira é sempre crédito à vista.
    const created = await createOrder({ ...parsed.data, payment: { ...pay, installments: 1 } });
    return { ok: true, order: toClientOrder(created) };
  } catch (e) {
    if (isClosedError(e)) return { ok: false, error: "closed" };
    if (isMinOrderError(e)) return { ok: false, error: "minOrder" };
    if (isCouponError(e)) return { ok: false, error: "coupon" };
    return { ok: false, error: e instanceof KitchenClosedError ? e.code : "failed" };
  }
}

/** Carteira no site, passo 2: cobra o pedido já criado com o token da carteira.
 *  Pedido já quitado/pendente não é cobrado de novo. Nunca loga o token.
 *  `deviceSessionId` (opcional): Device Fingerprint da Tuna; inválido é ignorado. */
export async function chargeWalletAction(
  orderId: string,
  walletType: "apple_pay" | "google_pay",
  token: string,
  deviceSessionId?: string,
): Promise<{ ok: boolean; status: ChargeStatus; order?: ClientOrder; detail?: string }> {
  if (
    (walletType !== "apple_pay" && walletType !== "google_pay") ||
    typeof token !== "string" ||
    !token ||
    typeof orderId !== "string" ||
    !orderId
  ) {
    return { ok: false, status: "failed" };
  }
  try {
    const r = await resolveChargeableOrder(orderId);
    // Fail-closed: só cobra quando a decisão é explicitamente "charge".
    if (r.kind !== "charge") {
      if (r.kind === "settled") {
        const [row] = await getOrdersByIds([orderId]);
        return { ok: true, status: r.status, order: row ? toClientOrder(row) : undefined };
      }
      return { ok: false, status: "failed" };
    }
    const dsid = sanitizeDeviceSessionId(deviceSessionId);
    const client = await siteClientInfo();
    const res = await payOrderWithWallet(orderId, walletType, token, {
      ...(dsid ? { deviceSessionId: dsid } : {}),
      ...(client ? { client } : {}),
    });
    if (res.uncertain) {
      // Pode ter cobrado: sem pedido na resposta o cliente vai pra "Meus pedidos"
      // (nunca "recusado") e o polling confirma.
      console.error("[chargeWallet] resultado incerto", orderId);
      return { ok: false, status: "failed" };
    }
    const [fresh] = await getOrdersByIds([orderId]);
    return {
      ok: res.status !== "failed",
      status: res.status,
      order: fresh ? toClientOrder(fresh) : undefined,
      detail: res.statusDetail,
    };
  } catch (e) {
    console.error("[chargeWallet]", e instanceof Error ? e.message : "erro");
    return { ok: false, status: "failed" };
  }
}

/** Cartão Tuna no site: cobra o pedido JÁ criado (createOrderAction) com o
 *  token do Token/Generate (o navegador tokeniza direto na Tuna; número/CVV
 *  nunca chegam aqui). Recusado → o cliente pode tentar outro cartão no MESMO
 *  pedido (`resolveTunaCardCharge` só libera se a Tuna recusou a anterior).
 *  `uncertain`: pode ter cobrado (erro inesperado) — o cliente vai pra "Meus
 *  pedidos" e o polling confirma; nunca mostrar "recusado". O tipo (crédito/
 *  débito) vem do pedido; `method` só por simetria com a rota. Nunca loga
 *  token, sessão ou CPF. `deviceSessionId` (opcional): Device Fingerprint da
 *  Tuna (CyberSource); inválido é ignorado.
 *  3DS (débito): `tuna.threeDs` = { code (o mesmo do Token/Generate),
 *  referenceId, transactionId } e `tuna.browser` (dados do navegador), ambos
 *  revalidados aqui; a resposta pode trazer `challenge` (desafio do banco) — o
 *  site mostra o iframe e acompanha por `tunaCardStatusAction`. */
export async function payTunaCardAction(
  orderId: string,
  cardToken: string,
  method: "credit" | "debit",
  cpf: string,
  tuna: {
    sessionId: string;
    brand?: string;
    threeDs?: { code?: string; referenceId: string; transactionId: string };
    browser?: unknown;
  },
  deviceSessionId?: string,
): Promise<{
  ok: boolean;
  status: ChargeStatus;
  order?: ClientOrder;
  detail?: string;
  uncertain?: boolean;
  challenge?: CardPaymentResult["challenge"];
}> {
  const doc = typeof cpf === "string" ? onlyDigits(cpf) : "";
  if (
    typeof orderId !== "string" ||
    !orderId ||
    typeof cardToken !== "string" ||
    !cardToken ||
    (method !== "credit" && method !== "debit") ||
    !isValidCpf(doc) ||
    typeof tuna?.sessionId !== "string" ||
    !tuna.sessionId
  ) {
    return { ok: false, status: "failed" };
  }
  const brand = typeof tuna.brand === "string" && tuna.brand.trim() ? tuna.brand.trim() : undefined;
  try {
    const r = await resolveTunaCardCharge(orderId);
    if (r.kind !== "charge") {
      if (r.kind === "settled") {
        const [row] = await getOrdersByIds([orderId]);
        return { ok: true, status: r.status, order: row ? toClientOrder(row) : undefined };
      }
      return { ok: false, status: "failed" };
    }
    const dsid = sanitizeDeviceSessionId(deviceSessionId);
    const threeDs = parseTunaThreeDs(tuna.threeDs);
    const browser = sanitizeTunaBrowserInfo(tuna.browser);
    const res = await payOrderWithCardToken(
      orderId,
      cardToken,
      1,
      method,
      doc,
      undefined,
      undefined,
      {
        sessionId: tuna.sessionId,
        ...(brand ? { brand } : {}),
        ...(dsid ? { deviceSessionId: dsid } : {}),
        ...(threeDs ? { threeDs } : {}),
        ...(browser ? { browser } : {}),
      },
      await siteClientInfo(),
    );
    const [fresh] = await getOrdersByIds([orderId]);
    return {
      ok: res.status !== "failed",
      status: res.status,
      order: fresh ? toClientOrder(fresh) : undefined,
      detail: res.statusDetail,
      ...(res.challenge ? { challenge: res.challenge } : {}),
    };
  } catch (e) {
    // Pode ter cobrado (ex.: caiu depois do Init) → incerto, nunca "recusado".
    console.error("[payTunaCard] resultado incerto", orderId, e instanceof Error ? e.name : "erro");
    return { ok: false, status: "pending", uncertain: true };
  }
}

/** Cartão Tuna no site, depois do desafio 3DS: como está a cobrança do pedido?
 *  Reconcilia (pago → confirma e vai pra produção) e consulta a Tuna:
 *  `paid`; `failed` = a Tuna recusou/autenticação falhou (o mesmo pedido aceita
 *  outro cartão); `pending` = segue aguardando (ou não deu pra saber — falha
 *  fechado, nunca "recusado"). Só leitura no gateway: nunca cobra. */
export async function tunaCardStatusAction(
  orderId: string,
): Promise<{ status: ChargeStatus; order?: ClientOrder }> {
  if (typeof orderId !== "string" || !orderId) return { status: "pending" };
  try {
    const r = await resolveTunaCardCharge(orderId);
    if (r.kind === "charge") return { status: "failed" };
    if (r.kind === "settled" && r.status === "paid") {
      const [row] = await getOrdersByIds([orderId]);
      return { status: "paid", order: row ? toClientOrder(row) : undefined };
    }
    return { status: "pending" };
  } catch (e) {
    console.error("[tunaCardStatus]", orderId, e instanceof Error ? e.name : "erro");
    return { status: "pending" };
  }
}

export async function getMyOrdersAction(ids: string[]): Promise<ClientOrder[]> {
  if (!ids.length) return [];
  let rows = await getOrdersByIds(ids);
  // Reconcilia pedidos aguardando pagamento com cobrança real (viabiliza dev sem
  // webhook público). reconcileOrder cobre Pix (por id) e cartão/Checkout Pro
  // (por external_reference).
  // Conta dividida NÃO tem `payment` (só `splitShares`) — antes ficava de fora
  // e o pedido nunca saía de AWAITING_PAYMENT no site (bug do "dividir conta").
  const awaiting = rows.filter(needsReconcile);
  if (awaiting.length) {
    await Promise.all(awaiting.map((o) => reconcileOrder(o.id).catch(() => {})));
    rows = await getOrdersByIds(ids);
  }
  return rows.map(toClientOrder);
}

/** Site: confere o cupom digitado no checkout (o pedido revalida no servidor). */
export async function checkCouponAction(
  establishmentId: string,
  code: string,
): Promise<{ ok: true; code: string; pct: number; partner: string } | { ok: false }> {
  if (typeof establishmentId !== "string" || typeof code !== "string") return { ok: false };
  const c = await resolveCoupon(establishmentId, code).catch(() => null);
  return c ? { ok: true, code: c.code, pct: c.pct, partner: c.partnerName } : { ok: false };
}
