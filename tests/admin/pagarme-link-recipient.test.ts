import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  getSession: vi.fn(),
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  update: vi.fn(),
  getRecipient: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({ getSession: m.getSession }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: { establishment: { findUnique: m.findUnique, findFirst: m.findFirst, update: m.update } },
}));
vi.mock("@/lib/payments/pagarme", async () => {
  const real = await vi.importActual<typeof import("@/lib/payments/pagarme")>("@/lib/payments/pagarme");
  return { ...real, getPagarmeRecipient: m.getRecipient, bustPagarmeModeCache: vi.fn() };
});
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));

import { linkPagarmeRecipientAction } from "@/lib/actions/admin";
import { PagarmeError } from "@/lib/payments/pagarme";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PAGARME_PLATFORM_RECIPIENT_ID = "re_plataforma0001";
  m.getSession.mockResolvedValue({ role: "ADMIN" });
  m.findUnique.mockResolvedValue({ id: "e1" });
  m.findFirst.mockResolvedValue(null);
  m.getRecipient.mockResolvedValue({ id: "re_cmxgll6291etl0l9", name: "Bar X", status: "active" });
});

describe("linkPagarmeRecipientAction (vincular recebedor criado no painel do Pagar.me)", () => {
  it("admin: confere no Pagar.me e grava id + status no bar", async () => {
    await expect(linkPagarmeRecipientAction("e1", "  re_cmxgll6291etl0l9 ")).resolves.toEqual({
      ok: true,
      name: "Bar X",
      status: "active",
    });
    expect(m.getRecipient).toHaveBeenCalledWith("re_cmxgll6291etl0l9");
    expect(m.update).toHaveBeenCalledWith({
      where: { id: "e1" },
      data: { pagarmeRecipientId: "re_cmxgll6291etl0l9", pagarmeRecipientStatus: "active" },
    });
    expect(m.revalidatePath).toHaveBeenCalledWith("/admin");
  });

  it.each([null, { role: "ESTABLISHMENT" }])("não-admin (%o) → lança, nada gravado", async (s) => {
    m.getSession.mockResolvedValue(s);
    await expect(linkPagarmeRecipientAction("e1", "re_cmxgll6291etl0l9")).rejects.toThrow("unauthorized");
    expect(m.update).not.toHaveBeenCalled();
  });

  it.each(["", "rp_abc", "ba_cmxgll6291etl0l9", "re_", "re_abc def", "re_x;drop"])(
    "código inválido %j → format, sem chamar o Pagar.me",
    async (id) => {
      await expect(linkPagarmeRecipientAction("e1", id)).resolves.toEqual({ ok: false, error: "format" });
      expect(m.getRecipient).not.toHaveBeenCalled();
      expect(m.update).not.toHaveBeenCalled();
    },
  );

  it("recebedor da PLATAFORMA → platform (o bar não pode receber a parte do Jurandir)", async () => {
    await expect(linkPagarmeRecipientAction("e1", "re_plataforma0001")).resolves.toEqual({
      ok: false,
      error: "platform",
    });
    expect(m.update).not.toHaveBeenCalled();
  });

  it("recebedor já vinculado a OUTRO bar → in-use", async () => {
    m.findFirst.mockResolvedValue({ id: "e2", name: "Outro Bar" });
    await expect(linkPagarmeRecipientAction("e1", "re_cmxgll6291etl0l9")).resolves.toEqual({
      ok: false,
      error: "in-use",
      other: "Outro Bar",
    });
    expect(m.findFirst).toHaveBeenCalledWith({
      where: { pagarmeRecipientId: "re_cmxgll6291etl0l9", id: { not: "e1" } },
      select: { id: true, name: true },
    });
    expect(m.update).not.toHaveBeenCalled();
  });

  it("bar inexistente → notfound", async () => {
    m.findUnique.mockResolvedValue(null);
    await expect(linkPagarmeRecipientAction("e9", "re_cmxgll6291etl0l9")).resolves.toEqual({
      ok: false,
      error: "notfound",
    });
  });

  it("Pagar.me não conhece o código (404) → not-found; outro erro → gateway", async () => {
    m.getRecipient.mockRejectedValueOnce(new PagarmeError(404, "{}"));
    await expect(linkPagarmeRecipientAction("e1", "re_cmxgll6291etl0l9")).resolves.toEqual({
      ok: false,
      error: "not-found",
    });
    m.getRecipient.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(linkPagarmeRecipientAction("e1", "re_cmxgll6291etl0l9")).resolves.toEqual({
      ok: false,
      error: "gateway",
    });
    expect(m.update).not.toHaveBeenCalled();
  });
});
