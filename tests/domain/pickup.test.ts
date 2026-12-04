import { describe, it, expect, beforeAll } from "vitest";
import { PICKUP_SPOT, isPickupSpot, pickupToken, parsePickupToken } from "@/lib/domain/pickup";

beforeAll(() => {
  process.env.AUTH_SECRET = "segredo-de-teste";
});

describe("isPickupSpot", () => {
  it("reconhece Pista/Bar mesmo com espaços e maiúsculas diferentes", () => {
    expect(PICKUP_SPOT).toBe("Pista/Bar");
    expect(isPickupSpot("Pista/Bar")).toBe(true);
    expect(isPickupSpot(" pista / bar ")).toBe(true);
  });
  it("mesa comum não é retirada", () => {
    expect(isPickupSpot("Mesa 2")).toBe(false);
    expect(isPickupSpot("Bar")).toBe(false);
    expect(isPickupSpot(null)).toBe(false);
  });
});

describe("pickupToken", () => {
  it("ida e volta devolve o id do pedido", () => {
    const t = pickupToken("ckorder123");
    expect(t.startsWith("JURRET1.")).toBe(true);
    expect(parsePickupToken(t)).toBe("ckorder123");
  });
  it("assinatura adulterada ou id trocado → null", () => {
    const t = pickupToken("ckorder123");
    expect(parsePickupToken(t.slice(0, -1) + (t.endsWith("a") ? "b" : "a"))).toBeNull();
    const [, , sig] = t.split(".");
    expect(parsePickupToken(`JURRET1.ckoutro456.${sig}`)).toBeNull();
  });
  it("lixo, vazio ou outro QR (link do bar) → null", () => {
    expect(parsePickupToken("")).toBeNull();
    expect(parsePickupToken("https://jurandir.app.br/bar?local=Mesa%201")).toBeNull();
    expect(parsePickupToken("JURRET1.so-o-id")).toBeNull();
  });
  it("aceita o QR com espaços nas pontas (leitor de QR)", () => {
    expect(parsePickupToken(`  ${pickupToken("ck1")}\n`)).toBe("ck1");
  });
});
