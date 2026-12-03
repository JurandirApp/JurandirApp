import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ getSession: vi.fn(), estFind: vi.fn(), orderFind: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSession: m.getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: { establishment: { findUnique: m.estFind }, order: { findMany: m.orderFind } },
}));

import { listAuditOrdersAction } from "@/lib/actions/panel";
import { AUDIT_MAX } from "@/lib/db/panel";

const order = (n: number) => ({
  id: `o${n}`, number: n, code: `PED-${n}`, status: "DELIVERED", total: 10, createdAt: new Date("2026-11-20T15:00:00Z"),
  table: "Mesa 1", items: [], payment: { method: "PIX" }, splitShares: [], events: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  m.getSession.mockResolvedValue({ role: "ESTABLISHMENT", establishmentId: "e1" });
  m.estFind.mockResolvedValue({ dayStartHour: 0 });
  m.orderFind.mockResolvedValue([order(1), order(2)]);
});

describe("listAuditOrdersAction", () => {
  it("sem datas → histórico inteiro do bar, só pedidos pagos", async () => {
    const r = await listAuditOrdersAction("", "");
    const where = m.orderFind.mock.calls[0][0].where;
    expect(where).toEqual({ establishmentId: "e1", status: { not: "AWAITING_PAYMENT" } });
    expect(r.orders).toHaveLength(2);
    expect(r.capped).toBe(false);
  });
  it("com datas → período pelo dia operacional do bar", async () => {
    await listAuditOrdersAction("2026-11-25", "2026-11-26");
    const where = m.orderFind.mock.calls[0][0].where;
    expect(where.createdAt.gte.toISOString()).toBe("2026-11-25T03:00:00.000Z");
    expect(where.createdAt.lt.toISOString()).toBe("2026-11-27T03:00:00.000Z");
  });
  it("só 'de' ou só 'até' também filtra", async () => {
    await listAuditOrdersAction("2026-11-25", "");
    expect(m.orderFind.mock.calls[0][0].where.createdAt).toEqual({ gte: new Date("2026-11-25T03:00:00.000Z") });
    await listAuditOrdersAction("", "2026-11-26");
    expect(m.orderFind.mock.calls[1][0].where.createdAt).toEqual({ lt: new Date("2026-11-27T03:00:00.000Z") });
  });
  it("data malformada é ignorada (não quebra)", async () => {
    await listAuditOrdersAction("lixo", "2026-13-99");
    expect(m.orderFind.mock.calls[0][0].where.createdAt).toBeUndefined();
  });
  it("limite: avisa quando há mais pedidos que o teto", async () => {
    m.orderFind.mockResolvedValue(Array.from({ length: AUDIT_MAX + 1 }, (_, i) => order(i)));
    const r = await listAuditOrdersAction("", "");
    expect(m.orderFind.mock.calls[0][0].take).toBe(AUDIT_MAX + 1);
    expect(r.orders).toHaveLength(AUDIT_MAX);
    expect(r.capped).toBe(true);
  });
  it("sem sessão de estabelecimento → erro", async () => {
    m.getSession.mockResolvedValue(null);
    await expect(listAuditOrdersAction("", "")).rejects.toThrow();
  });
});
