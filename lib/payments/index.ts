import type {
  Establishment,
  PaymentMethod,
  PaymentProvider as GatewayName,
} from "@prisma/client";
import type { PaymentProvider } from "./types";
import { mercadoPagoProvider } from "./mercadopago";
import { pagarmeProvider } from "./pagarme";
import { asaasProvider } from "./asaas";
import { appmaxProvider } from "./appmax";
import { pagbankProvider } from "./pagbank";
import { infinitePayProvider } from "./infinitepay";
import { tunaProvider } from "./tuna";

/** Nome do gateway configurado pro método (Pix/Crédito/Débito) do estabelecimento. */
export function resolveGateway(est: Establishment, method: PaymentMethod): GatewayName {
  if (method === "CREDIT") return est.gatewayCredit;
  if (method === "DEBIT") return est.gatewayDebit;
  return est.gatewayPix; // PIX (e fallback pra USDC)
}

/** Gateway configurado pra carteira nativa (Apple Pay / Google Pay) — independe do crédito.
 *  `funding: "debit"` = cliente escolheu DÉBITO na carteira → gateway do débito da
 *  carteira; sem ele configurado (null), usa o da carteira (comportamento antigo). */
export function resolveWalletGateway(
  est: Pick<Establishment, "gatewayApplePay" | "gatewayGooglePay" | "gatewayApplePayDebit" | "gatewayGooglePayDebit">,
  walletType: "apple_pay" | "google_pay",
  funding: "credit" | "debit" = "credit",
): GatewayName {
  const credit = walletType === "apple_pay" ? est.gatewayApplePay : est.gatewayGooglePay;
  if (funding !== "debit") return credit;
  return (walletType === "apple_pay" ? est.gatewayApplePayDebit : est.gatewayGooglePayDebit) ?? credit;
}

/** Implementação (provider) a partir do nome do enum. */
export function getProviderByName(name: GatewayName): PaymentProvider {
  switch (name) {
    case "PAGARME":
      return pagarmeProvider;
    case "ASAAS":
      return asaasProvider;
    case "APPMAX":
      return appmaxProvider;
    case "PAGBANK":
      return pagbankProvider;
    case "INFINITEPAY":
      return infinitePayProvider;
    case "TUNA":
      return tunaProvider;
    default:
      return mercadoPagoProvider; // MERCADO_PAGO
  }
}

/** Provider configurado pro estabelecimento + método escolhido no app. */
export function getProvider(est: Establishment, method: PaymentMethod): PaymentProvider {
  return getProviderByName(resolveGateway(est, method));
}

export type { PaymentProvider, PixCharge, ChargeStatus, PixChargeInput } from "./types";
