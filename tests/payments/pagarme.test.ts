import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  pagarmeProvider,
  createPagarmeRecipient,
  getPagarmeKycLink,
  getPagarmeRecipient,
} from "@/lib/payments/pagarme";
import { PIX_EXPIRES_MIN } from "@/lib/domain/pricing";
import type { Establishment } from "@prisma/client";

function seq(bodies: unknown[]) {
  const fn = vi.fn();
  bodies.forEach((b) =>
    fn.mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify(b) }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

const est = { id: "est_1", pagarmeRecipientId: "rp_bar" } as unknown as Establishment;

beforeEach(() => {
  process.env.PAGARME_BASE_URL = "https://api.pagar.me/core/v5";
  process.env.PAGARME_SECRET_KEY = "sk_test";
  process.env.PAGARME_PLATFORM_RECIPIENT_ID = "rp_platform";
  vi.restoreAllMocks();
});

describe("pagarmeProvider.createPixCharge", () => {
  it("monta o split (bar + plataforma) em centavos, soma = total, e devolve o QR", async () => {
    const fn = seq([
      {
        id: "or_1",
        status: "pending",
        charges: [
          { id: "ch_1", status: "pending", last_transaction: { qr_code: "copiaecola" } },
        ],
      },
    ]);
    const r = await pagarmeProvider.createPixCharge({
      est,
      reference: "PED-1",
      total: 100,
      platformFee: 8,
      description: "Pedido PED-1",
    });
    expect(r).toEqual({
      chargeId: "ch_1",
      pixPayload: "copiaecola",
      pixQrImage: "",
      status: "pending",
    });
    const body = JSON.parse(fn.mock.calls[0][1].body as string);
    expect(body.code).toBe("PED-1");
    expect(body.items[0].amount).toBe(10000); // centavos
    const pay = body.payments[0];
    expect(pay.payment_method).toBe("pix");
    expect(pay.pix.expires_in).toBe(PIX_EXPIRES_MIN * 60);
    expect(pay.split).toEqual([
      {
        amount: 9200,
        recipient_id: "rp_bar",
        type: "flat",
        options: { charge_processing_fee: true, liable: true, charge_remainder_fee: true },
      },
      {
        amount: 800,
        recipient_id: "rp_platform",
        type: "flat",
        options: { charge_processing_fee: false, liable: false, charge_remainder_fee: false },
      },
    ]);
    // soma dos legs = total em centavos
    expect(pay.split[0].amount + pay.split[1].amount).toBe(10000);
    // Basic auth com a secret key
    expect(fn.mock.calls[0][1].headers.Authorization).toBe(
      "Basic " + Buffer.from("sk_test:").toString("base64"),
    );
  });

  it("sem recebedor da plataforma → tudo pro bar (split único)", async () => {
    process.env.PAGARME_PLATFORM_RECIPIENT_ID = "";
    const fn = seq([
      { id: "or_2", status: "pending", charges: [{ id: "ch_2", status: "pending", last_transaction: {} }] },
    ]);
    await pagarmeProvider.createPixCharge({
      est,
      reference: "PED-2",
      total: 50,
      platformFee: 4,
      description: "d",
    });
    const body = JSON.parse(fn.mock.calls[0][1].body as string);
    expect(body.payments[0].split).toHaveLength(1);
    expect(body.payments[0].split[0]).toMatchObject({ amount: 5000, recipient_id: "rp_bar" });
  });

  it("sem recebedor do estabelecimento → erro", async () => {
    // Independe do .env local: sem recebedor da plataforma também.
    vi.stubEnv("PAGARME_PLATFORM_RECIPIENT_ID", "");
    vi.stubEnv("PAGARME_PLATFORM_RECIPIENT_ID_TEST", "");
    seq([]);
    await expect(
      pagarmeProvider.createPixCharge({
        est: { id: "x", pagarmeRecipientId: null } as unknown as Establishment,
        reference: "R",
        total: 10,
        platformFee: 1,
        description: "d",
      }),
    ).rejects.toThrow(/recebedor/);
  });
});

describe("pagarmeProvider.getChargeStatus", () => {
  it("mapeia paid → paid e waiting_payment → pending", async () => {
    seq([{ status: "paid" }]);
    expect(await pagarmeProvider.getChargeStatus(est, "ch_1")).toBe("paid");
    seq([{ status: "waiting_payment" }]);
    expect(await pagarmeProvider.getChargeStatus(est, "ch_1")).toBe("pending");
  });
});

describe("pagarmeProvider.createCheckoutPreference (cartão)", () => {
  it("crédito: cria checkout hospedado com split e devolve a URL", async () => {
    const fn = seq([
      { id: "or_c", status: "pending", checkouts: [{ id: "co_1", payment_url: "https://checkout.pagar.me/xyz" }] },
    ]);
    const r = await pagarmeProvider.createCheckoutPreference!({
      est,
      reference: "PED-9",
      total: 100,
      platformFee: 8,
      items: [{ title: "Pedido PED-9", quantity: 1, unitPrice: 100 }],
      description: "Pedido PED-9",
      method: "CREDIT",
    });
    expect(r).toEqual({ preferenceId: "co_1", checkoutUrl: "https://checkout.pagar.me/xyz" });
    const body = JSON.parse(fn.mock.calls[0][1].body as string);
    expect(body.code).toBe("PED-9");
    const pay = body.payments[0];
    expect(pay.payment_method).toBe("checkout");
    expect(pay.checkout.accepted_payment_methods).toEqual(["credit_card"]);
    expect(pay.split[0].recipient_id).toBe("rp_bar");
    expect(pay.split[0].amount + pay.split[1].amount).toBe(10000);
  });

  it("débito: restringe a debit_card e não manda credit_card", async () => {
    const fn = seq([{ id: "or_d", checkouts: [{ id: "co_2", payment_url: "u" }] }]);
    await pagarmeProvider.createCheckoutPreference!({
      est,
      reference: "PED-10",
      total: 50,
      platformFee: 4,
      items: [{ title: "x", quantity: 1, unitPrice: 50 }],
      description: "x",
      method: "DEBIT",
    });
    const body = JSON.parse(fn.mock.calls[0][1].body as string);
    expect(body.payments[0].checkout.accepted_payment_methods).toEqual(["debit_card"]);
    expect(body.payments[0].checkout.credit_card).toBeUndefined();
  });
});

describe("pagarmeProvider.createCardTokenPayment (débito na conta dedicada)", () => {
  const input = (method: "credit" | "debit") => ({
    est,
    reference: "PED-D",
    total: 100,
    platformFee: 8,
    description: "Pedido PED-D",
    cardToken: "token_x",
    installments: 1,
    method,
  });
  const okOrder = { id: "or_x", status: "paid", charges: [{ id: "ch_x", status: "paid" }] };

  it("débito: sem split e Authorization com a chave da conta B", async () => {
    process.env.PAGARME_DEBIT_SECRET_KEY = "sk_test_debitoB";
    const fn = seq([okOrder]);
    await pagarmeProvider.createCardTokenPayment!(input("debit"));
    const body = JSON.parse(fn.mock.calls[0][1].body as string);
    expect(body.payments[0].payment_method).toBe("debit_card");
    expect("split" in body.payments[0]).toBe(false);
    expect(fn.mock.calls[0][1].headers.Authorization).toBe(
      "Basic " + Buffer.from("sk_test_debitoB:").toString("base64"),
    );
    delete process.env.PAGARME_DEBIT_SECRET_KEY;
  });

  it("crédito: continua com split e chave principal", async () => {
    process.env.PAGARME_DEBIT_SECRET_KEY = "sk_test_debitoB";
    const fn = seq([okOrder]);
    await pagarmeProvider.createCardTokenPayment!(input("credit"));
    const body = JSON.parse(fn.mock.calls[0][1].body as string);
    expect(body.payments[0].payment_method).toBe("credit_card");
    expect(body.payments[0].split).toHaveLength(2);
    expect(fn.mock.calls[0][1].headers.Authorization).toBe(
      "Basic " + Buffer.from("sk_test:").toString("base64"),
    );
    delete process.env.PAGARME_DEBIT_SECRET_KEY;
  });

  it("débito sem PAGARME_DEBIT_SECRET_KEY → erro claro, sem chamar a API", async () => {
    delete process.env.PAGARME_DEBIT_SECRET_KEY;
    const fn = seq([okOrder]);
    await expect(pagarmeProvider.createCardTokenPayment!(input("debit"))).rejects.toThrow(/conta de débito/);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe("pagarmeProvider.findApprovedPayment", () => {
  it("acha a cobrança paga pelo code do pedido", async () => {
    seq([{ data: [{ id: "or_1", status: "paid", charges: [{ id: "ch_9", status: "paid" }] }] }]);
    expect(await pagarmeProvider.findApprovedPayment!(est, "PED-9")).toEqual({
      paymentId: "ch_9",
      status: "paid",
    });
  });
  it("devolve null quando nenhuma cobrança pagou", async () => {
    seq([{ data: [] }]);
    expect(await pagarmeProvider.findApprovedPayment!(est, "PED-9")).toBeNull();
  });
});

describe("createPagarmeRecipient", () => {
  it("cria recebedor PF com conta bancária + register_information", async () => {
    const fn = seq([{ id: "re_new", status: "registration" }]);
    const r = await createPagarmeRecipient({
      type: "individual",
      name: "Bar do Zé",
      email: "ze@bar.com",
      document: "123.456.789-00",
      phone: "47999998888",
      bank: "341",
      branchNumber: "0001",
      accountNumber: "12345",
      accountCheckDigit: "6",
      accountType: "checking",
      city: "Itajaí",
    });
    expect(r).toEqual({ id: "re_new", status: "registration" });
    const body = JSON.parse(fn.mock.calls[0][1].body as string);
    // Identidade só em register_information (Pagar.me recusa se duplicar no topo).
    expect(body.type).toBeUndefined();
    expect(body.name).toBeUndefined();
    expect(body.document).toBeUndefined();
    expect(body.default_bank_account.bank).toBe("341");
    expect(body.default_bank_account.type).toBe("checking");
    expect(body.default_bank_account.holder_document).toBe("12345678900"); // só dígitos
    expect(body.register_information.type).toBe("individual");
    expect(body.register_information.document).toBe("12345678900");
    expect(body.register_information.address.city).toBe("Itajaí");
    expect(body.register_information.phone_numbers[0]).toEqual({
      ddd: "47",
      number: "999998888",
      type: "mobile",
    });
  });
});

describe("getPagarmeKycLink", () => {
  it("gera o link/QR do webapp hospedado do Pagar.me", async () => {
    const fn = seq([
      { url: "https://kyc.pagar.me/abc", base64: "iVBOR", expiration_date: "2026-01-01T00:00:00Z" },
    ]);
    const r = await getPagarmeKycLink("rp_new");
    expect(r).toEqual({
      url: "https://kyc.pagar.me/abc",
      base64: "iVBOR",
      expiresAt: "2026-01-01T00:00:00Z",
    });
    expect(fn.mock.calls[0][0]).toContain("/recipients/rp_new/kyc_link");
    expect(fn.mock.calls[0][1].method).toBe("POST");
  });
  it("lê o QR do campo real do Pagar.me (base64_qrcode, SVG)", async () => {
    // resposta real (2026-12-09): { url, base64_qrcode: "<base64 de um SVG>" }
    seq([{ url: "https://check-identity.baas.stone.com.br?token=t", base64_qrcode: "PD94bWwg" }]);
    const r = await getPagarmeKycLink("re_x");
    expect(r.url).toBe("https://check-identity.baas.stone.com.br?token=t");
    expect(r.base64).toBe("PD94bWwg");
  });
});

describe("getPagarmeRecipient", () => {
  it("GET /recipients/{id} → id, nome e status", async () => {
    const fn = seq([{ id: "re_abc", name: "Bar X", status: "active", document: "123" }]);
    await expect(getPagarmeRecipient("re_abc")).resolves.toEqual({
      id: "re_abc",
      name: "Bar X",
      status: "active",
    });
    expect(fn.mock.calls[0][0]).toContain("/recipients/re_abc");
  });
});

describe("pagarmeProvider.createWalletPayment (Google Pay)", () => {
  it("repassa o signed_message como STRING original (sem remontar) e merchant_identifier = conta", async () => {
    process.env.PAGARME_GOOGLE_PAY_MERCHANT_ID = "acc_conta";
    const signedMessage = '{"encryptedMessage":"EM","ephemeralPublicKey":"EPK","tag":"TG"}';
    const signedKey = '{"keyValue":"KV","keyExpiration":"123"}';
    const token = JSON.stringify({
      signature: "SIG",
      intermediateSigningKey: { signedKey, signatures: ["S1"] },
      protocolVersion: "ECv2",
      signedMessage,
    });
    const fn = seq([{ id: "or_1", status: "pending", charges: [{ id: "ch_1", status: "pending" }] }]);
    await pagarmeProvider.createWalletPayment!({
      est, reference: "PED-1", total: 10.3, platformFee: 0.3, description: "Pedido PED-1",
      walletType: "google_pay", token,
    } as never);
    const body = JSON.parse(fn.mock.calls[0][1].body);
    const gp = body.payments[0].credit_card.payload.google_pay;
    expect(gp.signed_message).toBe(signedMessage);
    expect(gp.intermediate_signing_key).toEqual({ signed_key: signedKey, signatures: ["S1"] });
    expect(gp.version).toBe("ECv2");
    expect(gp.signature).toBe("SIG");
    expect(gp.merchant_identifier).toBe("acc_conta");
    delete process.env.PAGARME_GOOGLE_PAY_MERCHANT_ID;
  });
});
