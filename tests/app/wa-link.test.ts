import { describe, it, expect } from "vitest";
import { waLink } from "@/lib/app/adapters";

describe("waLink (contato do cardápio)", () => {
  it("número local do Brasil ganha o 55", () => {
    expect(waLink("(43) 99617-6666")).toBe("https://wa.me/5543996176666");
    expect(waLink("43 3333-4444")).toBe("https://wa.me/554333334444");
  });
  it("DDD 55 (RS) não é confundido com o DDI", () => {
    expect(waLink("(55) 99999-8888")).toBe("https://wa.me/5555999998888");
  });
  it("já com +55 fica como está", () => {
    expect(waLink("+55 43 99617-6666")).toBe("https://wa.me/5543996176666");
  });
  it("link wa.me pronto é mantido", () => {
    expect(waLink("https://wa.me/5543996176666")).toBe("https://wa.me/5543996176666");
  });
  it("vazio ou curto demais → null (botão some)", () => {
    expect(waLink(null)).toBeNull();
    expect(waLink("")).toBeNull();
    expect(waLink("99999")).toBeNull();
  });
});
