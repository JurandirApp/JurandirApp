import { describe, it, expect } from "vitest";
import { monthWindow } from "@/lib/admin/overview";
import { monthOptions, shiftMonth } from "@/lib/admin/scale";

describe("monthWindow (Brasília, UTC-3)", () => {
  it("dezembro/2026 vai de 01/12 00:00 BRT até 01/01 00:00 BRT", () => {
    const w = monthWindow("2026-12")!;
    expect(w.from.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(w.to.toISOString()).toBe("2027-01-01T03:00:00.000Z");
  });
  it("pedido às 23h de 30/11 (BRT) fica em novembro", () => {
    const ts = new Date("2026-12-01T02:30:00.000Z"); // 30/11 23:30 BRT
    const nov = monthWindow("2026-11")!;
    expect(ts >= nov.from && ts < nov.to).toBe(true);
  });
  it("valor inválido devolve null", () => {
    expect(monthWindow("")).toBeNull();
    expect(monthWindow("2026-13")).toBeNull();
    expect(monthWindow("abc")).toBeNull();
  });
});

describe("shiftMonth", () => {
  it("volta e avança atravessando o ano", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
});

describe("monthOptions", () => {
  const now = new Date(2026, 11, 2).getTime(); // 02/12/2026
  it("sem pedidos antigos: 12 meses, do atual pra trás", () => {
    const m = monthOptions(now, "pt");
    expect(m).toHaveLength(12);
    expect(m[0].value).toBe("2026-12");
    expect(m[11].value).toBe("2026-01");
  });
  it("vai até o mês do primeiro pedido quando ele é mais antigo que 12 meses", () => {
    const oldest = new Date(2025, 2, 15).getTime(); // mar/2025
    const m = monthOptions(now, "pt", oldest);
    expect(m[m.length - 1].value).toBe("2025-03");
    expect(m).toHaveLength(22);
  });
});
