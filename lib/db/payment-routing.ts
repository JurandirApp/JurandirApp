import type { PaymentProvider } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { getEstablishmentTunaStatus } from "@/lib/db/tuna";
import { getPagbankDebitEnabled } from "@/lib/db/settings";
import {
  ROUTE_FALLBACK,
  ROUTE_KEYS,
  WALLET_DEBIT_OFF,
  canCharge,
  gatewayImplements,
  type GatewayReadiness,
  type RouteKey,
  type Routing,
} from "@/lib/payments/capabilities";

// Roteamento de pagamento do bar (gateway POR método), compartilhado entre o
// painel do site (server action) e a tela Config do app (API com Bearer).

/** Gateways que o bar pode escolher (os demais do enum ficam de fora). */
export const SELECTABLE_GATEWAYS = ["MERCADO_PAGO", "PAGARME", "ASAAS", "PAGBANK", "INFINITEPAY", "TUNA"] as const;
export type SelectableGateway = (typeof SELECTABLE_GATEWAYS)[number];

/** Débito NA carteira: tem a opção "só crédito" ("") e só lista quem faz. */
const WALLET_DEBIT_KEYS: readonly RouteKey[] = ["applePayDebit", "googlePayDebit"];

async function loadReadiness(establishmentId: string) {
  const [est, pagbankDebitEnabled, tuna] = await Promise.all([
    prisma.establishment.findUnique({
      where: { id: establishmentId },
      select: {
        pagarmeRecipientId: true,
        asaasWalletId: true,
        appmaxRecipientHash: true,
        gatewayPix: true,
        gatewayCredit: true,
        gatewayDebit: true,
        gatewayApplePay: true,
        gatewayGooglePay: true,
        gatewayApplePayDebit: true,
        gatewayGooglePayDebit: true,
      },
    }),
    getPagbankDebitEnabled(),
    // Tuna: prontidão por método (visível + cadastrado no modo atual + status + chave dos cartões).
    getEstablishmentTunaStatus(establishmentId),
  ]);
  const readiness: GatewayReadiness = {
    pagarmeRecipientId: est?.pagarmeRecipientId ?? null,
    asaasWalletId: est?.asaasWalletId ?? null,
    appmaxRecipientHash: est?.appmaxRecipientHash ?? null,
    pagbankDebitEnabled,
    tuna: { pixReady: tuna.pixReady, cardReady: tuna.cardReady },
  };
  return { est, readiness, tuna };
}

/** Salva o gateway de cada método, validando contra a matriz de capacidade +
 *  prontidão. Escolha inválida cai no fallback do método (débito da carteira →
 *  "só crédito"). Débito da carteira AUSENTE no pedido (painel/app antigo) não
 *  mexe no salvo. Devolve os valores efetivos. */
export async function savePaymentRouting(
  establishmentId: string,
  routing: Partial<Routing>,
): Promise<Record<RouteKey, SelectableGateway | "">> {
  const { readiness } = await loadReadiness(establishmentId);
  const resolve = (key: RouteKey): SelectableGateway | "" => {
    const v = routing[key] ?? "";
    const selectable = (SELECTABLE_GATEWAYS as readonly string[]).includes(v);
    return selectable && canCharge(readiness, key, v)
      ? (v as SelectableGateway)
      : (ROUTE_FALLBACK[key] as SelectableGateway | "");
  };
  const eff = Object.fromEntries(ROUTE_KEYS.map((k) => [k, resolve(k)])) as Record<RouteKey, SelectableGateway | "">;
  await prisma.establishment.update({
    where: { id: establishmentId },
    data: {
      // Os 5 principais nunca caem em "" (o fallback deles é um gateway).
      gatewayPix: eff.pix as PaymentProvider,
      gatewayCredit: eff.credit as PaymentProvider,
      gatewayDebit: eff.debit as PaymentProvider,
      gatewayApplePay: eff.applePay as PaymentProvider,
      gatewayGooglePay: eff.googlePay as PaymentProvider,
      // Débito na carteira: "" = só crédito (null no banco).
      ...(routing.applePayDebit !== undefined
        ? { gatewayApplePayDebit: (eff.applePayDebit || null) as PaymentProvider | null }
        : {}),
      ...(routing.googlePayDebit !== undefined
        ? { gatewayGooglePayDebit: (eff.googlePayDebit || null) as PaymentProvider | null }
        : {}),
    },
  });
  return eff;
}

export type RoutingOption = { gateway: string; selectable: boolean };
export type PaymentRoutingView = {
  routing: Record<RouteKey, string>;
  /** Opções de cada método, na ordem de exibição. `gateway: ""` = "só crédito". */
  options: Record<RouteKey, RoutingOption[]>;
};

/** O que está salvo + as opções de cada método (mesma regra do painel do site). */
export async function getPaymentRoutingView(establishmentId: string): Promise<PaymentRoutingView> {
  const { est, readiness, tuna } = await loadReadiness(establishmentId);
  const routing: Record<RouteKey, string> = {
    pix: est?.gatewayPix ?? ROUTE_FALLBACK.pix,
    credit: est?.gatewayCredit ?? ROUTE_FALLBACK.credit,
    debit: est?.gatewayDebit ?? ROUTE_FALLBACK.debit,
    applePay: est?.gatewayApplePay ?? ROUTE_FALLBACK.applePay,
    googlePay: est?.gatewayGooglePay ?? ROUTE_FALLBACK.googlePay,
    applePayDebit: est?.gatewayApplePayDebit ?? WALLET_DEBIT_OFF,
    googlePayDebit: est?.gatewayGooglePayDebit ?? WALLET_DEBIT_OFF,
  };
  // Tuna só aparece quando está visível pro bar (produção, ou bar de teste em homolog).
  const gateways = SELECTABLE_GATEWAYS.filter((g) => g !== "TUNA" || tuna.visible);
  const options = Object.fromEntries(
    ROUTE_KEYS.map((key) => {
      const walletDebit = WALLET_DEBIT_KEYS.includes(key);
      const list: RoutingOption[] = (walletDebit ? gateways.filter((g) => gatewayImplements(g, key)) : gateways).map(
        (g) => ({ gateway: g, selectable: canCharge(readiness, key, g) }),
      );
      return [key, walletDebit ? [{ gateway: WALLET_DEBIT_OFF, selectable: true }, ...list] : list];
    }),
  ) as Record<RouteKey, RoutingOption[]>;
  return { routing, options };
}
