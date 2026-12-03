import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ orderFindFirst: vi.fn(), orderUpdateMany: vi.fn(), estFind: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    order: { findFirst: m.orderFindFirst, updateMany: m.orderUpdateMany },
    establishment: { findUnique: m.estFind },
  },
}));

import { findEstOrder, deliverEstOrder } from "@/lib/db/mcp-ops";
import { resolvePeriod } from "@/lib/mcp/period-arg";

beforeEach(() => {
  vi.clearAllMocks();
  m.orderFindFirst.mockResolvedValue(null);
  m.estFind.mockResolvedValue({ dayStartHour: 0 });
});

describe("findEstOrder", () => {
  it("número (#123 ou 123) → busca por number no bar", async () => {
    await findEstOrder("e1", "#123");
    expect(m.orderFindFirst.mock.calls[0][0].where).toEqual({ establishmentId: "e1", number: 123 });
    await findEstOrder("e1", " 45 ");
    expect(m.orderFindFirst.mock.calls[1][0].where).toEqual({ establishmentId: "e1", number: 45 });
  });
  it("código → busca por code (sem diferenciar maiúsculas) no bar", async () => {
    await findEstOrder("e1", "ab12x");
    expect(m.orderFindFirst.mock.calls[0][0].where).toEqual({
      establishmentId: "e1",
      code: { equals: "ab12x", mode: "insensitive" },
    });
  });
  it("vazio → null sem consultar", async () => {
    expect(await findEstOrder("e1", "  ")).toBeNull();
    expect(m.orderFindFirst).not.toHaveBeenCalled();
  });
});

describe("deliverEstOrder", () => {
  it("só pedido pago (em produção) do próprio bar", async () => {
    m.orderUpdateMany.mockResolvedValue({ count: 1 });
    expect(await deliverEstOrder("e1", "o1")).toBe(true);
    expect(m.orderUpdateMany).toHaveBeenCalledWith({
      where: { id: "o1", establishmentId: "e1", status: "IN_PRODUCTION" },
      data: { status: "DELIVERED" },
    });
    m.orderUpdateMany.mockResolvedValue({ count: 0 });
    expect(await deliverEstOrder("e1", "o1")).toBe(false);
  });
});

describe("resolvePeriod", () => {
  const NOW = Date.UTC(2026, 11, 3, 15, 0); // 12h em Brasília
  it("hoje usa o dayStartHour do bar", async () => {
    const r = await resolvePeriod("e1", { periodo: "hoje" }, NOW);
    expect(m.estFind).toHaveBeenCalledWith({ where: { id: "e1" }, select: { dayStartHour: true } });
    expect(r.from.toISOString()).toBe("2026-12-03T03:00:00.000Z");
    expect(r.label).toBe("hoje");
  });
  it("personalizado válido", async () => {
    const r = await resolvePeriod("e1", { periodo: "personalizado", de: "2026-11-01", ate: "2026-11-30" }, NOW);
    expect(r.from.toISOString()).toBe("2026-11-01T03:00:00.000Z");
    expect(r.to.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(r.label).toBe("01/11/2026 a 30/11/2026");
  });
  it.each([
    [{ periodo: "personalizado" }, /de.*ate/i],
    [{ periodo: "personalizado", de: "2026-11-30", ate: "2026-11-01" }, /depois/i],
    [{ periodo: "personalizado", de: "2026-13-01", ate: "2026-13-02" }, /data/i],
    [{ periodo: "personalizado", de: "2026-01-01", ate: "2026-03-01" }, /31 dias/],
  ])("inválido %j → erro claro", async (args, msg) => {
    await expect(resolvePeriod("e1", args as never, NOW)).rejects.toThrow(msg);
  });
});
