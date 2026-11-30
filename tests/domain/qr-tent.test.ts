import { describe, it, expect } from "vitest";
import { normalizeQrTentConfig, resolveQrTentTexts } from "@/lib/domain/qr-tent";

describe("personalização do display de mesa", () => {
  it("sem nada salvo → tudo padrão (mesa e logo visíveis)", () => {
    expect(normalizeQrTentConfig(null)).toEqual({ showLabel: true, showLogo: true });
    expect(normalizeQrTentConfig([1, 2])).toEqual({ showLabel: true, showLogo: true });
  });

  it("apara, corta no limite, descarta vazio e campo desconhecido", () => {
    const c = normalizeQrTentConfig({
      headline1: "  Peça   aqui ",
      bubble: "x".repeat(200),
      address: "   ",
      hacker: "<script>",
      showLogo: false,
      showLabel: "nao",
    });
    expect(c).toEqual({ headline1: "Peça aqui", bubble: "x".repeat(80), showLabel: true, showLogo: false });
  });

  it("texto personalizado vence o padrão; ausente cai no padrão", () => {
    const r = resolveQrTentTexts(
      { showLabel: true, showLogo: true, hours: "todo dia 18h–2h" },
      { headline1: "Escaneie", headline2: "e fale", bubble: "Peça", address: "Rua A", hours: "qua–dom" },
    );
    expect(r.hours).toBe("todo dia 18h–2h");
    expect(r.address).toBe("Rua A");
  });
});
