import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ find: vi.fn(), update: vi.fn(), tuna: vi.fn(), pbDebit: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { establishment: { findUnique: m.find, update: m.update } } }));
vi.mock("@/lib/db/tuna", () => ({ getEstablishmentTunaStatus: m.tuna }));
vi.mock("@/lib/db/settings", () => ({ getPagbankDebitEnabled: m.pbDebit }));

import { savePaymentRouting, getPaymentRoutingView } from "@/lib/db/payment-routing";

const EST = {
  pagarmeRecipientId: null, asaasWalletId: null, appmaxRecipientHash: null,
  gatewayPix: "MERCADO_PAGO", gatewayCredit: "MERCADO_PAGO", gatewayDebit: "MERCADO_PAGO",
  gatewayApplePay: "PAGARME", gatewayGooglePay: "PAGARME",
  gatewayApplePayDebit: null, gatewayGooglePayDebit: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  m.find.mockResolvedValue(EST);
  m.update.mockResolvedValue({});
  m.pbDebit.mockResolvedValue(false);
  m.tuna.mockResolvedValue({ visible: true, registered: true, pixReady: true, cardReady: true });
});

describe("savePaymentRouting — a separação pedida pelo dono", () => {
  it("Pix/Débito Tuna, Crédito PagBank, carteira crédito PagBank e débito Tuna", async () => {
    const eff = await savePaymentRouting("e1", {
      pix: "TUNA", debit: "TUNA", credit: "PAGBANK",
      applePay: "PAGBANK", googlePay: "PAGBANK",
      applePayDebit: "TUNA", googlePayDebit: "TUNA",
    });
    expect(m.update.mock.calls[0][0]).toEqual({
      where: { id: "e1" },
      data: {
        gatewayPix: "TUNA", gatewayCredit: "PAGBANK", gatewayDebit: "TUNA",
        gatewayApplePay: "PAGBANK", gatewayGooglePay: "PAGBANK",
        gatewayApplePayDebit: "TUNA", gatewayGooglePayDebit: "TUNA",
      },
    });
    expect(eff.applePayDebit).toBe("TUNA");
  });

  it("débito de carteira num gateway que não faz → só crédito (null)", async () => {
    await savePaymentRouting("e1", { ...EST_ROUTING, applePayDebit: "PAGBANK", googlePayDebit: "" });
    const data = m.update.mock.calls[0][0].data;
    expect(data.gatewayApplePayDebit).toBeNull();
    expect(data.gatewayGooglePayDebit).toBeNull();
  });

  it("quem não manda o débito da carteira (painel/app antigo) não apaga o salvo", async () => {
    const { applePayDebit: _a, googlePayDebit: _g, ...old } = EST_ROUTING;
    void _a; void _g;
    await savePaymentRouting("e1", old);
    expect(m.update.mock.calls[0][0].data).not.toHaveProperty("gatewayApplePayDebit");
    expect(m.update.mock.calls[0][0].data).not.toHaveProperty("gatewayGooglePayDebit");
  });

  it("Tuna sem cartão pronto não vira débito da carteira", async () => {
    m.tuna.mockResolvedValue({ visible: true, registered: true, pixReady: true, cardReady: false });
    await savePaymentRouting("e1", { ...EST_ROUTING, googlePayDebit: "TUNA" });
    expect(m.update.mock.calls[0][0].data.gatewayGooglePayDebit).toBeNull();
  });
});

describe("getPaymentRoutingView — o que a tela do app mostra", () => {
  it("valor salvo + opções por método (Tuna escondida quando não visível)", async () => {
    m.find.mockResolvedValue({ ...EST, gatewayApplePayDebit: "TUNA" });
    const v = await getPaymentRoutingView("e1");
    expect(v.routing.applePayDebit).toBe("TUNA");
    expect(v.routing.googlePayDebit).toBe("");
    // débito de carteira: "só crédito" + quem faz (Tuna).
    expect(v.options.applePayDebit.map((o) => o.gateway)).toEqual(["", "TUNA"]);
    const asaas = v.options.credit.find((o) => o.gateway === "ASAAS");
    expect(asaas).toMatchObject({ selectable: false });

    m.tuna.mockResolvedValue({ visible: false, registered: false, pixReady: false, cardReady: false });
    const v2 = await getPaymentRoutingView("e1");
    expect(v2.options.pix.some((o) => o.gateway === "TUNA")).toBe(false);
  });
});

const EST_ROUTING = {
  pix: "MERCADO_PAGO", credit: "MERCADO_PAGO", debit: "MERCADO_PAGO",
  applePay: "PAGARME", googlePay: "PAGARME", applePayDebit: "", googlePayDebit: "",
};
