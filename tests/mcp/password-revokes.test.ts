import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  getSession: vi.fn(),
  authEstablishment: vi.fn(),
  userFind: vi.fn(),
  userUpdate: vi.fn(),
  verifyPassword: vi.fn(),
  hashPassword: vi.fn(),
  revokeAll: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({ getSession: m.getSession }));
vi.mock("@/lib/auth/bearer", () => ({ authEstablishment: m.authEstablishment }));
vi.mock("@/lib/auth/password", () => ({ verifyPassword: m.verifyPassword, hashPassword: m.hashPassword }));
vi.mock("@/lib/mcp/oauth", () => ({ revokeAllMcpConnections: m.revokeAll }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: { user: { findUnique: m.userFind, update: m.userUpdate } },
}));

import { changePasswordAction } from "@/lib/actions/panel";
import { POST } from "@/app/api/public/establishment/password/route";

const SESSION = { sub: "u1", role: "ESTABLISHMENT", establishmentId: "e1", name: "Bar" };

beforeEach(() => {
  vi.clearAllMocks();
  m.getSession.mockResolvedValue(SESSION);
  m.authEstablishment.mockResolvedValue(SESSION);
  m.userFind.mockResolvedValue({ id: "u1", passwordHash: "h", establishmentId: "e1" });
  m.hashPassword.mockResolvedValue("novo-hash");
  m.revokeAll.mockResolvedValue(1);
});

const appPost = (body: unknown) =>
  POST(
    new Request("https://jurandir.app.br/api/public/establishment/password", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer x" },
      body: JSON.stringify(body),
    }),
  );

describe("trocar senha derruba os assistentes de IA", () => {
  it("painel: senha trocada → revoga as conexões do bar", async () => {
    m.verifyPassword.mockResolvedValue(true);
    expect(await changePasswordAction("velha123", "nova1234")).toEqual({ ok: true });
    expect(m.revokeAll).toHaveBeenCalledWith("e1");
  });
  it("painel: senha atual errada → não revoga", async () => {
    m.verifyPassword.mockResolvedValue(false);
    await changePasswordAction("errada", "nova1234");
    expect(m.revokeAll).not.toHaveBeenCalled();
  });
  it("app: senha trocada → revoga", async () => {
    m.verifyPassword.mockResolvedValue(true);
    const r = await appPost({ current: "velha123", next: "nova1234" });
    expect((await r.json()).ok).toBe(true);
    expect(m.revokeAll).toHaveBeenCalledWith("e1");
  });
  it("app: senha atual errada → não revoga", async () => {
    m.verifyPassword.mockResolvedValue(false);
    await appPost({ current: "errada", next: "nova1234" });
    expect(m.revokeAll).not.toHaveBeenCalled();
  });
});
