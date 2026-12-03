import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ accept: vi.fn(), auditCreate: vi.fn() }));
vi.mock("@/lib/db/waiter-invites", () => ({ acceptWaiterInvite: m.accept }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { mcpAuditLog: { create: m.auditCreate } } }));

import { acceptWaiterInviteAction } from "@/lib/actions/waiter-invite";

beforeEach(() => {
  vi.clearAllMocks();
  m.auditCreate.mockResolvedValue({});
});

describe("acceptWaiterInviteAction", () => {
  it("aceito → registra no histórico da conexão (sem login/senha) e devolve ok", async () => {
    m.accept.mockResolvedValue({ ok: true, name: "João", establishmentId: "e1", connectionId: "c1", userId: "u9" });
    expect(await acceptWaiterInviteAction("TOK", "joao", "segredo1")).toEqual({ ok: true, name: "João" });
    expect(m.accept).toHaveBeenCalledWith("TOK", "joao", "segredo1");
    const data = m.auditCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ connectionId: "c1", establishmentId: "e1", tool: "convite_garcom" });
    expect(data.summary).toContain("João");
    expect(data.summary).not.toContain("segredo1");
  });
  it("erro do convite passa adiante, sem histórico", async () => {
    m.accept.mockResolvedValue({ ok: false, error: "userTaken" });
    expect(await acceptWaiterInviteAction("TOK", "joao", "segredo1")).toEqual({ ok: false, error: "userTaken" });
    expect(m.auditCreate).not.toHaveBeenCalled();
  });
  it("entrada não-string → invalidUser", async () => {
    expect(await acceptWaiterInviteAction("TOK", undefined as never, "x")).toEqual({ ok: false, error: "invalidUser" });
    expect(m.accept).not.toHaveBeenCalled();
  });
  it("histórico falhando não desfaz o cadastro", async () => {
    m.accept.mockResolvedValue({ ok: true, name: "João", establishmentId: "e1", connectionId: "c1", userId: "u9" });
    m.auditCreate.mockRejectedValue(new Error("db"));
    expect(await acceptWaiterInviteAction("TOK", "joao", "segredo1")).toEqual({ ok: true, name: "João" });
  });
});
