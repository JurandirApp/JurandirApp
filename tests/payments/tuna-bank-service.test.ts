import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  estFind: vi.fn(),
  userFind: vi.fn(),
  ensureMode: vi.fn(),
  change: vi.fn(),
  getMerchant: vi.fn(),
  verify: vi.fn(),
}));

vi.mock("@/lib/db/prisma", () => ({
  prisma: { establishment: { findUnique: m.estFind }, user: { findUnique: m.userFind } },
}));
vi.mock("@/lib/db/settings", () => ({ getTunaMode: vi.fn(), getTunaCardsEnabled: vi.fn() }));
vi.mock("@/lib/auth/password", () => ({ verifyPassword: m.verify }));
vi.mock("@/lib/payments/tuna", async (orig) => {
  const real = await orig<typeof import("@/lib/payments/tuna")>();
  return { ...real, ensureTunaMode: m.ensureMode, changeTunaMerchantBank: m.change, getTunaMerchant: m.getMerchant };
});

import { changeEstablishmentTunaBank, getEstablishmentTunaBank } from "@/lib/db/tuna";
import { TunaError } from "@/lib/payments/tuna";

const input = { bank: { bankCode: "341", agency: "0733", account: "12345-6", accountType: "C" }, password: "segredo" };
const est = (o: Record<string, unknown> = {}) => ({
  tunaMerchantExternalId: "jur_e1",
  tunaMerchantEnv: "TEST",
  tunaPixStatus: "active",
  tunaCardStatus: "active",
  ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.ensureMode.mockResolvedValue("TEST");
  m.estFind.mockResolvedValue(est());
  m.userFind.mockResolvedValue({ passwordHash: "h", establishmentId: "e1" });
  m.verify.mockResolvedValue(true);
  m.change.mockResolvedValue(undefined);
});

describe("changeEstablishmentTunaBank", () => {
  it("dados válidos + senha certa → envia a troca com o externalId do bar", async () => {
    expect(await changeEstablishmentTunaBank("e1", "u1", input)).toEqual({ ok: true });
    expect(m.change).toHaveBeenCalledWith("jur_e1", { bank: input.bank, pix: undefined });
  });
  it("formulário inválido → invalid, sem chamar a Tuna", async () => {
    expect(await changeEstablishmentTunaBank("e1", "u1", { bank: {} })).toEqual({ ok: false, error: "invalid" });
    expect(m.change).not.toHaveBeenCalled();
  });
  it("senha errada → wrongPassword, sem chamar a Tuna", async () => {
    m.verify.mockResolvedValue(false);
    expect(await changeEstablishmentTunaBank("e1", "u1", input)).toEqual({ ok: false, error: "wrongPassword" });
    expect(m.change).not.toHaveBeenCalled();
  });
  it("usuário de outro bar → wrongPassword", async () => {
    m.userFind.mockResolvedValue({ passwordHash: "h", establishmentId: "outro" });
    expect(await changeEstablishmentTunaBank("e1", "u1", input)).toEqual({ ok: false, error: "wrongPassword" });
    expect(m.change).not.toHaveBeenCalled();
  });
  it.each([
    ["sem cadastro", { tunaMerchantExternalId: null }],
    ["cadastro de outro ambiente", { tunaMerchantEnv: "PRODUCTION" }],
    ["cadastro recusado", { tunaPixStatus: "rejected", tunaCardStatus: "rejected" }],
  ])("%s → notRegistered", async (_l, o) => {
    m.estFind.mockResolvedValue(est(o));
    expect(await changeEstablishmentTunaBank("e1", "u1", input)).toEqual({ ok: false, error: "notRegistered" });
    expect(m.change).not.toHaveBeenCalled();
  });
  it("Tuna recusa (422) → mensagem curta da Tuna", async () => {
    m.change.mockRejectedValue(new TunaError(422, -1, JSON.stringify({ message: { message: "Banco inválido" } })));
    expect(await changeEstablishmentTunaBank("e1", "u1", input)).toEqual({ ok: false, error: "Banco inválido" });
  });
  it("timeout/erro incerto → tryLater", async () => {
    m.change.mockRejectedValue(new Error("timeout"));
    expect(await changeEstablishmentTunaBank("e1", "u1", input)).toEqual({ ok: false, error: "tryLater" });
  });
});

describe("getEstablishmentTunaBank", () => {
  it("cadastrado → conta mascarada", async () => {
    m.getMerchant.mockResolvedValue({ pixKeyType: "2", pixKey: "12345678000190", bankAccounts: [{ bankCode: "260", agency: "0001", number: "1234567-8", accountType: "C" }] });
    expect(await getEstablishmentTunaBank("e1")).toEqual({
      bankCode: "260", agency: "0001", account: "•••567-8", accountType: "C", pixKeyType: "2", pixKey: "•••0190",
    });
  });
  it("sem cadastro → null sem consultar a Tuna", async () => {
    m.estFind.mockResolvedValue(est({ tunaMerchantExternalId: null }));
    expect(await getEstablishmentTunaBank("e1")).toBeNull();
    expect(m.getMerchant).not.toHaveBeenCalled();
  });
  it("Tuna fora do ar → null", async () => {
    m.getMerchant.mockRejectedValue(new Error("x"));
    expect(await getEstablishmentTunaBank("e1")).toBeNull();
  });
});
