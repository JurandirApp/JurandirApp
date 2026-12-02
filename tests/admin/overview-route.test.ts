import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  authAdmin: vi.fn(),
  getAdminEstablishments: vi.fn(),
  listAllOrders: vi.fn(),
}));

vi.mock("@/lib/auth/bearer", () => ({ authAdmin: m.authAdmin }));
vi.mock("@/lib/db/admin", () => ({
  getAdminEstablishments: m.getAdminEstablishments,
  listAllOrders: m.listAllOrders,
}));

import { GET } from "@/app/api/public/admin/overview/route";

const order = (iso: string, total: number) => ({
  code: "A1",
  establishmentId: "e1",
  status: "DELIVERED",
  total,
  platformFee: total / 10,
  payment: { method: "PIX", cardMask: null },
  splitShares: [],
  items: [],
  createdAt: new Date(iso),
});

const get = (q = "") =>
  GET(new Request(`https://jurandir.app.br/api/public/admin/overview${q}`, {
    headers: { authorization: "Bearer x" },
  }));

beforeEach(() => {
  m.authAdmin.mockResolvedValue({ role: "ADMIN" });
  m.getAdminEstablishments.mockResolvedValue([
    { id: "e1", name: "Bar", owner: "", type: "Bar", city: "SP", plan: "B",
      platformFeePct: 8, users: [], status: "ACTIVE", waiterModuleEnabled: false },
  ]);
  m.listAllOrders.mockResolvedValue([
    order("2026-12-01T15:00:00.000Z", 100), // dez
    order("2026-11-20T15:00:00.000Z", 40), // nov
    order("2026-12-01T02:00:00.000Z", 7), // 30/11 23h BRT → nov
  ]);
});

describe("GET /api/public/admin/overview", () => {
  it("sem month: soma tudo (compatível com app antigo)", async () => {
    const d = await (await get()).json();
    expect(d.totals.gmv).toBe(147);
    expect(d.totals.orders).toBe(3);
  });
  it("month=2026-11: só novembro no horário de Brasília", async () => {
    const d = await (await get("?month=2026-11")).json();
    expect(d.totals.gmv).toBe(47);
    expect(d.establishments[0].gmv).toBe(47);
    expect(d.byPayment.pix).toBe(47);
  });
  it("month inválido: ignora o filtro", async () => {
    const d = await (await get("?month=xx")).json();
    expect(d.totals.gmv).toBe(147);
  });
  it("devolve o primeiro mês com pedido (pra montar o seletor)", async () => {
    const d = await (await get()).json();
    expect(d.firstMonth).toBe("2026-11");
  });
});
