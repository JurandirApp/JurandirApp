import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  shareFind: vi.fn(),
  shareUpdateMany: vi.fn(),
  shareUpdate: vi.fn(),
  diagCreate: vi.fn(),
  createPixCharge: vi.fn(),
  createCardTokenPayment: vi.fn(),
  createWalletPayment: vi.fn(),
  getChargeStatus: vi.fn(),
  reconcileOrder: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    splitShare: { findUnique: m.shareFind, updateMany: m.shareUpdateMany, update: m.shareUpdate },
    diagEvent: { create: m.diagCreate },
  },
}));
vi.mock("@/lib/payments", () => ({
  resolveGateway: () => "TUNA",
  resolveWalletGateway: () => "TUNA",
  getProviderByName: () => ({
    createPixCharge: m.createPixCharge,
    createCardTokenPayment: m.createCardTokenPayment,
    createWalletPayment: m.createWalletPayment,
    getChargeStatus: m.getChargeStatus,
  }),
}));
vi.mock("@/lib/db/payments", () => ({ reconcileOrder: m.reconcileOrder }));

import { payShareByCode, shareReference } from "@/lib/db/split";
import { TunaError } from "@/lib/payments/tuna";

const share = (over: Record<string, unknown> = {}) => ({
  id: "s2",
  code: "BBBBBB",
  personIndex: 1,
  amount: 25,
  platformFee: 1.5,
  paid: false,
  payingUntil: null,
  gatewayChargeId: null,
  pixPayload: null,
  pixQrImage: null,
  attempt: 0,
  order: { id: "o1", code: "PED-AAAA", status: "AWAITING_PAYMENT", establishment: { id: "e1" } },
  ...over,
});

