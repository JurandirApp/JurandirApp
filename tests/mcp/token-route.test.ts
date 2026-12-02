import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { sha256Hex, verifyMcpAccessToken } from "@/lib/mcp/oauth";

const m = vi.hoisted(() => ({
  codeFind: vi.fn(),
  codeUpdateMany: vi.fn(),
  clientFind: vi.fn(),
  connCreate: vi.fn(),
  connFindFirst: vi.fn(),
  connUpdate: vi.fn(),
  connUpdateMany: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    mcpAuthCode: { findUnique: m.codeFind, updateMany: m.codeUpdateMany },
    mcpClient: { findUnique: m.clientFind },
    mcpConnection: {
      create: m.connCreate,
      findFirst: m.connFindFirst,
      update: m.connUpdate,
      updateMany: m.connUpdateMany,
    },
  },
}));

import { POST } from "@/app/api/mcp/oauth/token/route";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  process.env.APP_BASE_URL = "https://jurandir.app.br";
});

const code = (over: Record<string, unknown> = {}) => ({
  id: "code1",
  codeHash: sha256Hex("CODE"),
  clientId: "cl_1",
  establishmentId: "e1",
  userId: "u1",
  redirectUri: REDIRECT,
  codeChallenge: CHALLENGE,
  expiresAt: new Date(Date.now() + 60_000),
  usedAt: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.codeFind.mockResolvedValue(code());
  m.codeUpdateMany.mockResolvedValue({ count: 1 });
  m.clientFind.mockResolvedValue({ id: "cl_1", name: "Claude", redirectUris: [REDIRECT] });
  m.connCreate.mockImplementation(async ({ data }: { data: object }) => ({ id: "conn1", ...data }));
  m.connUpdate.mockResolvedValue({});
  m.connUpdateMany.mockResolvedValue({ count: 1 });
});

const post = (fields: Record<string, string>) =>
  POST(
    new Request("https://jurandir.app.br/api/mcp/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    }),
  );

const exchange = (over: Record<string, string> = {}) =>
  post({
    grant_type: "authorization_code",
    code: "CODE",
    code_verifier: VERIFIER,
    redirect_uri: REDIRECT,
    client_id: "cl_1",
    ...over,
  });

describe("authorization_code", () => {
  it("troca o código por tokens e cria a conexão", async () => {
    const r = await exchange();
    expect(r.status).toBe(200);
    const d = await r.json();
    expect(d.token_type).toBe("Bearer");
    expect(d.expires_in).toBe(3600);
    expect(d.refresh_token).toBeTruthy();
    expect(await verifyMcpAccessToken(d.access_token)).toEqual({ connectionId: "conn1", establishmentId: "e1" });
    const data = m.connCreate.mock.calls[0][0].data;
    expect(data.clientName).toBe("Claude");
    expect(data.refreshHash).toBe(sha256Hex(d.refresh_token));
  });
  it("aceita JSON também", async () => {
    const r = await POST(
      new Request("https://jurandir.app.br/api/mcp/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code", code: "CODE", code_verifier: VERIFIER,
          redirect_uri: REDIRECT, client_id: "cl_1",
        }),
      }),
    );
    expect(r.status).toBe(200);
  });
  it.each([
    ["código já usado", () => m.codeFind.mockResolvedValue(code({ usedAt: new Date() }))],
    ["código expirado", () => m.codeFind.mockResolvedValue(code({ expiresAt: new Date(Date.now() - 1) }))],
    ["código inexistente", () => m.codeFind.mockResolvedValue(null)],
    ["corrida: outro pedido usou antes", () => m.codeUpdateMany.mockResolvedValue({ count: 0 })],
  ])("%s → invalid_grant", async (_n, setup) => {
    setup();
    const r = await exchange();
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("invalid_grant");
    expect(m.connCreate).not.toHaveBeenCalled();
  });
  it("verifier errado → invalid_grant", async () => {
    const r = await exchange({ code_verifier: "errado-errado-errado-errado-errado-errado-1" });
    expect((await r.json()).error).toBe("invalid_grant");
  });
  it("redirect_uri diferente → invalid_grant", async () => {
    const r = await exchange({ redirect_uri: "https://outro.com/cb" });
    expect((await r.json()).error).toBe("invalid_grant");
  });
  it("client_id diferente → invalid_grant", async () => {
    const r = await exchange({ client_id: "cl_2" });
    expect((await r.json()).error).toBe("invalid_grant");
  });
});

