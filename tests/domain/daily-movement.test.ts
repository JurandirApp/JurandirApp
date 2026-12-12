import { describe, it, expect } from "vitest";
import {
  buildDailyMovement,
  dailyMovementCsv,
  movementMethodText,
  type MovementOrderInput,
} from "@/lib/domain/daily-movement";
import { operationalToday } from "@/lib/domain/report-period";

const o = (over: Partial<MovementOrderInput>): MovementOrderInput => ({
  id: "o1",
  number: 1,
  at: new Date("2026-12-11T15:00:00Z"), // 12:00 em Brasília
  table: "Mesa 1",
  subtotal: 100,
  discount: 0,
  couponPartner: null,
  serviceFee: 10,
  platformFee: 2.2,
  total: 112.2,
  method: "PIX",
  gatewayFeePct: 0.99,
  shares: [],
  waiters: [],
  ...over,
});

describe("buildDailyMovement", () => {
  const orders: MovementOrderInput[] = [
    o({ id: "b", number: 2, at: new Date("2026-12-11T18:30:00Z"), method: "CREDIT", gatewayFeePct: 3.49, waiters: ["Bruno", "Ana", "Bruno"] }),
    o({ id: "a", number: 1 }),
    o({
      id: "c",
      number: 3,
      at: new Date("2026-12-11T20:00:00Z"),
      subtotal: 90,
      discount: 10,
      couponPartner: "Gave",
      serviceFee: 9,
      platformFee: 1.98,
      total: 100.98,
      method: null,
      gatewayFeePct: null,
      shares: [
        { amount: 50.49, method: "PIX", paid: true },
        { amount: 50.49, method: "DEBIT", paid: true },
      ],
    }),
  ];
  const m = buildDailyMovement("2026-12-11", orders);

  it("totais do dia, sem erro de centavo", () => {
    expect(m.summary).toMatchObject({
      orders: 3,
      subtotal: 290,
      discount: 10,
      serviceFee: 29,
      platformFee: 6.38,
      total: 325.38,
    });
  });

  it("por forma de pagamento soma o pago (conta dividida por parte)", () => {
    expect(m.summary.byMethod).toEqual({ PIX: 162.69, CREDIT: 112.2, DEBIT: 50.49, OTHER: 0 });
  });

  it("taxa de pagamento estimada e líquido", () => {
    // 112,20×0,99% = 1,11 · 112,20×3,49% = 3,92 · 50,49×0,99% = 0,50 · 50,49×1,99% = 1,00
    expect(m.summary.gatewayFee).toBe(6.53);
    expect(m.summary.net).toBe(312.47); // 325,38 − 6,38 − 6,53
  });

  it("cupons por parceiro", () => {
    expect(m.summary.byPartner).toEqual([{ partner: "Gave", orders: 1, discount: 10 }]);
  });

  it("pedidos em ordem de horário, garçons sem repetição e em ordem", () => {
    expect(m.rows.map((r) => r.number)).toEqual([1, 2, 3]);
    expect(m.rows[1].waiters).toEqual(["Ana", "Bruno"]);
    expect(movementMethodText(m.rows[2])).toBe("Pix + Débito (dividida)");
  });

  it("dia vazio → zerado", () => {
    const e = buildDailyMovement("2026-12-11", []);
    expect(e.summary).toMatchObject({ orders: 0, total: 0, net: 0, byPartner: [] });
  });

  it("planilha: resumo, formas, parceiros e pedidos com horário de Brasília", () => {
    const csv = dailyMovementCsv(m, "Miami Beach");
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("Movimento diário;Miami Beach;11/12/2026");
    expect(lines).toContain("Total pago pelos clientes;325,38");
    expect(lines).toContain("Líquido estimado do bar;312,47");
    expect(lines).toContain("Gave;1;10,00");
    expect(lines).toContain("12:00;#1;Mesa 1;;Pix;100,00;0,00;;10,00;112,20");
  });
});

describe("operationalToday", () => {
  it("antes da virada ainda é o dia anterior", () => {
    // 02:00Z = 23:00 de 10/12 em Brasília
    expect(operationalToday(Date.parse("2026-12-11T02:00:00Z"), 0)).toBe("2026-12-10");
    expect(operationalToday(Date.parse("2026-12-11T04:00:00Z"), 0)).toBe("2026-12-11");
    // virada às 6h: 05:00 de Brasília ainda conta como 10/12
    expect(operationalToday(Date.parse("2026-12-11T08:00:00Z"), 6)).toBe("2026-12-10");
    expect(operationalToday(Date.parse("2026-12-11T09:00:00Z"), 6)).toBe("2026-12-11");
  });
});
