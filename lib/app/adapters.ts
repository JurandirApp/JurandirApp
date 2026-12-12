import type { PaymentMethod } from "@prisma/client";
import { isPixExpired, round2 } from "@/lib/domain/pricing";
import { deliveryCode } from "@/lib/domain/delivery";
import { isPickupSpot, pickupToken } from "@/lib/domain/pickup";
import { openStatus } from "@/lib/domain/schedule";
import { optionLabels } from "@/lib/print/escpos";
import type { AppEstablishment, PayId } from "@/lib/data/app";
import { canCharge } from "@/lib/payments/capabilities";
import { minOrderOf } from "@/lib/domain/min-order";
import { COVER_IMG } from "@/lib/data/panel";
import type { MenuItem } from "@/lib/data/panel";
import type { ClientOrder, Share } from "@/lib/app/helpers";

const num = (v: unknown): number => Number(v ?? 0);

/** Hash estável de string → número positivo. O `id` numérico do item (chave do
 *  carrinho) precisa ser ÚNICO por item — antes usávamos `sortOrder`, que se
 *  repete (default 0) e fazia todos os itens colidirem no mesmo id. O dbId (cuid)
 *  é único e estável, então derivamos o id numérico dele. */
function hashId(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h >>> 0;
}

const APP_TO_ENUM: Record<PayId, PaymentMethod> = {
  credito: "CREDIT", debito: "DEBIT", pix: "PIX", usdc: "USDC",
};
export function appToEnum(id: PayId): PaymentMethod {
  return APP_TO_ENUM[id];
}

const ENUM_TO_APP: Record<string, PayId> = {
  CREDIT: "credito", DEBIT: "debito", PIX: "pix", USDC: "usdc",
};

type DbEstPayments = {
  gatewayPix: string; gatewayCredit: string; gatewayDebit: string;
  gatewayApplePay: string; gatewayGooglePay: string;
  /** Débito na carteira (null = só crédito). Opcional: chamadores antigos/testes. */
  gatewayApplePayDebit?: string | null; gatewayGooglePayDebit?: string | null;
  pagarmeRecipientId: string | null; asaasWalletId: string | null; appmaxRecipientHash: string | null;
  /** Prontidão da Tuna (`tunaPublicReadiness`) — sem ela, nada da Tuna é cobrável. */
  tuna?: { pixReady: boolean; cardReady: boolean };
};

function walletDebit(
  e: DbEstPayments,
  key: "applePayDebit" | "googlePayDebit",
  gateway: string | null | undefined,
): Record<string, string> {
  return gateway && canCharge(e, key, gateway) ? { [key]: gateway } : {};
}

/** Pagamento visto pelo app: quais carteiras estão ativas e o gateway de cada
 *  método (o app escolhe a tokenização certa do cartão/carteira por ele). */
export function toAppPayments(e: DbEstPayments): Pick<
  AppEstablishment,
  "walletPay" | "applePay" | "googlePay" | "gateways"
> {
  // Carteira nativa só quando o gateway dela implementa carteira E o bar está
  // pronto nele — senão o token não é cobrável.
  const applePay = canCharge(e, "applePay", e.gatewayApplePay);
  const googlePay = canCharge(e, "googlePay", e.gatewayGooglePay);
  return {
    walletPay: applePay || googlePay, // compat: versões antigas do app
    applePay,
    googlePay,
    gateways: {
      pix: e.gatewayPix,
      credit: e.gatewayCredit,
      debit: e.gatewayDebit,
      applePay: e.gatewayApplePay,
      googlePay: e.gatewayGooglePay,
      // Débito NA carteira: só quando o gateway escolhido pode cobrar (senão o
      // app mostra a carteira "Somente crédito"). Ausente = sem débito na carteira.
      ...walletDebit(e, "applePayDebit", e.gatewayApplePayDebit),
      ...walletDebit(e, "googlePayDebit", e.gatewayGooglePayDebit),
    },
  };
}

type DbEst = DbEstPayments & {
  id: string; slug: string; name: string; tagline: string | null; coverImg: string | null; logoImg: string | null;
  address: string | null; hours: string | null; posto: string | null;
  platformFeePct: number; serviceFeePct: number;
  whatsapp: string | null; instagram: string | null; phone: string | null; website: string | null;
  /** Horário semanal cru do banco (`Establishment.weeklyHours`). */
  weeklyHours?: unknown;
  minOrderEnabled: boolean; minOrderAmount: unknown; minOrderMode: string; minOrderMessage: string | null;
  couponEnabled?: boolean;
};

