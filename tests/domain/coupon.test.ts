import { describe, it, expect } from "vitest";
import {
  couponDiscount,
  makeCouponCode,
  normalizeCouponCode,
  parseCouponPct,
  partnerPrefix,
  totalsWithCoupon,
} from "@/lib/domain/coupon";
import { computeTotals } from "@/lib/domain/pricing";

describe("cupom de parceiro", () => {
  it("normaliza o que o cliente digita", () => {
    expect(normalizeCouponCode(" gave-7k3q x2 ")).toBe("GAVE7K3QX2");
    expect(normalizeCouponCode("Gavê")).toBe("GAVE");
  });

  it("código = prefixo do parceiro + 6 caracteres sem ambíguos", () => {
    expect(partnerPrefix("Gavê Turismo")).toBe("GAVE");
    expect(partnerPrefix("!!!")).toBe("CUPO");
    const code = makeCouponCode("Gave", () => 0.5);
    expect(code).toMatch(/^GAVE[A-Z2-9]{6}$/);
    expect(code.slice(4)).not.toMatch(/[01OIL]/);
  });

  it("% aceito entre 1 e 50", () => {
    expect(parseCouponPct("10")).toBe(10);
    expect(parseCouponPct("12,5")).toBe(12.5);
    expect(parseCouponPct(0)).toBeNull();
    expect(parseCouponPct(51)).toBeNull();
    expect(parseCouponPct("abc")).toBeNull();
  });

  it("desconto só no consumo; taxas sobre o valor com desconto", () => {
    expect(couponDiscount(250, 10)).toBe(25);
    expect(couponDiscount(33.33, 10)).toBe(3.33);
    const r = totalsWithCoupon(250, 10, 2, 10);
    expect(r.discount).toBe(25);
    expect(r.net).toBe(225);
    expect(r).toMatchObject(computeTotals(225, 2, 10)); // 10% = 22,50; Jurandir 2% de 247,50
    expect(r.serviceFee).toBe(22.5);
    expect(r.platformFee).toBe(4.95);
    expect(r.total).toBe(252.45);
  });

  it("sem cupom = conta normal", () => {
    expect(totalsWithCoupon(100, 0, 2, 10)).toEqual({ discount: 0, net: 100, ...computeTotals(100, 2, 10) });
  });
});
