import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  authAdmin: vi.fn(), session: vi.fn(),
  estUpdate: vi.fn(), estCreate: vi.fn(), estFind: vi.fn(),
  userUpdate: vi.fn(), userFind: vi.fn(), userCreate: vi.fn(),
}));
vi.mock("@/lib/auth/bearer", () => ({ authAdmin: m.authAdmin }));
vi.mock("@/lib/auth/session", () => ({ getSession: m.session }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/password", () => ({ hashPassword: vi.fn(async () => "h") }));
vi.mock("@/lib/geo/geocode", () => ({ establishmentAddressQuery: vi.fn(), geocodeAddress: vi.fn(async () => null) }));
vi.mock("@/lib/mcp/oauth", () => ({ revokeAllMcpConnections: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    establishment: { update: m.estUpdate, create: m.estCreate, findUnique: m.estFind },
    user: { update: m.userUpdate, findUnique: m.userFind, create: m.userCreate },
  },
}));

import { POST } from "@/app/api/public/admin/establishments/route";
import { createEstablishmentAction, updateEstablishmentAction } from "@/lib/actions/admin";

const BODY = { name: "Bar", owner: "Dono", type: "Bar", plan: "Base", platformFeePct: 5, user: "bar@x.com" };
const post = (body: unknown) =>
  POST(new Request("https://jurandir.app.br/api/public/admin/establishments", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer x" }, body: JSON.stringify(body),
  }));

beforeEach(() => {
  vi.clearAllMocks();
  m.authAdmin.mockResolvedValue({ sub: "a", role: "ADMIN" });
  m.session.mockResolvedValue({ role: "ADMIN" });
  m.estUpdate.mockResolvedValue({});
  m.estCreate.mockResolvedValue({ id: "e9" });
  m.estFind.mockResolvedValue({ id: "e1", users: [] });
  m.userFind.mockResolvedValue(null);
  m.userCreate.mockResolvedValue({});
});

describe("API do admin (app) padroniza a cidade", () => {
  it("edição: 'Londrina / pr' grava 'Londrina/PR'", async () => {
    const r = await post({ ...BODY, id: "e1", city: "Londrina / pr" });
    expect(r.status).toBe(200);
    expect(m.estUpdate.mock.calls[0][0].data.city).toBe("Londrina/PR");
  });
  it("criação: cidade + UF separada", async () => {
    const r = await post({ ...BODY, password: "123456", city: "itajai", state: "SC" });
    expect(r.status).toBe(201);
    expect(m.estCreate.mock.calls[0][0].data.city).toBe("Itajaí/SC");
  });
  it.each([["Bom Jesus", "cityNeedsState"], ["Cidade Inventada", "cityUnknown"]])("%s → 422 %s, nada gravado", async (city, err) => {
    const r = await post({ ...BODY, id: "e1", city });
    expect(r.status).toBe(422);
    expect((await r.json()).error).toBe(err);
    expect(m.estUpdate).not.toHaveBeenCalled();
  });
});

describe("ações do admin (site) padronizam a cidade", () => {
  it("criar: 'Salinopolis / Para' grava 'Salinópolis/PA'", async () => {
    expect(await createEstablishmentAction({ ...BODY, password: "123456", city: "Salinopolis / Para" })).toEqual({ ok: true });
    expect(m.estCreate.mock.calls[0][0].data.city).toBe("Salinópolis/PA");
  });
  it("editar com cidade desconhecida → erro, nada gravado", async () => {
    expect(await updateEstablishmentAction({ ...BODY, id: "e1", city: "Xyzópolis" })).toEqual({ ok: false, error: "cityUnknown" });
    expect(m.estUpdate).not.toHaveBeenCalled();
  });
});