/** `openNow` + `nextOpenLabel` (só quando fechado) — campos públicos do bar. */
export function toOpenFields(
  weeklyHours: unknown,
  now = new Date(),
  locale: string = "pt",
): Pick<AppEstablishment, "openNow" | "nextOpenLabel"> {
  const s = openStatus(weeklyHours, now, undefined, locale);
  return { openNow: s.openNow, ...(s.nextOpenLabel ? { nextOpenLabel: s.nextOpenLabel } : {}) };
}

/** `locale` só afeta rótulos gerados no servidor (ex.: `nextOpenLabel`); padrão pt. */
export function toAppEstablishment(e: DbEst, now = new Date(), locale: string = "pt"): AppEstablishment {
  return {
    id: e.id,
    slug: e.slug,
    name: e.name,
    tagline: e.tagline ?? "",
    cover: e.coverImg || COVER_IMG,
    logo: e.logoImg ?? null,
    address: e.address ?? "",
    hours: e.hours ?? "",
    platformFeePct: e.platformFeePct,
    serviceFeePct: e.serviceFeePct,
    posto: e.posto ?? "",
    ...toAppPayments(e),
    minOrder: minOrderOf(e),
    coupon: Boolean(e.couponEnabled),
    // Contato do cardápio = só WhatsApp (link wa.me). Sem WhatsApp cadastrado,
    // usa o telefone do bar; sem nenhum, o botão some (nada de número fictício).
    whatsapp: waLink(e.whatsapp) ?? waLink(e.phone) ?? "",
    instagram: { url: e.instagram ? `https://instagram.com/${e.instagram.replace(/^@/, "")}` : "#", handle: e.instagram ?? "" },
    phone: { tel: (e.phone ?? "").replace(/\D/g, ""), display: e.phone ?? "" },
    website: { url: e.website ? (e.website.startsWith("http") ? e.website : `https://${e.website}`) : "#" },
    ...toOpenFields(e.weeklyHours, now, locale),
  };
}

type DbOptionGroup = {
  id: string; name: string; required: boolean; minSelect: number; maxSelect: number;
  options: { id: string; name: string; priceDelta: unknown; active: boolean }[];
};
type DbMenuItem = {
  id: string; name: string; description: string | null; price: unknown; oldPrice: unknown;
  photo: string | null; measure: number | null; unit: string | null; category: string; subcategory: string; sortOrder: number;
  optionGroups?: DbOptionGroup[];
};
export function toAppMenuItem(m: DbMenuItem): MenuItem {
  // Cliente só vê opções ativas; grupo que ficou sem opção ativa é omitido.
  const groups = (m.optionGroups ?? [])
    .map((g) => ({
      id: g.id,
      name: g.name,
      required: g.required,
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      options: g.options
        .filter((o) => o.active)
        .map((o) => ({ id: o.id, name: o.name, priceDelta: num(o.priceDelta), active: o.active })),
    }))
    .filter((g) => g.options.length > 0);
  return {
    id: hashId(m.id),
    dbId: m.id,
    name: m.name,
    desc: m.description ?? "",
    price: num(m.price),
    old: m.oldPrice == null ? null : num(m.oldPrice),
    photo: m.photo ?? "",
    measure: m.measure,
    unit: m.unit,
    cat: m.category,
    sub: m.subcategory,
    groups,
  };
}

const STATUS: Record<string, ClientOrder["status"]> = {
  AWAITING_PAYMENT: "aguardando", IN_PRODUCTION: "producao", DELIVERED: "entregue",
};
type DbOrder = {
  id: string; number: number; code: string; status: string; customerName: string | null; note: string | null;
  customerPhone: string | null;
  locationLabel?: string | null;
  establishment?: { waiterModuleEnabled: boolean; slug?: string } | null;
  createdAt: Date; subtotal: unknown; platformFee: unknown; serviceFee: unknown;
  discount?: unknown; couponPartnerName?: string | null;
  items: {
    qty: number; name: string; unitPrice: unknown; options?: unknown;
    qtyReady?: number; qtyOutForDelivery?: number; qtyDelivered?: number;
  }[];
  payment: { method: string; installments: number; pixPayload: string | null; pixQrImage: string | null } | null;
  splitShares: {
    personIndex: number;
    method: string | null;
    paid: boolean;
    amount: unknown;
    pixPayload?: string | null;
    pixQrImage?: string | null;
    code?: string | null;
    label?: string | null;
    payingUntil?: Date | null;
    items?: unknown;
  }[];
};

