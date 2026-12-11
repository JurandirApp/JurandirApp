import { describe, it, expect } from "vitest";
import { buildWaiterReport, type WaiterDelivery } from "@/lib/domain/waiter-report";

const d = (waiterId: string, orderId: string, table: string, value: number): WaiterDelivery => ({
  waiterId,
  waiterName: waiterId === "w1" ? "Ana" : "Bruno",
  orderId,
  table,
  value,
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
    expect(r.totals).toEqual({ tables: 2, orders: 3, value: 115.3 });
  });

  it("por garçom: pedido dividido conta pra cada um; ordenado por valor", () => {
    const r = buildWaiterReport(rows);
    expect(r.byWaiter).toEqual([
      { id: "w1", name: "Ana", tables: 1, orders: 2, value: 60.1 },
      { id: "w2", name: "Bruno", tables: 2, orders: 2, value: 55.2 },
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
    expect(r.totals).toEqual({ tables: 2, orders: 2, value: 55.2 });
    expect(r.byWaiter.map((w) => w.id)).toEqual(["w2"]);
    expect(r.byTable.map((t) => [t.label, t.value])).toEqual([
      ["Mesa 5", 50],
      ["Mesa 2", 5.2],
    ]);
  });

  it("sem entregas → tudo zerado", () => {
    expect(buildWaiterReport([])).toEqual({
      totals: { tables: 0, orders: 0, value: 0 },
      byWaiter: [],
      byTable: [],
    });
  });
});
