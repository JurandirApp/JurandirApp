import { describe, it, expect, vi, beforeEach } from "vitest";
import { sha256Hex } from "@/lib/mcp/oauth";

const m = vi.hoisted(() => ({
  inviteCreate: vi.fn(), inviteFind: vi.fn(), inviteUpdateMany: vi.fn(), inviteFindMany: vi.fn(),
  userFind: vi.fn(), userCreate: vi.fn(), hash: vi.fn(), attemptCount: vi.fn(), attemptCreate: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => {
  const tx = {
    waiterInvite: { updateMany: m.inviteUpdateMany },
    user: { findUnique: m.userFind, create: m.userCreate },
  };
  return {
    prisma: {
      waiterInvite: { create: m.inviteCreate, findUnique: m.inviteFind, findMany: m.inviteFindMany, updateMany: m.inviteUpdateMany },
      user: { findUnique: m.userFind, create: m.userCreate },
      mcpLoginAttempt: { count: m.attemptCount, create: m.attemptCreate },
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});
vi.mock("@/lib/auth/password", () => ({ hashPassword: m.hash }));

import { createWaiterInvite, acceptWaiterInvite, WAITER_INVITE_TTL_MS } from "@/lib/db/waiter-invites";

const invite = (over: Record<string, unknown> = {}) => ({
  id: "inv1", tokenHash: sha256Hex("TOK"), establishmentId: "e1", connectionId: "c1", name: "João",
  expiresAt: new Date(Date.now() + 60_000), usedAt: null,
  connection: { revokedAt: null, establishmentId: "e1" },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.inviteCreate.mockResolvedValue({});
  m.inviteFind.mockResolvedValue(invite());
  m.inviteUpdateMany.mockResolvedValue({ count: 1 });
  m.userFind.mockResolvedValue(null);
  m.userCreate.mockResolvedValue({ id: "u9" });
  m.hash.mockResolvedValue("HASH");
  m.attemptCount.mockResolvedValue(0);
  m.attemptCreate.mockResolvedValue({});
});

describe("createWaiterInvite", () => {
  it("guarda só o hash, 24 h, preso ao bar e à conexão", async () => {
    const r = await createWaiterInvite("e1", "c1", " João ");
    const data = m.inviteCreate.mock.calls[0][0].data;
    expect(data.tokenHash).toBe(sha256Hex(r.token));
    expect(data).toMatchObject({ establishmentId: "e1", connectionId: "c1", name: "João" });
    expect(data.expiresAt.getTime() - Date.now()).toBeGreaterThan(WAITER_INVITE_TTL_MS - 5000);
    expect(JSON.stringify(data)).not.toContain(r.token);
  });
});

describe("acceptWaiterInvite", () => {
  it("cria WAITER do bar do convite com a senha do formulário", async () => {
    const r = await acceptWaiterInvite("TOK", " Joao.Bar ", "segredo1");
    expect(r).toMatchObject({ ok: true, name: "João" });
    expect(m.inviteUpdateMany.mock.calls[0][0].where).toMatchObject({ id: "inv1", usedAt: null });
    expect(m.hash).toHaveBeenCalledWith("segredo1");
    expect(m.userCreate).toHaveBeenCalledWith({
      data: { name: "João", email: "joao.bar", passwordHash: "HASH", role: "WAITER", establishmentId: "e1" },
      select: { id: true },
    });
  });
  it.each([
    ["inexistente", null],
    ["usado", invite({ usedAt: new Date() })],
    ["vencido", invite({ expiresAt: new Date(Date.now() - 1) })],
    ["conexão desconectada", invite({ connection: { revokedAt: new Date(), establishmentId: "e1" } })],
  ])("convite %s → expired, nada criado", async (_n, inv) => {
    m.inviteFind.mockResolvedValue(inv);
    expect(await acceptWaiterInvite("TOK", "joao", "segredo1")).toEqual({ ok: false, error: "expired" });
    expect(m.userCreate).not.toHaveBeenCalled();
  });
  it("corrida: outro aceite marcou antes → expired", async () => {
    m.inviteUpdateMany.mockResolvedValue({ count: 0 });
    expect(await acceptWaiterInvite("TOK", "joao", "segredo1")).toEqual({ ok: false, error: "expired" });
    expect(m.userCreate).not.toHaveBeenCalled();
  });
  it("login já existe → userTaken, nada criado, tentativa contada no convite", async () => {
    m.userFind.mockResolvedValue({ id: "x" });
    expect(await acceptWaiterInvite("TOK", "joao", "segredo1")).toEqual({ ok: false, error: "userTaken" });
    expect(m.userCreate).not.toHaveBeenCalled();
    expect(m.attemptCreate).toHaveBeenCalledWith({ data: { key: "waiter-invite:inv1" } });
  });
  it("10 logins já existentes no mesmo convite → convite bloqueado (expired), sem consultar login", async () => {
    m.attemptCount.mockResolvedValue(10);
    expect(await acceptWaiterInvite("TOK", "outro", "segredo1")).toEqual({ ok: false, error: "expired" });
    expect(m.userFind).not.toHaveBeenCalled();
    expect(m.userCreate).not.toHaveBeenCalled();
  });
  it.each([
    ["", "segredo1", "invalidUser"],
    ["joao", "123", "weakPassword"],
    ["a b", "segredo1", "invalidUser"],
    ["dono@bar.com", "segredo1", "invalidUser"],
  ])("login %j / senha %j → %s", async (u, p, err) => {
    expect(await acceptWaiterInvite("TOK", u, p)).toEqual({ ok: false, error: err });
    expect(m.userCreate).not.toHaveBeenCalled();
  });
});