/** Unidades da parte (JSON do banco) — só entradas válidas; vazio → undefined. */
function shareItems(v: unknown): { itemIndex: number; units: number }[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const list = v.filter(
    (u): u is { itemIndex: number; units: number } =>
      !!u && typeof u === "object" && Number.isInteger((u as { itemIndex: unknown }).itemIndex) && Number.isInteger((u as { units: unknown }).units),
  );
  return list.length ? list.map((u) => ({ itemIndex: u.itemIndex, units: u.units })) : undefined;
}
export function toClientOrder(o: DbOrder): ClientOrder {
  const splits: Share[] | null = o.splitShares.length
    ? o.splitShares.map((s) => ({
        m: s.method ? ENUM_TO_APP[s.method] : null,
        amount: num(s.amount),
        paid: s.paid,
        pixPayload: s.pixPayload ?? undefined,
        pixQrImage: s.pixQrImage ?? undefined,
        ...(s.code ? { code: s.code } : {}),
        ...(s.label ? { label: s.label } : {}),
        inPayment: !s.paid && !!s.payingUntil && s.payingUntil.getTime() > Date.now(),
        ...(shareItems(s.items) ? { items: shareItems(s.items) } : {}),
      }))
    : null;
  return {
    id: o.number,
    dbId: o.id,
    code: o.code,
    // Código de entrega só quando o Módulo do Garçom está ligado no bar; senão
    // não há garçom/entrega e o código só confundiria o cliente.
    code4: o.establishment?.waiterModuleEnabled
      ? deliveryCode(o.customerPhone, String(o.number).slice(-4).padStart(4, "0"))
      : undefined,
    // "Pista/Bar": QR de retirada que o bar/garçom lê para entregar (só pago).
    ...(isPickupSpot(o.locationLabel) && o.status !== "AWAITING_PAYMENT" ? { pickupQr: pickupToken(o.id) } : {}),
    // Slug do bar: o app usa pra remontar o carrinho e retomar o pagamento.
    ...(o.establishment?.slug ? { estSlug: o.establishment.slug } : {}),
    ts: o.createdAt.getTime(),
    items: o.items.map((i) => ({
      name: i.name, qty: i.qty, price: num(i.unitPrice), options: optionLabels(i.options),
      ready: num(i.qtyReady), outForDelivery: num(i.qtyOutForDelivery), delivered: num(i.qtyDelivered),
    })),
    total: num(o.subtotal),
    fee: num(o.platformFee),
    est: num(o.serviceFee),
    // Cupom de parceiro: desconto no consumo (0 sem cupom).
    ...(num(o.discount) > 0 ? { discount: num(o.discount), coupon: o.couponPartnerName ?? "" } : {}),
    // O que o cliente paga = subtotal − desconto + taxa do bar + comissão (bate com totalsWithCoupon).
    grand: round2(num(o.subtotal) - num(o.discount) + num(o.serviceFee) + num(o.platformFee)),
    note: o.note ?? "",
    name: o.customerName ?? "",
    status: STATUS[o.status] ?? "aguardando",
    expired: isPixExpired({
      status: o.status,
      method: o.payment?.method ?? null,
      hasSplit: o.splitShares.length > 0,
      createdAtMs: o.createdAt.getTime(),
    }),
    pixPayload: o.payment?.pixPayload ?? undefined,
    pixQrImage: o.payment?.pixQrImage ?? undefined,
    pay: o.payment ? { id: ENUM_TO_APP[o.payment.method], parc: o.payment.installments } : null,
    splits,
  };
}

/** Número/URL de WhatsApp → `https://wa.me/<dígitos>`. Aceita "(43) 99617-6666",
 *  "+55 43 99617-6666" ou um link wa.me/api.whatsapp já pronto. Número do Brasil
 * *  sem DDI (10–11 dígitos) ganha o 55. Menos de 10 dígitos → null. */
export function waLink(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  if (/^https?:\/\/(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\//i.test(s)) return s;
  let digits = s.replace(/\D/g, "");
  if (digits.length < 10) return null;
  // 10–11 dígitos = número local do Brasil (DDD + número; o DDD 55 também) → +55.
  if (digits.length <= 11) digits = `55${digits}`;
  return `https://wa.me/${digits}`;
}
