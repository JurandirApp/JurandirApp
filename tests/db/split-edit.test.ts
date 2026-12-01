import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash } from "node:crypto";

const m = vi.hoisted(() => ({
  orderFind: vi.fn(),
  shareDeleteMany: vi.fn(),
  shareUpdate: vi.fn(),
  shareCreate: vi.fn(),
  shareFindMany: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => {
  const prisma = {
    order: { findUnique: m.orderFind },
    splitShare: { deleteMany: m.shareDeleteMany, update: m.shareUpdate, create: m.shareCreate, findMany: m.shareFindMany },
    $transaction: m.transaction,
  };
  return { prisma };
});
vi.mock("@/lib/payments", () => ({ resolveGateway: vi.fn(), resolveWalletGateway: vi.fn(), getProviderByName: vi.fn() }));
vi.mock("@/lib/db/payments", () => ({ reconcileOrder: vi.fn() }));

import { editSplitShares } from "@/lib/db/split";

const TOKEN = "owner-token-123";
const hash = createHash("sha256").update(TOKEN).digest("hex");
const shares = (over: Record<string, unknown>[] = [{}, {}]) =>
  over.map((o, i) => ({ id: `s${i}`, personIndex: i, code: `CODE${i}A`, paid: false, gatewayChargeId: null, payingUntil: null, ...o }));
const order = (over: Record<string, unknown> = {}) => ({
  id: "o1",
  status: "AWAITING_PAYMENT",
  total: 100,
  subtotal: 100,
  platformFee: 8,
  splitMode: "AMOUNTS",
  splitOwnerTokenHash: hash,
  items: [{ qty: 1, unitPrice: 100 }],
  splitShares: shares(),
  ...over,
});

describe("editSplitShares — quem abriu edita os valores", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.orderFind.mockResolvedValue(order());
    m.shareFindMany.mockResolvedValue([]);
    m.transaction.mockImplementation(async (ops: unknown) => (Array.isArray(ops) ? Promise.all(ops) : ops));
  });

  it("token errado → forbidden, nada alterado", async () => {
    expect(await editSplitShares("o1", "outro", [{ amount: 50 }, { amount: 50 }])).toEqual({ ok: false, error: "forbidden" });
    expect(m.shareUpdate).not.toHaveBeenCalled();
  });

  it("alguma parte já paga ou em pagamento → started", async () => {
    m.orderFind.mockResolvedValue(order({ splitShares: shares([{ paid: true }, {}]) }));
    expect(await editSplitShares("o1", TOKEN, [{ amount: 50 }, { amount: 50 }])).toEqual({ ok: false, error: "started" });
    m.orderFind.mockResolvedValue(order({ splitShares: shares([{}, { payingUntil: new Date(Date.now() + 60_000) }]) }));
    expect(await editSplitShares("o1", TOKEN, [{ amount: 50 }, { amount: 50 }])).toEqual({ ok: false, error: "started" });
  });

  it("valores válidos: atualiza as partes e recalcula a fatia da taxa, mantendo os códigos", async () => {
    const r = await editSplitShares("o1", TOKEN, [{ amount: 70, label: "Ana" }, { amount: 30 }]);
    expect(r).toEqual({ ok: true });
    const updates = m.shareUpdate.mock.calls.map((c) => c[0]);
    expect(updates).toEqual([
      expect.objectContaining({ where: { id: "s0" }, data: expect.objectContaining({ amount: 70, platformFee: 5.6, label: "Ana" }) }),
      expect.objectContaining({ where: { id: "s1" }, data: expect.objectContaining({ amount: 30, platformFee: 2.4, label: null }) }),
    ]);
  });

  it("mais partes que antes: cria as novas com código novo", async () => {
    const r = await editSplitShares("o1", TOKEN, [{ amount: 40 }, { amount: 30 }, { amount: 30 }]);
    expect(r).toEqual({ ok: true });
    expect(m.shareCreate).toHaveBeenCalledTimes(1);
    const created = m.shareCreate.mock.calls[0][0].data;
    expect(created).toMatchObject({ orderId: "o1", personIndex: 2, amount: 30 });
    expect(created.code).toMatch(/^[A-Z2-9]{6}$/);
  });

  it("soma errada → sum, nada alterado", async () => {
    expect(await editSplitShares("o1", TOKEN, [{ amount: 60 }, { amount: 30 }])).toEqual({ ok: false, error: "sum" });
    expect(m.shareUpdate).not.toHaveBeenCalled();
  });

  it("pedido que não aguarda pagamento → started", async () => {
    m.orderFind.mockResolvedValue(order({ status: "IN_PRODUCTION" }));
    expect(await editSplitShares("o1", TOKEN, [{ amount: 50 }, { amount: 50 }])).toEqual({ ok: false, error: "started" });
  });
  it("itens lidos na ordem de criação (por item usa o itemIndex)", async () => {
    await editSplitShares("o1", TOKEN, [{ amount: 50 }, { amount: 50 }]);
    expect(m.orderFind.mock.calls[0][0].include.items).toEqual({ orderBy: { id: "asc" } });
  });
});
