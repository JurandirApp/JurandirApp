import { describe, it, expect } from "vitest";
import { sharePageState } from "@/lib/app/share-page";
import type { ShareView } from "@/lib/db/split";

const view = (over: { paid?: boolean; inPayment?: boolean; status?: string; paidCount?: number } = {}): ShareView => ({
  code: "BBBBBB",
  label: null,
  personIndex: 1,
  amount: 25,
  paid: over.paid ?? false,
  inPayment: over.inPayment ?? false,
  items: [],
  order: {
    code: "PED-AAAA",
    status: over.status ?? "AWAITING_PAYMENT",
    total: 100,
    paidCount: over.paidCount ?? 0,
    shareCount: 4,
    remaining: 100,
    deadline: null,
  },
  est: { name: "Bar", slug: "bar", logo: null },
  methods: { pix: true, credit: true, debit: true, googlePay: false, applePay: false },
  gateways: {} as ShareView["gateways"],
});

describe("estado da página da parte", () => {
  it("sem parte → invalid", () => expect(sharePageState(null)).toBe("invalid"));
  it("pedido saiu de aguardando com todas pagas → orderPaid", () =>
    expect(sharePageState(view({ status: "IN_PRODUCTION", paid: true, paidCount: 4 }))).toBe("orderPaid"));
  it("pedido cancelado → closed", () => expect(sharePageState(view({ status: "CANCELLED" }))).toBe("closed"));
  it("parte paga com o pedido ainda aguardando → sharePaid", () =>
    expect(sharePageState(view({ paid: true, paidCount: 2 }))).toBe("sharePaid"));
  it("alguém pagando agora → paying", () => expect(sharePageState(view({ inPayment: true }))).toBe("paying"));
  it("parte aberta → open", () => expect(sharePageState(view())).toBe("open"));
});
