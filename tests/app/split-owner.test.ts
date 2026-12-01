import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { ownerTokenFor, saveOwnerToken } from "@/lib/app/split-owner";

class MemStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.has(k) ? (this.data.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const g = globalThis as unknown as { localStorage?: unknown };

describe("token de quem abriu a conta dividida (navegador)", () => {
  beforeEach(() => {
    g.localStorage = new MemStorage();
  });
  afterEach(() => {
    delete g.localStorage;
  });

  it("salva e lê o token pelo id do pedido", () => {
    saveOwnerToken("o1", "tok1");
    expect(ownerTokenFor("o1")).toBe("tok1");
    expect(ownerTokenFor("o2")).toBeNull();
  });

  it("guarda no máximo 20 pedidos: a 21ª entrada descarta a mais antiga", () => {
    for (let i = 1; i <= 21; i++) saveOwnerToken(`o${i}`, `t${i}`);
    expect(ownerTokenFor("o1")).toBeNull();
    expect(ownerTokenFor("o2")).toBe("t2");
    expect(ownerTokenFor("o21")).toBe("t21");
  });

  it("localStorage que lança (aba privada) → null sem lançar", () => {
    g.localStorage = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    expect(() => saveOwnerToken("o1", "t")).not.toThrow();
    expect(ownerTokenFor("o1")).toBeNull();
  });
});
