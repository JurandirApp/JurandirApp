import { describe, it, expect } from "vitest";
import { buildWaiterReport, waiterReportCsv, type WaiterDelivery } from "@/lib/domain/waiter-report";
import { periodFileTag, periodFromQuery, periodLabelPt, periodToQuery } from "@/lib/domain/report-period";

const d = (waiterId: string, orderId: string, table: string, value: number): WaiterDelivery => ({
  waiterId,
  waiterName: waiterId === "w1" ? "Ana" : "Bruno",
  orderId,
  table,
  value,
  serviceFee: Math.round(value * 10) / 100, // 10% do que entregou
});

const rows: WaiterDelivery[] = [
  d("w1", "o1", "Mesa 2", 30), // Ana: pedido 1, dois itens
  d("w1", "o1", "Mesa 2", 10.1),
  d("w1", "o2", "Mesa 02", 20), // mesma mesa grafada diferente
  d("w2", "o3", "Mesa 5", 50),
  d("w2", "o1", "Mesa 2", 5.2), // Bruno levou parte do pedido 1
];

describe("buildWaiterReport", () => {
  it("totais: mesas e pedidos distintos, valor somado sem erro de centavo", () => {
    const r = buildWaiterReport(rows);
    expect(r.totals).toEqual({ tables: 2, orders: 3, value: 115.3, serviceFee: 11.53 });
  });

  it("por garçom: pedido dividido conta pra cada um; ordenado por valor", () => {
    const r = buildWaiterReport(rows);
    expect(r.byWaiter).toEqual([
      { id: "w1", name: "Ana", tables: 1, orders: 2, value: 60.1, serviceFee: 6.01 },
      { id: "w2", name: "Bruno", tables: 2, orders: 2, value: 55.2, serviceFee: 5.52 },
    ]);
  });

  it("por mesa: 'Mesa 2' e 'Mesa 02' são a mesma mesa, com os garçons que atenderam", () => {
    const r = buildWaiterReport(rows);
    expect(r.byTable).toEqual([
      { label: "Mesa 2", orders: 2, value: 65.3, waiters: ["Ana", "Bruno"] },
      { label: "Mesa 5", orders: 1, value: 50, waiters: ["Bruno"] },
    ]);
  });

  it("filtro por garçom vale pros totais e pras mesas", () => {
    const r = buildWaiterReport(rows, "w2");
    expect(r.totals).toEqual({ tables: 2, orders: 2, value: 55.2, serviceFee: 5.52 });
    expect(r.byWaiter.map((w) => w.id)).toEqual(["w2"]);
    expect(r.byTable.map((t) => [t.label, t.value])).toEqual([
      ["Mesa 5", 50],
      ["Mesa 2", 5.2],
    ]);
  });

  it("sem entregas → tudo zerado", () => {
    expect(buildWaiterReport([])).toEqual({
      totals: { tables: 0, orders: 0, value: 0, serviceFee: 0 },
      byWaiter: [],
      byTable: [],
    });
  });
});

describe("waiterReportCsv", () => {
  it("uma linha por garçom com os 10%, linha de total geral e resumo por mesa", () => {
    const csv = waiterReportCsv(buildWaiterReport(rows), "Hoje");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("Relatório dos garçons;Hoje");
    expect(lines[2]).toBe("Garçom;Mesas atendidas;Pedidos entregues;Total vendido;Total dos 10%");
    expect(lines[3]).toBe("Ana;1;2;60,10;6,01");
    expect(lines[4]).toBe("Bruno;2;2;55,20;5,52");
    expect(lines[5]).toBe("TOTAL GERAL;2;3;115,30;11,53");
    expect(lines[8]).toBe("Mesa 2;2;65,30;Ana, Bruno");
  });
});

describe("report-period", () => {
  const q = (s: string) => {
    const u = new URLSearchParams(s);
    return periodFromQuery((k) => u.get(k));
  };
  it("ida e volta pela URL", () => {
    for (const p of [{ kind: "hoje" }, { kind: "ontem" }, { kind: "d7" }, { kind: "custom", from: "2026-12-01", to: "2026-12-07" }] as const) {
      expect(q(periodToQuery(p))).toEqual(p);
    }
  });
  it("inválido ou ausente → hoje", () => {
    expect(q("")).toEqual({ kind: "hoje" });
    expect(q("periodo=xyz")).toEqual({ kind: "hoje" });
    expect(q("de=2026-12-07&ate=2026-12-01")).toEqual({ kind: "hoje" });
    expect(q("de=ontem&ate=hoje")).toEqual({ kind: "hoje" });
  });
  it("rótulo e nome de arquivo", () => {
    expect(periodLabelPt({ kind: "custom", from: "2026-12-01", to: "2026-12-07" })).toBe("01/12/2026 a 07/12/2026");
    expect(periodLabelPt({ kind: "custom", from: "2026-12-01", to: "2026-12-01" })).toBe("01/12/2026");
    expect(periodLabelPt({ kind: "d7" })).toBe("Últimos 7 dias");
    expect(periodFileTag({ kind: "custom", from: "2026-12-01", to: "2026-12-07" })).toBe("2026-12-01-a-2026-12-07");
  });
});
