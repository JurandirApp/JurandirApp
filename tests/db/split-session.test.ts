import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  shareFind: vi.fn(),
  getChargeStatus: vi.fn(),
  reconcileOrder: vi.fn(),
  createTunaSession: vi.fn(),
  cardsEnabled: vi.fn(),
  gateway: vi.fn(),
  getShareView: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: { splitShare: { findUnique: m.shareFind } },
}));
vi.mock("@/lib/payments", () => ({
  resolveGateway: (_est: unknown, method: string) => m.gateway(method),
  resolveWalletGateway: () => "TUNA",
  getProviderByName: () => ({ getChargeStatus: m.getChargeStatus }),
}));
vi.mock("@/lib/db/payments", () => ({ reconcileOrder: m.reconcileOrder }));
vi.mock("@/lib/db/settings", () => ({ getTunaCardsEnabled: m.cardsEnabled }));
vi.mock("@/lib/payments/tuna", async (orig) => {
  const real = await orig<typeof import("@/lib/payments/tuna")>();
  return {
    ...real,
    ensureTunaMode: async () => "PRODUCTION",
    tunaTokenUrl: () => "https://token",
    createTunaSession: m.createTunaSession,
  };
});

import { openShareCardSession, shareChargeStatus, refreshShareView } from "@/lib/db/split";

const share = (over: Record<string, unknown> = {}) => ({
  id: "s2",
  code: "BBBBBB",
  personIndex: 1,
  amount: 25,
  paid: false,
  payingUntil: null,
  gatewayChargeId: null,
  provider: null,
  method: null,
  attempt: 0,
  orderId: "o1",
  order: { id: "o1", code: "PED-AAAA", status: "AWAITING_PAYMENT", establishment: { id: "e1" } },
  ...over,
});

describe("openShareCardSession — sessão Tuna da parte", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.shareFind.mockResolvedValue(share());
    m.cardsEnabled.mockResolvedValue(true);
    m.gateway.mockReturnValue("TUNA");
    m.createTunaSession.mockResolvedValue("sess");
  });

  it("1ª tentativa: customer = referência PED-AAAA-P2", async () => {
    const r = await openShareCardSession("BBBBBB", "credit");
    expect(r).toEqual({ ok: true, sessionId: "sess", tokenUrl: "https://token" });
    expect(m.createTunaSession).toHaveBeenCalledWith({ id: "PED-AAAA-P2", email: "pedido-ped-aaaa-p2@jurandir.app.br" });
  });

  it("abre sessão com o customer da PRÓXIMA cobrança (tentativa 1 → PED-AAAA-P2-R1)", async () => {
    m.shareFind.mockResolvedValue(share({ attempt: 1, gatewayChargeId: "c-old", provider: "TUNA", method: "CREDIT" }));
    m.getChargeStatus.mockResolvedValue("failed");
    const r = await openShareCardSession("BBBBBB", "credit");
    expect(r).toEqual({ ok: true, sessionId: "sess", tokenUrl: "https://token" });
    expect(m.createTunaSession).toHaveBeenCalledWith({ id: "PED-AAAA-P2-R1", email: "pedido-ped-aaaa-p2-r1@jurandir.app.br" });
  });

  it("cobrança anterior em andamento → inPayment, sem sessão", async () => {
    m.shareFind.mockResolvedValue(share({ attempt: 1, gatewayChargeId: "c-old", provider: "TUNA", method: "DEBIT" }));
    m.getChargeStatus.mockResolvedValue("pending");
    expect(await openShareCardSession("BBBBBB", "debit")).toEqual({ ok: false, error: "inPayment" });
    expect(m.createTunaSession).not.toHaveBeenCalled();
  });

  it("anterior paga no gateway → confirma e alreadyPaid", async () => {
    m.shareFind.mockResolvedValue(share({ attempt: 1, gatewayChargeId: "c-old", provider: "TUNA", method: "CREDIT" }));
    m.getChargeStatus.mockResolvedValue("paid");
    expect(await openShareCardSession("BBBBBB", "credit")).toEqual({ ok: false, error: "alreadyPaid" });
    expect(m.reconcileOrder).toHaveBeenCalledWith("o1");
  });

  it("parte paga → alreadyPaid; pedido cancelado → closed; código inexistente → notFound", async () => {
    m.shareFind.mockResolvedValueOnce(share({ paid: true }));
    expect(await openShareCardSession("BBBBBB", "credit")).toEqual({ ok: false, error: "alreadyPaid" });
    m.shareFind.mockResolvedValueOnce(share({ order: { id: "o1", code: "PED-AAAA", status: "CANCELLED", establishment: {} } }));
    expect(await openShareCardSession("BBBBBB", "credit")).toEqual({ ok: false, error: "closed" });
    m.shareFind.mockResolvedValueOnce(null);
    expect(await openShareCardSession("ZZZZZZ", "credit")).toEqual({ ok: false, error: "notFound" });
  });

  it("crédito do bar fora da Tuna → notTuna; chave dos cartões desligada → cardsDisabled", async () => {
    m.gateway.mockReturnValueOnce("MERCADOPAGO");
    expect(await openShareCardSession("BBBBBB", "credit")).toEqual({ ok: false, error: "notTuna" });
    m.cardsEnabled.mockResolvedValueOnce(false);
    expect(await openShareCardSession("BBBBBB", "credit")).toEqual({ ok: false, error: "cardsDisabled" });
    expect(m.createTunaSession).not.toHaveBeenCalled();
  });

  it("trava viva sem cobrança anterior (outro celular cobrando) → inPayment", async () => {
    m.shareFind.mockResolvedValue(share({ payingUntil: new Date(Date.now() + 60_000) }));
    expect(await openShareCardSession("BBBBBB", "credit")).toEqual({ ok: false, error: "inPayment" });
  });
});

