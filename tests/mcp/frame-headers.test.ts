import { describe, it, expect } from "vitest";
import { mcpPageSecurityHeaders } from "@/lib/mcp/security-headers";

describe("páginas do MCP não podem ser emolduradas (clickjacking)", () => {
  it("tela de permissão e link de fotos, com e sem prefixo de idioma", () => {
    const rules = mcpPageSecurityHeaders();
    const sources = rules.map((r) => r.source);
    expect(sources).toEqual(
      expect.arrayContaining(["/mcp/autorizar", "/:locale(en|es)/mcp/autorizar", "/fotos", "/:locale(en|es)/fotos", "/convite-garcom", "/:locale(en|es)/convite-garcom"]),
    );
    for (const r of rules) {
      expect(r.headers).toEqual(
        expect.arrayContaining([
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
        ]),
      );
    }
  });
});
