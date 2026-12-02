import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { mcpClient: { create: m.create } } }));

import { GET as protectedResource } from "@/app/.well-known/oauth-protected-resource/route";
import { GET as protectedResourcePath } from "@/app/.well-known/oauth-protected-resource/api/mcp/route";
import { GET as authServer } from "@/app/.well-known/oauth-authorization-server/route";
import { POST as register } from "@/app/api/mcp/oauth/register/route";

beforeAll(() => {
  process.env.APP_BASE_URL = "https://jurandir.app.br";
});
beforeEach(() => {
  m.create.mockReset();
  m.create.mockImplementation(async ({ data }: { data: { name: string; redirectUris: string[] } }) => ({
    id: "cl_1",
    ...data,
  }));
});

const reg = (body: unknown) =>
  register(
    new Request("https://jurandir.app.br/api/mcp/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("descoberta OAuth", () => {
  it("protected resource aponta pro MCP e pro servidor de autorização", async () => {
    for (const fn of [protectedResource, protectedResourcePath]) {
      const d = await (await fn()).json();
      expect(d.resource).toBe("https://jurandir.app.br/api/mcp");
      expect(d.authorization_servers).toEqual(["https://jurandir.app.br"]);
    }
  });
  it("authorization server lista os endpoints, S256 e cliente público", async () => {
    const d = await (await authServer()).json();
    expect(d.issuer).toBe("https://jurandir.app.br");
    expect(d.authorization_endpoint).toBe("https://jurandir.app.br/api/mcp/oauth/authorize");
    expect(d.token_endpoint).toBe("https://jurandir.app.br/api/mcp/oauth/token");
    expect(d.registration_endpoint).toBe("https://jurandir.app.br/api/mcp/oauth/register");
    expect(d.code_challenge_methods_supported).toEqual(["S256"]);
    expect(d.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(d.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
  });
});

describe("registro dinâmico", () => {
  it("registra o Claude", async () => {
    const r = await reg({ client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] });
    expect(r.status).toBe(201);
    const d = await r.json();
    expect(d.client_id).toBe("cl_1");
    expect(d.token_endpoint_auth_method).toBe("none");
    expect(m.create).toHaveBeenCalledWith({
      data: { name: "Claude", redirectUris: ["https://claude.ai/api/mcp/auth_callback"] },
    });
  });
  it("recusa redirect http fora do localhost", async () => {
    const r = await reg({ redirect_uris: ["http://evil.com/cb"] });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("invalid_redirect_uri");
    expect(m.create).not.toHaveBeenCalled();
  });
  it("sem redirect_uris → invalid_client_metadata", async () => {
    const r = await reg({ client_name: "x" });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("invalid_client_metadata");
  });
  it("nome padrão e corte em 80 caracteres", async () => {
    await reg({ redirect_uris: ["https://a.b/c"] });
    expect(m.create.mock.calls[0][0].data.name).toBe("Assistente de IA");
    await reg({ client_name: "x".repeat(200), redirect_uris: ["https://a.b/c"] });
    expect(m.create.mock.calls[1][0].data.name).toHaveLength(80);
  });
});