describe("shareChargeStatus — desfecho (3DS) da parte", () => {
  beforeEach(() => vi.clearAllMocks());

  it("parte paga → paid; sem cobrança → pending", async () => {
    m.shareFind.mockResolvedValueOnce(share({ paid: true }));
    expect(await shareChargeStatus("BBBBBB")).toBe("paid");
    m.shareFind.mockResolvedValueOnce(share());
    expect(await shareChargeStatus("BBBBBB")).toBe("pending");
  });

  it("pago no gateway → reconcileOrder e 'paid'; erro do gateway → 'pending'; recusado → 'failed'", async () => {
    m.shareFind.mockResolvedValue(share({ gatewayChargeId: "c1", provider: "TUNA", method: "DEBIT", attempt: 1 }));
    m.getChargeStatus.mockResolvedValueOnce("paid");
    expect(await shareChargeStatus("BBBBBB")).toBe("paid");
    expect(m.reconcileOrder).toHaveBeenCalledWith("o1");
    expect(m.getChargeStatus.mock.calls[0][2]).toEqual({ debit: true });
    m.getChargeStatus.mockRejectedValueOnce(new Error("rede"));
    expect(await shareChargeStatus("BBBBBB")).toBe("pending");
    m.getChargeStatus.mockResolvedValueOnce("failed");
    expect(await shareChargeStatus("BBBBBB")).toBe("failed");
  });
});

describe("refreshShareView — reconcilia antes de mostrar", () => {
  beforeEach(() => vi.clearAllMocks());

  it("parte com cobrança aberta reconcilia; parte sem cobrança não chama reconcileOrder", async () => {
    m.shareFind.mockResolvedValueOnce(share({ gatewayChargeId: "c1" })).mockResolvedValueOnce(null);
    await refreshShareView("BBBBBB");
    expect(m.reconcileOrder).toHaveBeenCalledWith("o1");
    vi.clearAllMocks();
    m.shareFind.mockResolvedValueOnce(share()).mockResolvedValueOnce(null);
    await refreshShareView("BBBBBB");
    expect(m.reconcileOrder).not.toHaveBeenCalled();
  });
});
