import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ payShareByCode: vi.fn() }));
vi.mock("@/lib/db/split", () => ({ payShareByCode: m.payShareByCode }));

import { POST } from "@/app/api/public/split/[code]/pay/route";

const call = (body: unknown, code = "BBBBBB") =>
  POST(new Request(`http://x/api/public/split/${code}/pay`, { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ code }),
  });

describe("POST /api/public/split/[code]/pay", () => {
  beforeEach(() => vi.clearAllMocks());

  it("Pix → 200 com o QR", async () => {
    m.payShareByCode.mockResolvedValue({ status: "pending", pix: { payload: "000201", qrImage: "img" } });
    const res = await call({ method: "pix" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "pending", pix: { payload: "000201", qrImage: "img" } });
    expect(m.payShareByCode).toHaveBeenCalledWith("BBBBBB", { method: "pix" });
  });

  it("cartão: repassa token, parcelas e o IP/UA pro antifraude", async () => {
    m.payShareByCode.mockResolvedValue({ status: "paid" });
    await call({ method: "credit", cardToken: "tok", installments: 2, tuna: { sessionId: "sess" } });
    const [, input] = m.payShareByCode.mock.calls[0];
    expect(input).toMatchObject({ method: "credit", cardToken: "tok", installments: 2, tuna: { sessionId: "sess" } });
    expect(input.client).toBeDefined();
  });

  it("corpo inválido (método desconhecido / cartão sem token) → 422", async () => {
    expect((await call({ method: "boleto" })).status).toBe(422);
    expect((await call({ method: "debit" })).status).toBe(422);
    expect(m.payShareByCode).not.toHaveBeenCalled();
  });

  it("erros viram status HTTP: notFound 404, inPayment/alreadyPaid/closed 409", async () => {
    m.payShareByCode.mockResolvedValueOnce({ status: "failed", error: "notFound" });
    expect((await call({ method: "pix" })).status).toBe(404);
    m.payShareByCode.mockResolvedValueOnce({ status: "pending", error: "inPayment" });
    expect((await call({ method: "pix" })).status).toBe(409);
    m.payShareByCode.mockResolvedValueOnce({ status: "paid", error: "alreadyPaid" });
    expect((await call({ method: "pix" })).status).toBe(409);
    m.payShareByCode.mockResolvedValueOnce({ status: "failed", error: "closed" });
    expect((await call({ method: "pix" })).status).toBe(409);
  });

  it("código mal formado → 404 sem consultar nada", async () => {
    expect((await call({ method: "pix" }, "bad")).status).toBe(404);
    expect(m.payShareByCode).not.toHaveBeenCalled();
  });
});
