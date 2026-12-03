import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  groupBy: vi.fn(), jobFindMany: vi.fn(), jobFindFirst: vi.fn(),
  printerFindMany: vi.fn(), printerFindFirst: vi.fn(), printerUpdate: vi.fn(), printerUpdateMany: vi.fn(),
  estFind: vi.fn(), estUpdate: vi.fn(), orderFindMany: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    printJob: { groupBy: m.groupBy, findMany: m.jobFindMany, findFirst: m.jobFindFirst },
    printer: { findMany: m.printerFindMany, findFirst: m.printerFindFirst, update: m.printerUpdate, updateMany: m.printerUpdateMany },
    establishment: { findUnique: m.estFind, update: m.estUpdate },
    order: { findMany: m.orderFindMany },
  },
}));

import { printStats, configurePrinter, setAutoPrint } from "@/lib/db/mcp-ops";

const RANGE = { from: new Date("2026-12-03T03:00:00Z"), to: new Date("2026-12-04T03:00:00Z") };

beforeEach(() => {
  vi.clearAllMocks();
  m.groupBy.mockResolvedValue([
    { status: "PRINTED", _count: { _all: 40 } },
    { status: "FAILED", _count: { _all: 2 } },
  ]);
  m.jobFindMany.mockResolvedValue([
    { createdAt: new Date("2026-12-03T20:00:00Z"), error: "sem papel", kind: "ORDER", orderId: "o1", printer: { name: "Cozinha" } },
  ]);
  m.jobFindFirst.mockResolvedValue(null);
  m.orderFindMany.mockResolvedValue([{ id: "o1", number: 77 }]);
  m.printerFindMany.mockResolvedValue([{ id: "p1", name: "Cozinha", connection: "NETWORK", target: "192.168.0.50", categories: ["Alimentos"], isDefault: true, fullOrder: false, active: true }]);
  m.estFind.mockResolvedValue({ printEnabled: true, printAgentToken: "SEGREDO-DO-AGENTE" });
});

describe("printStats", () => {
  it("conta por status no período, falhas com nº do pedido, tudo escopado no bar", async () => {
    const s = await printStats("e1", RANGE);
    expect(m.groupBy.mock.calls[0][0].where).toEqual({ establishmentId: "e1", createdAt: { gte: RANGE.from, lt: RANGE.to } });
    expect(s.counts).toEqual({ PRINTED: 40, FAILED: 2, PENDING: 0 });
    expect(s.failures[0]).toMatchObject({ error: "sem papel", printer: "Cozinha", orderNumber: 77 });
    expect(m.printerFindMany.mock.calls[0][0].where).toEqual({ establishmentId: "e1" });
  });
  it("erro da impressora sem IP/porta e curto", async () => {
    m.jobFindMany.mockResolvedValue([
      { createdAt: new Date(), error: "No connection could be made because the target machine actively refused it 192.168.0.50:9100 " + "x".repeat(400), kind: "ORDER", orderId: null, printer: null },
      { createdAt: new Date(), error: "falhou em [fe80::1]:9100 e impressora.local:9100", kind: "TEST", orderId: null, printer: null },
    ]);
    const s = await printStats("e1", RANGE);
    expect(s.failures[0].error).not.toContain("192.168");
    expect(s.failures[0].error!.length).toBeLessThanOrEqual(160);
    expect(s.failures[1].error).not.toMatch(/fe80|impressora\.local|9100/);
  });
  it("nunca devolve o token do agente nem o IP", async () => {
    const s = await printStats("e1", RANGE);
    expect(s.agentConfigured).toBe(true);
    expect(JSON.stringify(s)).not.toContain("SEGREDO-DO-AGENTE");
    expect(JSON.stringify(s)).not.toContain("192.168.0.50");
  });
});

describe("configurePrinter", () => {
  it("impressora de outro bar → false sem gravar", async () => {
    m.printerFindFirst.mockResolvedValue(null);
    expect(await configurePrinter("e1", "px", { active: false })).toBe(false);
    expect(m.printerFindFirst.mock.calls[0][0].where).toEqual({ id: "px", establishmentId: "e1" });
    expect(m.printerUpdate).not.toHaveBeenCalled();
  });
  it("marcar padrão desmarca as outras do bar", async () => {
    m.printerFindFirst.mockResolvedValue({ id: "p1", fullOrder: false });
    expect(await configurePrinter("e1", "p1", { isDefault: true })).toBe(true);
    expect(m.printerUpdate).toHaveBeenCalledWith({ where: { id: "p1" }, data: { isDefault: true } });
    expect(m.printerUpdateMany).toHaveBeenCalledWith({ where: { establishmentId: "e1", id: { not: "p1" } }, data: { isDefault: false } });
  });
  it("pedido completo (balcão) limpa categorias e padrão, como no painel", async () => {
    m.printerFindFirst.mockResolvedValue({ id: "p1", fullOrder: false });
    await configurePrinter("e1", "p1", { fullOrder: true, categories: ["Bebidas"], isDefault: true });
    expect(m.printerUpdate).toHaveBeenCalledWith({ where: { id: "p1" }, data: { fullOrder: true, categories: [], isDefault: false } });
    expect(m.printerUpdateMany).not.toHaveBeenCalled();
  });
});

describe("setAutoPrint", () => {
  it("liga/desliga só no bar", async () => {
    await setAutoPrint("e1", false);
    expect(m.estUpdate).toHaveBeenCalledWith({ where: { id: "e1" }, data: { printEnabled: false } });
  });
});
