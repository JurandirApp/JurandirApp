import { describe, it, expect } from "vitest";
import { getProvider, resolveGateway, resolveWalletGateway, getProviderByName } from "@/lib/payments";
import { canCharge, gatewayImplements } from "@/lib/payments/capabilities";
import type { Establishment } from "@prisma/client";

const est = (over: Partial<Establishment> = {}): Establishment =>
  ({
    gatewayPix: "MERCADO_PAGO",
    gatewayCredit: "MERCADO_PAGO",
    gatewayDebit: "MERCADO_PAGO",
    ...over,
  }) as Establishment;

describe("resolveGateway", () => {
  it("roteia por método (Pix/Crédito/Débito)", () => {
    const e = est({ gatewayPix: "PAGARME", gatewayCredit: "MERCADO_PAGO", gatewayDebit: "MERCADO_PAGO" });
    expect(resolveGateway(e, "PIX")).toBe("PAGARME");
    expect(resolveGateway(e, "CREDIT")).toBe("MERCADO_PAGO");
    expect(resolveGateway(e, "DEBIT")).toBe("MERCADO_PAGO");
  });
});

describe("resolveWalletGateway", () => {
  it("carteira usa o gateway PRÓPRIO, não o do crédito", () => {
    const e = est({
      gatewayCredit: "MERCADO_PAGO",
      gatewayApplePay: "PAGARME",
      gatewayGooglePay: "ASAAS",
    });
    expect(resolveWalletGateway(e, "apple_pay")).toBe("PAGARME");
    expect(resolveWalletGateway(e, "google_pay")).toBe("ASAAS");
  });

  it("débito na carteira vai pro gateway do débito da carteira (crédito segue o seu)", () => {
    const e = est({
      gatewayApplePay: "PAGBANK",
      gatewayGooglePay: "PAGBANK",
      gatewayApplePayDebit: "TUNA",
      gatewayGooglePayDebit: "TUNA",
    });
    expect(resolveWalletGateway(e, "apple_pay", "credit")).toBe("PAGBANK");
    expect(resolveWalletGateway(e, "apple_pay", "debit")).toBe("TUNA");
    expect(resolveWalletGateway(e, "google_pay", "credit")).toBe("PAGBANK");
    expect(resolveWalletGateway(e, "google_pay", "debit")).toBe("TUNA");
  });

  it("sem débito da carteira configurado → usa o da carteira (como antes)", () => {
    const e = est({ gatewayApplePay: "TUNA", gatewayApplePayDebit: null });
    expect(resolveWalletGateway(e, "apple_pay", "debit")).toBe("TUNA");
  });
});

describe("débito na carteira: só a Tuna, e desligado não cobra", () => {
  it("matriz de capacidade", () => {
    expect(gatewayImplements("TUNA", "applePayDebit")).toBe(true);
    expect(gatewayImplements("PAGBANK", "applePayDebit")).toBe(false);
    expect(gatewayImplements("PAGARME", "googlePayDebit")).toBe(false);
    expect(canCharge({ pagarmeRecipientId: null }, "applePayDebit", "")).toBe(false);
  });
});

describe("débito PagBank atrás da chave geral", () => {
  it("gatewayImplements respeita a chave", () => {
    expect(gatewayImplements("PAGBANK", "debit")).toBe(false);
    expect(gatewayImplements("PAGBANK", "debit", { pagbankDebitEnabled: true })).toBe(true);
    expect(gatewayImplements("PAGBANK", "credit")).toBe(true);
    expect(gatewayImplements("PAGARME", "debit")).toBe(true);
  });
  it("canCharge débito PagBank só com a chave ligada", () => {
    expect(canCharge({ pagarmeRecipientId: null }, "debit", "PAGBANK")).toBe(false);
    expect(canCharge({ pagarmeRecipientId: null, pagbankDebitEnabled: true }, "debit", "PAGBANK")).toBe(true);
  });
});

describe("canCharge", () => {
  const ready = { pagarmeRecipientId: "re_1", asaasWalletId: null };
  it("exige que o gateway implemente o método", () => {
    expect(canCharge(ready, "applePay", "PAGARME")).toBe(true);
    expect(canCharge(ready, "applePay", "MERCADO_PAGO")).toBe(false);
    expect(canCharge(ready, "debit", "PAGARME")).toBe(true);
  });
  it("exige o bar pronto no gateway (recebedor)", () => {
    expect(canCharge({ pagarmeRecipientId: null }, "googlePay", "PAGARME")).toBe(false);
    expect(canCharge({ pagarmeRecipientId: null }, "credit", "MERCADO_PAGO")).toBe(true);
    expect(canCharge(ready, "pix", "ASAAS")).toBe(false);
  });
  it("gateway desconhecido nunca cobra", () => {
    expect(canCharge(ready, "pix", "XYZ")).toBe(false);
  });
  it("InfinitePay: Pix + crédito na conta da plataforma, sem débito/carteira", () => {
    const noRecipient = { pagarmeRecipientId: null };
    expect(canCharge(noRecipient, "pix", "INFINITEPAY")).toBe(true);
    expect(canCharge(noRecipient, "credit", "INFINITEPAY")).toBe(true);
    expect(canCharge(noRecipient, "debit", "INFINITEPAY")).toBe(false);
    expect(canCharge(noRecipient, "googlePay", "INFINITEPAY")).toBe(false);
  });
});

describe("getProviderByName", () => {
  it("mapeia nome do enum → provider", () => {
    expect(getProviderByName("MERCADO_PAGO").name).toBe("MERCADO_PAGO");
    expect(getProviderByName("PAGARME").name).toBe("PAGARME");
    expect(getProviderByName("ASAAS").name).toBe("ASAAS");
    expect(getProviderByName("PAGBANK").name).toBe("PAGBANK");
    expect(getProviderByName("INFINITEPAY").name).toBe("INFINITEPAY");
    expect(getProviderByName("TUNA").name).toBe("TUNA");
  });
});

describe("getProvider", () => {
  it("resolve o provider pelo método configurado", () => {
    expect(getProvider(est(), "PIX").name).toBe("MERCADO_PAGO");
    expect(getProvider(est({ gatewayPix: "PAGARME" }), "PIX").name).toBe("PAGARME");
    expect(getProvider(est({ gatewayPix: "ASAAS" }), "PIX").name).toBe("ASAAS");
  });
});

describe("canCharge TUNA", () => {
  const base = { pagarmeRecipientId: null };
  it("pix pronto cobra pix, nao credito", () => {
    const e = { ...base, tuna: { pixReady: true, cardReady: false } };
    expect(canCharge(e, "pix", "TUNA")).toBe(true);
    expect(canCharge(e, "credit", "TUNA")).toBe(false);
  });
  it("sem tuna nao cobra", () => {
    expect(canCharge(base, "pix", "TUNA")).toBe(false);
  });
});
