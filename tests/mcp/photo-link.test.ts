import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

const m = vi.hoisted(() => ({
  updateMany: vi.fn(),
  findFirst: vi.fn(),
  auditCreate: vi.fn(),
  connFind: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    menuItem: { updateMany: m.updateMany, findFirst: m.findFirst },
    mcpAuditLog: { create: m.auditCreate },
    mcpConnection: { findUnique: m.connFind },
  },
}));

import { signPhotoLinkToken, verifyPhotoLinkToken, isOwnMenuPhotoUrl, photoLinkUrl } from "@/lib/mcp/photo-link";
import { savePhotoByLinkAction, signPhotoUploadByLinkAction } from "@/lib/actions/photo-link";
import { signSession } from "@/lib/auth/jwt";

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  process.env.APP_BASE_URL = "https://jurandir.app.br";
  process.env.CLOUDINARY_CLOUD_NAME = "jurcloud";
  process.env.CLOUDINARY_API_KEY = "k";
  process.env.CLOUDINARY_API_SECRET = "s";
});
beforeEach(() => {
  vi.clearAllMocks();
  m.connFind.mockResolvedValue({ id: "conn1", establishmentId: "e1", revokedAt: null });
  m.findFirst.mockResolvedValue({ name: "Heineken" });
  m.updateMany.mockResolvedValue({ count: 1 });
});
afterEach(() => vi.useRealTimers());

const OWN = "https://res.cloudinary.com/jurcloud/image/upload/v1700000000/jurandir/menu/e1/abc.jpg";

describe("token do link de fotos", () => {
  it("assina e verifica com bar e conexão", async () => {
    const t = await signPhotoLinkToken("e1", "conn1");
    expect(await verifyPhotoLinkToken(t)).toEqual({ establishmentId: "e1", connectionId: "conn1" });
  });
  it("expira em 24 h", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    const t = await signPhotoLinkToken("e1", "conn1");
    vi.setSystemTime(new Date("2026-12-03T12:00:01Z"));
    expect(await verifyPhotoLinkToken(t)).toBeNull();
  });
  it("sessão comum não vale como link de fotos", async () => {
    const s = await signSession({ sub: "u", role: "ESTABLISHMENT", establishmentId: "e1", name: "x" });
    expect(await verifyPhotoLinkToken(s)).toBeNull();
  });
  it("url do link", () => {
    expect(photoLinkUrl("TOK")).toBe("https://jurandir.app.br/fotos?t=TOK");
    expect(photoLinkUrl("TOK", "en")).toBe("https://jurandir.app.br/en/fotos?t=TOK");
  });
});

describe("isOwnMenuPhotoUrl", () => {
  it.each([
    [OWN, true],
    ["https://res.cloudinary.com/jurcloud/image/upload/jurandir/menu/e1/abc.jpg", true],
    ["https://res.cloudinary.com/jurcloud/image/upload/v1/jurandir/menu/e2/abc.jpg", false],
    ["https://res.cloudinary.com/outro/image/upload/v1/jurandir/menu/e1/abc.jpg", false],
    ["http://res.cloudinary.com/jurcloud/image/upload/v1/jurandir/menu/e1/abc.jpg", false],
    ["https://evil.com/jurandir/menu/e1/abc.jpg", false],
    ["https://res.cloudinary.com/jurcloud/image/upload/v1/jurandir/menu/e1x/abc.jpg", false],
  ])("%s → %s", (url, ok) => {
    expect(isOwnMenuPhotoUrl(url, "e1", "jurcloud")).toBe(ok);
  });
});

describe("ações do link", () => {
  it("assinatura de upload usa a pasta do bar do token", async () => {
    const t = await signPhotoLinkToken("e1", "conn1");
    const r = await signPhotoUploadByLinkAction(t);
    expect("folder" in r && r.folder).toBe("jurandir/menu/e1");
  });
  it("token inválido → erro", async () => {
    expect(await signPhotoUploadByLinkAction("lixo")).toEqual({ error: "expired" });
  });
  it("conexão desconectada derruba o link", async () => {
    m.connFind.mockResolvedValue({ id: "conn1", establishmentId: "e1", revokedAt: new Date() });
    const t = await signPhotoLinkToken("e1", "conn1");
    expect(await signPhotoUploadByLinkAction(t)).toEqual({ error: "expired" });
    expect(await savePhotoByLinkAction(t, "i1", OWN)).toEqual({ ok: false });
  });
  it("salva a foto do item do bar e audita", async () => {
    const t = await signPhotoLinkToken("e1", "conn1");
    expect(await savePhotoByLinkAction(t, "i1", OWN)).toEqual({ ok: true });
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: "i1", establishmentId: "e1" }, data: { photo: OWN } });
    expect(m.auditCreate.mock.calls[0][0].data).toMatchObject({ connectionId: "conn1", tool: "link_fotos" });
  });
  it("URL de outro bar → recusa sem gravar", async () => {
    const t = await signPhotoLinkToken("e1", "conn1");
    const other = OWN.replace("/e1/", "/e2/");
    expect(await savePhotoByLinkAction(t, "i1", other)).toEqual({ ok: false });
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("item de outro bar → ok false", async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    const t = await signPhotoLinkToken("e1", "conn1");
    expect(await savePhotoByLinkAction(t, "x", OWN)).toEqual({ ok: false });
    expect(m.auditCreate).not.toHaveBeenCalled();
  });
});