describe("payShareByCode — cobrar uma parte", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.shareFind.mockResolvedValue(share());
    m.shareUpdateMany.mockResolvedValue({ count: 1 });
    m.shareUpdate.mockResolvedValue({});
  });

  it("Pix: cobra o valor e a fatia da parte com referência PED-X-P2", async () => {
    m.createPixCharge.mockResolvedValue({ chargeId: "ch1", pixPayload: "000201", pixQrImage: "img", status: "pending" });
    const r = await payShareByCode("BBBBBB", { method: "pix" });
    expect(m.createPixCharge).toHaveBeenCalledWith(expect.objectContaining({ reference: "PED-AAAA-P2", total: 25, platformFee: 1.5 }));
    expect(r).toEqual({ status: "pending", pix: { payload: "000201", qrImage: "img" } });
    expect(m.shareUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ gatewayChargeId: "ch1", provider: "TUNA", method: "PIX", pixPayload: "000201" }) }),
    );
  });

  it("Pix já gerado e ainda válido: devolve o MESMO QR sem nova cobrança", async () => {
    m.shareFind.mockResolvedValue(
      share({ gatewayChargeId: "ch1", pixPayload: "000201", pixQrImage: "img", payingUntil: new Date(Date.now() + 5 * 60_000) }),
    );
    const r = await payShareByCode("BBBBBB", { method: "pix" });
    expect(m.createPixCharge).not.toHaveBeenCalled();
    expect(r).toEqual({ status: "pending", pix: { payload: "000201", qrImage: "img" } });
  });

  it("duas tentativas ao mesmo tempo: a trava deixa só uma chegar no gateway", async () => {
    m.shareUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    m.createCardTokenPayment.mockResolvedValue({ chargeId: "c1", status: "paid" });
    const card = { method: "credit" as const, cardToken: "tok" };
    const [a, b] = await Promise.all([payShareByCode("BBBBBB", card), payShareByCode("BBBBBB", card)]);
    expect(m.createCardTokenPayment).toHaveBeenCalledTimes(1);
    expect([a.error, b.error]).toContain("inPayment");
  });

  it("cartão aprovado: grava a cobrança e confirma o pedido (reconcileOrder)", async () => {
    m.createCardTokenPayment.mockResolvedValue({ chargeId: "c1", status: "paid" });
    const r = await payShareByCode("BBBBBB", { method: "credit", cardToken: "tok", installments: 1 });
    expect(r.status).toBe("paid");
    expect(m.createCardTokenPayment).toHaveBeenCalledWith(expect.objectContaining({ reference: "PED-AAAA-P2", total: 25, platformFee: 1.5, method: "credit" }));
    expect(m.reconcileOrder).toHaveBeenCalledWith("o1");
  });

  it("cartão recusado (4xx da Tuna): libera a parte e registra o motivo", async () => {
    m.createCardTokenPayment.mockRejectedValue(new TunaError(400, null, JSON.stringify({ title: "validation" })));
    const r = await payShareByCode("BBBBBB", { method: "debit", cardToken: "tok" });
    expect(r.status).toBe("failed");
    expect(m.shareUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { payingUntil: null } }));
    expect(m.diagCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ ev: "pay_fail" }) }));
  });

  it("falha incerta (5xx/rede): fica pending e a trava continua", async () => {
    m.createCardTokenPayment.mockRejectedValue(new TunaError(503, null, ""));
    const r = await payShareByCode("BBBBBB", { method: "credit", cardToken: "tok" });
    expect(r.status).toBe("pending");
    expect(m.shareUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ data: { payingUntil: null } }));
  });

  it("débito com confirmação do banco (3DS): devolve o desafio e pending", async () => {
    const challenge = { url: "https://acs", token: "jwt" };
    m.createCardTokenPayment.mockResolvedValue({ chargeId: "c1", status: "pending", challenge });
    const r = await payShareByCode("BBBBBB", { method: "debit", cardToken: "tok" });
    expect(r).toMatchObject({ status: "pending", challenge });
  });

  it("carteira: cobra pelo gateway da carteira com funding", async () => {
    m.createWalletPayment.mockResolvedValue({ chargeId: "w1", status: "paid" });
    const r = await payShareByCode("BBBBBB", { method: "google_pay", token: "gp", funding: "debit" });
    expect(r.status).toBe("paid");
    expect(m.createWalletPayment).toHaveBeenCalledWith(expect.objectContaining({ walletType: "google_pay", funding: "debit", total: 25 }));
  });

  it("parte já paga → alreadyPaid, nada cobrado", async () => {
    m.shareFind.mockResolvedValue(share({ paid: true }));
    const r = await payShareByCode("BBBBBB", { method: "credit", cardToken: "tok" });
    expect(r.error).toBe("alreadyPaid");
    expect(m.createCardTokenPayment).not.toHaveBeenCalled();
  });

  it("pedido que não aguarda mais pagamento → closed; código inexistente → notFound", async () => {
    m.shareFind.mockResolvedValueOnce(share({ order: { id: "o1", code: "PED-AAAA", status: "CANCELLED", establishment: {} } }));
    expect((await payShareByCode("BBBBBB", { method: "pix" })).error).toBe("closed");
    m.shareFind.mockResolvedValueOnce(null);
    expect((await payShareByCode("ZZZZZZ", { method: "pix" })).error).toBe("notFound");
  });

  // Revisão final: parte que JÁ teve uma tentativa de cobrança.
  it("tentativa anterior ainda em andamento (3DS demorado): não cobra de novo → inPayment", async () => {
    m.shareFind.mockResolvedValue(share({ gatewayChargeId: "c-old", provider: "TUNA", method: "DEBIT" }));
    m.getChargeStatus.mockResolvedValue("pending");
    const r = await payShareByCode("BBBBBB", { method: "credit", cardToken: "tok" });
    expect(r.error).toBe("inPayment");
    expect(m.createCardTokenPayment).not.toHaveBeenCalled();
  });

  it("tentativa anterior já paga: confirma (reconcileOrder) e não cobra de novo", async () => {
    m.shareFind.mockResolvedValue(share({ gatewayChargeId: "c-old", provider: "TUNA", method: "CREDIT" }));
    m.getChargeStatus.mockResolvedValue("paid");
    const r = await payShareByCode("BBBBBB", { method: "credit", cardToken: "tok" });
    expect(r.error).toBe("alreadyPaid");
    expect(m.reconcileOrder).toHaveBeenCalledWith("o1");
    expect(m.createCardTokenPayment).not.toHaveBeenCalled();
  });

  it("tentativa anterior falhou/venceu (ex.: Pix vencido → cartão): cobra com referência NOVA", async () => {
    m.shareFind.mockResolvedValue(share({ gatewayChargeId: "pix-old", provider: "TUNA", method: "PIX", pixPayload: "x", payingUntil: null, attempt: 1 }));
    m.getChargeStatus.mockResolvedValue("failed");
    m.createCardTokenPayment.mockResolvedValue({ chargeId: "c2", status: "paid" });
    await payShareByCode("BBBBBB", { method: "credit", cardToken: "tok" });
    const ref = m.createCardTokenPayment.mock.calls[0][0].reference as string;
    expect(ref).toBe("PED-AAAA-P2-R1");
  });

  // Etapa 2 / Task 1: tentativas numeradas.
  it("referência: tentativa 0 = PED-X-P2; tentativa 2 = PED-X-P2-R2", () => {
    expect(shareReference("PED-AAAA", 1, 0)).toBe("PED-AAAA-P2");
    expect(shareReference("PED-AAAA", 1, 2)).toBe("PED-AAAA-P2-R2");
  });

  it("retry after failed charge: trava antiga não impede, cobra com -R1 e reivindica pela tentativa", async () => {
    m.shareFind.mockResolvedValue(
      share({ gatewayChargeId: "c-old", provider: "TUNA", method: "DEBIT", attempt: 1, payingUntil: new Date(Date.now() + 8 * 60_000) }),
    );
    m.getChargeStatus.mockResolvedValue("failed");
    m.createCardTokenPayment.mockResolvedValue({ chargeId: "c2", status: "paid" });
    const r = await payShareByCode("BBBBBB", { method: "debit", cardToken: "tok" });
    expect(r.status).toBe("paid");
    expect(m.createCardTokenPayment.mock.calls[0][0].reference).toBe("PED-AAAA-P2-R1");
    const claim = m.shareUpdateMany.mock.calls[0][0];
    expect(claim.where).toMatchObject({ id: "s2", paid: false, attempt: 1 });
    expect(claim.where.OR).toBeUndefined();
    expect(claim.data).toMatchObject({ attempt: 2 });
  });

  it("primeira cobrança: reivindica com trava livre E tentativa 0 → 1", async () => {
    m.createPixCharge.mockResolvedValue({ chargeId: "ch1", pixPayload: "p", pixQrImage: "i", status: "pending" });
    await payShareByCode("BBBBBB", { method: "pix" });
    const claim = m.shareUpdateMany.mock.calls[0][0];
    expect(claim.where).toMatchObject({ attempt: 0 });
    expect(claim.where.OR).toBeDefined();
    expect(claim.data).toMatchObject({ attempt: 1 });
  });
});
