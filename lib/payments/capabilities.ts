// Roteamento de pagamento: cada MÉTODO que o cliente escolhe no app tem o seu
// gateway configurado pelo estabelecimento. Módulo puro (sem Prisma) — é
// importado pelo painel (client), pelas actions e pelo adapter do app.

/** Métodos roteáveis. Apple Pay / Google Pay têm gateway PRÓPRIO (não seguem o crédito).
 *  `applePay`/`googlePay` = CRÉDITO na carteira; `applePayDebit`/`googlePayDebit` =
 *  DÉBITO na carteira (o cliente escolhe Crédito|Débito no app ANTES de abrir a
 *  carteira, então cada um pode ir pra um gateway). Débito vazio ("") = carteira
 *  só no crédito. */
export type RouteKey = "pix" | "credit" | "debit" | "applePay" | "googlePay" | "applePayDebit" | "googlePayDebit";

export const ROUTE_KEYS: readonly RouteKey[] = [
  "pix",
  "credit",
  "debit",
  "applePay",
  "googlePay",
  "applePayDebit",
  "googlePayDebit",
];

/** Débito da carteira desligado (só crédito). */
export const WALLET_DEBIT_OFF = "";

export type Routing = Record<RouteKey, string>;

// Matriz de capacidade: qual gateway implementa qual método hoje. Escolhas fora
// da matriz (ou de um gateway não pronto) caem no fallback do método.
export const GATEWAY_CAP: Record<string, Record<RouteKey, boolean>> = {
  MERCADO_PAGO: { pix: true, credit: true, debit: true, applePay: false, googlePay: false, applePayDebit: false, googlePayDebit: false },
  PAGARME: { pix: true, credit: true, debit: true, applePay: true, googlePay: true, applePayDebit: false, googlePayDebit: false },
  ASAAS: { pix: true, credit: false, debit: false, applePay: false, googlePay: false, applePayDebit: false, googlePayDebit: false },
  // Appmax não tem débito avulso; carteira ainda não implementada no provider.
  APPMAX: { pix: true, credit: true, debit: false, applePay: false, googlePay: false, applePayDebit: false, googlePayDebit: false },
  // PagBank: débito com 3DS, sem split, atrás da chave geral (gatewayImplements).
  PAGBANK: { pix: true, credit: true, debit: true, applePay: true, googlePay: true, applePayDebit: false, googlePayDebit: false },
  // InfinitePay: checkout HOSPEDADO (Pix + crédito até 12x na página deles), sem
  // débito e sem carteira por API. Conta da plataforma (tag única), sem split.
  INFINITEPAY: { pix: true, credit: true, debit: false, applePay: false, googlePay: false, applePayDebit: false, googlePayDebit: false },
  // Débito NA CARTEIRA: só a Tuna (o app só sabe débito de carteira com ela).
  // Tuna: todos os métodos implementados; a prontidão é por método (tuna.pixReady/cardReady).
  TUNA: { pix: true, credit: true, debit: true, applePay: true, googlePay: true, applePayDebit: true, googlePayDebit: true },
};

/** Fallback quando a escolha é inválida: MP faz Pix/cartão; carteira só existe no Pagar.me. */
export const ROUTE_FALLBACK: Record<RouteKey, string> = {
  pix: "MERCADO_PAGO",
  credit: "MERCADO_PAGO",
  debit: "MERCADO_PAGO",
  applePay: "PAGARME",
  googlePay: "PAGARME",
  applePayDebit: WALLET_DEBIT_OFF,
  googlePayDebit: WALLET_DEBIT_OFF,
};

/** Campos do estabelecimento que dizem se cada gateway está pronto pra cobrar. */
export type GatewayReadiness = {
  pagarmeRecipientId: string | null;
  asaasWalletId?: string | null;
  appmaxRecipientHash?: string | null;
  /** Chave geral (AppSetting): débito PagBank liberado pra plataforma. */
  pagbankDebitEnabled?: boolean;
  /** Tuna: prontidão por método (ver tuna-readiness.ts). */
  tuna?: { pixReady: boolean; cardReady: boolean };
};

/** Gateway pronto pra cobrar por este estabelecimento. MP, PagBank e InfinitePay
 *  sempre (conta da plataforma, sem split); os demais exigem o recebedor do bar. */
export function isGatewayReady(est: GatewayReadiness, gateway: string): boolean {
  switch (gateway) {
    case "MERCADO_PAGO":
    case "PAGBANK":
    case "INFINITEPAY":
      return true;
    case "PAGARME":
      return Boolean(est.pagarmeRecipientId);
    case "TUNA":
      return !!(est.tuna?.pixReady || est.tuna?.cardReady);
    case "ASAAS":
      return Boolean(est.asaasWalletId);
    case "APPMAX":
      return Boolean(est.appmaxRecipientHash);
    default:
      return false;
  }
}

/** O gateway implementa o método? Débito PagBank só com a chave geral ligada
 *  (o app já publicado não faz 3DS). */
export function gatewayImplements(
  gateway: string,
  key: RouteKey,
  flags?: { pagbankDebitEnabled?: boolean },
): boolean {
  if (gateway === "PAGBANK" && key === "debit" && !flags?.pagbankDebitEnabled) return false;
  return Boolean(GATEWAY_CAP[gateway]?.[key]);
}

/** O gateway escolhido pro método pode de fato cobrar (implementa + está pronto)? */
export function canCharge(est: GatewayReadiness, key: RouteKey, gateway: string): boolean {
  if (gateway === WALLET_DEBIT_OFF) return false;
  if (gateway === "TUNA") {
    if (!gatewayImplements(gateway, key, est)) return false;
    return key === "pix" ? !!est.tuna?.pixReady : !!est.tuna?.cardReady;
  }
  return gatewayImplements(gateway, key, est) && isGatewayReady(est, gateway);
}
