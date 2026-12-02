import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  authAdmin: vi.fn(),
  estUpdate: vi.fn(),
  estFind: vi.fn(),
  userUpdate: vi.fn(),
  revokeAll: vi.fn(),
}));
vi.mock("@/lib/auth/bearer", () => ({ authAdmin: m.authAdmin }));
vi.mock("@/lib/auth/password", () => ({ hashPassword: vi.fn(async () => "novo-hash") }));
vi.mock("@/lib/geo/geocode", () => ({ establishmentAddressQuery: vi.fn(), geocodeAddress: vi.fn(async () => null) }));
vi.mock("@/lib/mcp/oauth", () => ({ revokeAllMcpConnections: m.revokeAll }));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    establishment: { update: m.estUpdate, findUnique: m.estFind },
    user: { update: m.userUpdate },
  },
}));

import { POST } from "@/app/api/public/admin/establishments/route";

const BODY = {
  id: "e1",
  name: "Bar",
  owner: "Dono",
  type: "Bar",
  plan: "Base",
  platformFeePct: 5,
  user: "bar@x.com",
};

const post = (body: unknown) =>
  POST(
    new Request("https://jurandir.app.br/api/public/admin/establishments", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer x" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.authAdmin.mockResolvedValue({ sub: "a", role: "ADMIN" });
  m.estUpdate.mockResolvedValue({});
  m.estFind.mockResolvedValue({ id: "e1", users: [{ id: "u1" }] });
  m.userUpdate.mockResolvedValue({});
  m.revokeAll.mockResolvedValue(1);
});

describe("admin (app) redefine a senha do bar", () => {
  it("senha nova → derruba os assistentes de IA do bar", async () => {
    const r = await post({ ...BODY, password: "nova1234" });
    expect((await r.json()).ok).toBe(true);
    expect(m.revokeAll).toHaveBeenCalledWith("e1");
  });
  it("edição sem senha → não derruba", async () => {
    await post(BODY);
    expect(m.revokeAll).not.toHaveBeenCalled();
  });
});
