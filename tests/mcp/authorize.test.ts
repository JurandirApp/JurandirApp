import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  clientFind: vi.fn(),
  userFind: vi.fn(),
  codeCreate: vi.fn(),
  verifyPassword: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    mcpClient: { findUnique: m.clientFind },
    user: { findUnique: m.userFind },
    mcpAuthCode: { create: m.codeCreate },
  },
}));
vi.mock("@/lib/auth/password", () => ({ verifyPassword: m.verifyPassword }));

import { validateAuthorizeParams, type AuthorizeParams } from "@/lib/mcp/authorize";
import { authorizeMcpAction } from "@/lib/actions/mcp-authorize";

const CLIENT = { id: "cl_1", name: "Claude", redirectUris: ["https://claude.ai/api/mcp/auth_callback"] };
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

beforeAll(() => {
  process.env.APP_BASE_URL = "https://jurandir.app.br";
});
beforeEach(() => {
  vi.clearAllMocks();
  m.clientFind.mockResolvedValue(CLIENT);
  m.codeCreate.mockResolvedValue({});
});

const qs = (over: Record<string, string | null> = {}) => {
  const base: Record<string, string | null> = {
    response_type: "code",
    client_id: "cl_1",
    redirect_uri: CLIENT.redirectUris[0],
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "xyz",
    ...over,
  };
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(base)) if (v !== null) p.set(k, v);
  return p;
};

describe("validateAuthorizeParams", () => {
  it("válido", () => {
    const r = validateAuthorizeParams(qs(), CLIENT);
    expect(r).toEqual({
      ok: true,
      params: { clientId: "cl_1", redirectUri: CLIENT.redirectUris[0], codeChallenge: CHALLENGE, state: "xyz" },
    });
  });
  it.each([
    ["redirect fora da lista", { redirect_uri: "https://evil.com/cb" }],
    ["sem code_challenge", { code_challenge: null }],
    ["method plain", { code_challenge_method: "plain" }],
    ["response_type token", { response_type: "token" }],
    ["resource de outro servidor", { resource: "https://outro.com/mcp" }],
    ["challenge curto", { code_challenge: "abc" }],
  ])("recusa: %s", (_n, over) => {
    expect(validateAuthorizeParams(qs(over), CLIENT).ok).toBe(false);
  });
  it("cliente inexistente", () => {
    expect(validateAuthorizeParams(qs(), null).ok).toBe(false);
  });
  it("aceita resource igual ao do MCP", () => {
    expect(validateAuthorizeParams(qs({ resource: "https://jurandir.app.br/api/mcp" }), CLIENT).ok).toBe(true);
  });
});

describe("authorizeMcpAction", () => {
  const params: AuthorizeParams = {
    clientId: "cl_1",
    redirectUri: CLIENT.redirectUris[0],
    codeChallenge: CHALLENGE,
    state: "xyz",
  };
  const user = (role: string, establishmentId: string | null = "e1") => ({
    id: "u1", email: "bar@x.com", passwordHash: "h", role, establishmentId,
  });

  it("senha errada", async () => {
    m.userFind.mockResolvedValue(user("ESTABLISHMENT"));
    m.verifyPassword.mockResolvedValue(false);
    expect(await authorizeMcpAction(params, "bar@x.com", "x")).toEqual({ ok: false, error: "invalidCredentials" });
    expect(m.codeCreate).not.toHaveBeenCalled();
  });
  it("usuário inexistente", async () => {
    m.userFind.mockResolvedValue(null);
    expect(await authorizeMcpAction(params, "nao@x.com", "x")).toEqual({ ok: false, error: "invalidCredentials" });
  });
  it.each(["ADMIN", "WAITER"])("recusa %s", async (role) => {
    m.userFind.mockResolvedValue(user(role));
    m.verifyPassword.mockResolvedValue(true);
    expect(await authorizeMcpAction(params, "a@x.com", "x")).toEqual({ ok: false, error: "notEstablishment" });
    expect(m.codeCreate).not.toHaveBeenCalled();
  });
  it("estabelecimento → código + redirect com state", async () => {
    m.userFind.mockResolvedValue(user("ESTABLISHMENT"));
    m.verifyPassword.mockResolvedValue(true);
    const r = await authorizeMcpAction(params, " BAR@x.com ", "x");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const u = new URL(r.redirectTo);
    expect(`${u.origin}${u.pathname}`).toBe(CLIENT.redirectUris[0]);
    expect(u.searchParams.get("code")).toBeTruthy();
    expect(u.searchParams.get("state")).toBe("xyz");
    expect(m.userFind).toHaveBeenCalledWith({ where: { email: "bar@x.com" } });
    const data = m.codeCreate.mock.calls[0][0].data;
    expect(data.establishmentId).toBe("e1");
    expect(data.codeHash).not.toBe(u.searchParams.get("code")); // só o hash vai pro banco
  });
  it("cliente que sumiu / redirect adulterado → invalidRequest", async () => {
    m.clientFind.mockResolvedValue(null);
    expect(await authorizeMcpAction(params, "a@x.com", "x")).toEqual({ ok: false, error: "invalidRequest" });
    m.clientFind.mockResolvedValue(CLIENT);
    expect(
      await authorizeMcpAction({ ...params, redirectUri: "https://evil.com/cb" }, "a@x.com", "x"),
    ).toEqual({ ok: false, error: "invalidRequest" });
  });
});
