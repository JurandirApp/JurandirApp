import { describe, it, expect, beforeAll } from "vitest";
import {
  isAllowedRedirectUri,
  sha256Hex,
  signMcpAccessToken,
  verifyMcpAccessToken,
  verifyPkceS256,
  mcpResource,
} from "@/lib/mcp/oauth";
import { signSession } from "@/lib/auth/jwt";

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  process.env.APP_BASE_URL = "https://jurandir.app.br";
});

describe("PKCE S256", () => {
  it("aceita o vetor da RFC 7636", () => {
    expect(
      verifyPkceS256(
        "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      ),
    ).toBe(true);
  });
  it("recusa verifier trocado", () => {
    expect(verifyPkceS256("outro-verifier", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(false);
  });
});

describe("isAllowedRedirectUri", () => {
  it.each([
    ["https://claude.ai/api/mcp/auth_callback", true],
    ["http://localhost:6274/cb", true],
    ["http://127.0.0.1:33418/cb", true],
    ["http://evil.com/cb", false],
    ["javascript:alert(1)", false],
    ["lixo", false],
  ])("%s → %s", (uri, ok) => {
    expect(isAllowedRedirectUri(uri)).toBe(ok);
  });
});

describe("access token do MCP", () => {
  it("assina e verifica", async () => {
    const t = await signMcpAccessToken("c1", "e1");
    expect(await verifyMcpAccessToken(t)).toEqual({ connectionId: "c1", establishmentId: "e1" });
  });
  it("sessão comum do painel não vale como token do MCP", async () => {
    const s = await signSession({ sub: "u1", role: "ESTABLISHMENT", establishmentId: "e1", name: "x" });
    expect(await verifyMcpAccessToken(s)).toBeNull();
  });
  it("token adulterado → null", async () => {
    const t = await signMcpAccessToken("c1", "e1");
    expect(await verifyMcpAccessToken(t.slice(0, -2) + "xx")).toBeNull();
  });
  it("resource = base + /api/mcp", () => {
    expect(mcpResource()).toBe("https://jurandir.app.br/api/mcp");
  });
});

describe("sha256Hex", () => {
  it("abc", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