describe("refresh_token", () => {
  const conn = (over: Record<string, unknown> = {}) => ({
    id: "conn1",
    establishmentId: "e1",
    clientId: "cl_1",
    refreshHash: sha256Hex("R1"),
    prevRefreshHash: null,
    refreshExpiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: null,
    ...over,
  });

  it("gira o refresh e devolve tokens novos", async () => {
    m.connFindFirst.mockResolvedValueOnce(conn());
    const r = await post({ grant_type: "refresh_token", refresh_token: "R1", client_id: "cl_1" });
    expect(r.status).toBe(200);
    const d = await r.json();
    expect(d.refresh_token).not.toBe("R1");
    const upd = m.connUpdateMany.mock.calls[0][0];
    expect(upd.where).toEqual({ id: "conn1", refreshHash: sha256Hex("R1"), revokedAt: null });
    expect(upd.data.refreshHash).toBe(sha256Hex(d.refresh_token));
    expect(upd.data.prevRefreshHash).toBe(sha256Hex("R1"));
    expect(upd.data.rotatedAt).toBeInstanceOf(Date);
  });
  it("duas renovações simultâneas: a que perde a corrida → invalid_grant, sem revogar", async () => {
    m.connFindFirst.mockResolvedValueOnce(conn());
    m.connUpdateMany.mockResolvedValueOnce({ count: 0 });
    const r = await post({ grant_type: "refresh_token", refresh_token: "R1", client_id: "cl_1" });
    expect((await r.json()).error).toBe("invalid_grant");
    expect(m.connUpdate).not.toHaveBeenCalled();
  });
  it("refresh anterior reapresentado logo após a rotação (retry) → invalid_grant, sem revogar", async () => {
    m.connFindFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(conn({ prevRefreshHash: sha256Hex("R0"), rotatedAt: new Date(Date.now() - 10_000) }));
    const r = await post({ grant_type: "refresh_token", refresh_token: "R0", client_id: "cl_1" });
    expect((await r.json()).error).toBe("invalid_grant");
    expect(m.connUpdate).not.toHaveBeenCalled();
  });
  it("refresh antigo reusado → invalid_grant e revoga a conexão", async () => {
    m.connFindFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(conn({ prevRefreshHash: sha256Hex("R0"), rotatedAt: new Date(Date.now() - 300_000) }));
    const r = await post({ grant_type: "refresh_token", refresh_token: "R0", client_id: "cl_1" });
    expect((await r.json()).error).toBe("invalid_grant");
    expect(m.connUpdate).toHaveBeenCalledWith({
      where: { id: "conn1" },
      data: { revokedAt: expect.any(Date) },
    });
  });
  it("conexão revogada → invalid_grant", async () => {
    m.connFindFirst.mockResolvedValueOnce(conn({ revokedAt: new Date() }));
    const r = await post({ grant_type: "refresh_token", refresh_token: "R1", client_id: "cl_1" });
    expect((await r.json()).error).toBe("invalid_grant");
  });
  it("refresh expirado → invalid_grant", async () => {
    m.connFindFirst.mockResolvedValueOnce(conn({ refreshExpiresAt: new Date(Date.now() - 1) }));
    const r = await post({ grant_type: "refresh_token", refresh_token: "R1", client_id: "cl_1" });
    expect((await r.json()).error).toBe("invalid_grant");
  });
});

describe("pedido inválido", () => {
  it("grant desconhecido", async () => {
    const r = await post({ grant_type: "password" });
    expect((await r.json()).error).toBe("unsupported_grant_type");
  });
  it("faltando campos", async () => {
    const r = await post({ grant_type: "authorization_code" });
    expect((await r.json()).error).toBe("invalid_request");
  });
});
