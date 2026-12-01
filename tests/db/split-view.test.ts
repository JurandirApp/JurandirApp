import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ shareFind: vi.fn(), tunaReady: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { splitShare: { findUnique: m.shareFind } } }));
vi.mock("@/lib/payments/tuna-public", () => ({
  tunaPublicReadiness: async () => () => m.tunaReady(),
}));

import { getShareView } from "@/lib/db/split";

const est = {
  name: "Bar do Zé",
  slug: "bar-do-ze",
  logoImg: null,
  gatewayPix: "TUNA",
  gatewayCredit: "TUNA",
  gatewayDebit: "TUNA",
  gatewayApplePay: "TUNA",
  gatewayGooglePay: "TUNA",
};
const order = (shares: Record<string, unknown>[]) => ({
  id: "o1",
  code: "PED-AAAA",
  status: "AWAITING_PAYMENT",
  total: 55,
  splitDeadline: new Date("2026-12-01T20:00:00Z"),
  items: [
    { name: "Chope", qty: 2, unitPrice: 10 },
    { name: "Porção", qty: 1, unitPrice: 30 },
  ],
  splitShares: shares,
  establishment: est,
});

describe("getShareView — página pública da parte", () => {
  beforeEach(() => vi.clearAllMocks());

  it("código inexistente → null", async () => {
    m.shareFind.mockResolvedValue(null);
    expect(await getShareView("ZZZZZZ")).toBeNull();
  });

  it("por item: lista nome, unidades e preço; andamento com pagas/restante", async () => {
    const shares = [
      { code: "AAAAAA", personIndex: 0, label: "Ana", amount: 44, paid: true, payingUntil: null, items: [{ itemIndex: 0, units: 1 }, { itemIndex: 1, units: 1 }] },
      { code: "BBBBBB", personIndex: 1, label: null, amount: 11, paid: false, payingUntil: null, items: [{ itemIndex: 0, units: 1 }] },
    ];
    m.shareFind.mockResolvedValue({ ...shares[1], order: order(shares) });
    const v = await getShareView("BBBBBB");
    expect(v?.amount).toBe(11);
    expect(v?.items).toEqual([{ name: "Chope", units: 1, unitPrice: 10 }]);
    expect(v?.order).toMatchObject({ code: "PED-AAAA", paidCount: 1, shareCount: 2, remaining: 11, total: 55 });
    expect(v?.est).toEqual({ name: "Bar do Zé", slug: "bar-do-ze", logo: null });
    expect(v?.paid).toBe(false);
  });

  it("em pagamento: payingUntil no futuro → inPayment true", async () => {
    const future = new Date(Date.now() + 60_000);
    const shares = [
      { code: "AAAAAA", personIndex: 0, label: null, amount: 50, paid: false, payingUntil: future, items: null },
      { code: "BBBBBB", personIndex: 1, label: null, amount: 50, paid: false, payingUntil: null, items: null },
    ];
    m.shareFind.mockResolvedValue({ ...shares[0], order: order(shares) });
    const v = await getShareView("AAAAAA");
    expect(v?.inPayment).toBe(true);
    expect(v?.items).toEqual([]);
  });

  it("não expõe dados de quem abriu nem tokens", async () => {
    const shares = [{ code: "AAAAAA", personIndex: 0, label: null, amount: 50, paid: false, payingUntil: null, items: null }];
    m.shareFind.mockResolvedValue({
      ...shares[0],
      order: { ...order(shares), customerName: "Fulano", customerPhone: "43999990000", splitOwnerTokenHash: "abc" },
    });
    const txt = JSON.stringify(await getShareView("AAAAAA"));
    expect(txt).not.toContain("Fulano");
    expect(txt).not.toContain("43999990000");
    expect(txt).not.toContain("abc");
  });
  it("itens lidos na ordem de criação (o itemIndex das partes aponta pra essa ordem)", async () => {
    m.shareFind.mockResolvedValue(null);
    await getShareView("BBBBBB");
    const include = m.shareFind.mock.calls[0][0].include.order.include;
    expect(include.items).toEqual({ orderBy: { id: "asc" } });
  });
  it("carteiras na Tuna: usa a prontidão da Tuna do bar (como a lista de bares)", async () => {
    m.tunaReady.mockReturnValue({ pixReady: true, cardReady: true });
    m.shareFind.mockResolvedValue({
      code: "BBBBBB", label: null, personIndex: 1, amount: 25, paid: false, payingUntil: null, items: null,
      order: order([{ paid: false, amount: 25 }]),
    });
    const v = await getShareView("BBBBBB");
    expect(v?.methods.googlePay).toBe(true);
    expect(v?.methods.applePay).toBe(true);
    m.tunaReady.mockReturnValue({ pixReady: false, cardReady: false });
    const off = await getShareView("BBBBBB");
    expect(off?.methods.googlePay).toBe(false);
  });
});
