import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  authEst: vi.fn(),
  authWaiter: vi.fn(),
  lookup: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("@/lib/auth/bearer", () => ({ authEstablishment: m.authEst }));
vi.mock("@/lib/auth/waiter", () => ({ authWaiter: m.authWaiter }));
vi.mock("@/lib/db/pickup", () => ({ lookupPickup: m.lookup, confirmPickup: m.confirm }));

import { POST as estPost } from "@/app/api/public/establishment/pickup/route";
import { POST as waiterPost } from "@/app/api/public/waiter/pickup/route";

const req = (body: unknown) =>
  new Request("https://jurandir.app.br/api/public/x/pickup", { method: "POST", body: JSON.stringify(body) });

const order = { orderId: "o1", number: 12, name: "Ana", items: [], delivered: false, deliveredAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  m.authEst.mockResolvedValue({ sub: "dono1", establishmentId: "e1" });
  m.authWaiter.mockResolvedValue({ userId: "garcom1", establishmentId: "e1" });
  m.lookup.mockResolvedValue({ ok: true, order });
  m.confirm.mockResolvedValue({ ok: true });
});

describe("POST /establishment/pickup", () => {
  it("sem login do bar → 401", async () => {
    m.authEst.mockResolvedValue(null);
    expect((await estPost(req({ qr: "x" }))).status).toBe(401);
  });
  it("só o QR → confere o pedido (sem entregar)", async () => {
    const r = await estPost(req({ qr: "JURRET1.o1.sig" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ order });
    expect(m.lookup).toHaveBeenCalledWith("e1", "JURRET1.o1.sig");
    expect(m.confirm).not.toHaveBeenCalled();
  });
  it("confirm:true → entrega em nome do dono", async () => {
    const r = await estPost(req({ qr: "JURRET1.o1.sig", confirm: true }));
    expect(r.status).toBe(200);
    expect(m.confirm).toHaveBeenCalledWith("e1", "dono1", "JURRET1.o1.sig");
  });
  it("já entregue → 409 com o horário", async () => {
    m.confirm.mockResolvedValue({ ok: false, error: "alreadyDelivered", deliveredAt: "2026-12-04T23:10:00.000Z" });
    const r = await estPost(req({ qr: "q", confirm: true }));
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "alreadyDelivered", deliveredAt: "2026-12-04T23:10:00.000Z" });
  });
  it.each([
    ["invalid", 400],
    ["notfound", 404],
    ["notPickup", 422],
    ["unpaid", 409],
  ])("%s → %i", async (error, status) => {
    m.lookup.mockResolvedValue({ ok: false, error });
    const r = await estPost(req({ qr: "q" }));
    expect(r.status).toBe(status);
    expect(await r.json()).toEqual({ error });
  });
  it("corpo sem qr → 400 sem consultar", async () => {
    expect((await estPost(req({}))).status).toBe(400);
    expect(m.lookup).not.toHaveBeenCalled();
  });
});

describe("POST /waiter/pickup", () => {
  it("garçom confirma em nome dele", async () => {
    const r = await waiterPost(req({ qr: "q", confirm: true }));
    expect(r.status).toBe(200);
    expect(m.confirm).toHaveBeenCalledWith("e1", "garcom1", "q");
  });
  it("sem login de garçom (ou módulo desligado) → 401", async () => {
    m.authWaiter.mockResolvedValue(null);
    expect((await waiterPost(req({ qr: "q" }))).status).toBe(401);
  });
});
