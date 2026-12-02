import { describe, it, expect, beforeAll } from "vitest";
import { signPrintToken, verifyPrintToken } from "@/lib/auth/print-link";
import { signSession, verifySession } from "@/lib/auth/jwt";

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret-para-o-link-de-impressao";
});

describe("link temporário de impressão do QR (app)", () => {
  it("token válido devolve o estabelecimento", async () => {
    const t = await signPrintToken("est_1");
    expect(await verifyPrintToken(t)).toBe("est_1");
  });
  it("vencido, vazio ou adulterado → null", async () => {
    expect(await verifyPrintToken(await signPrintToken("est_1", -10))).toBeNull();
    expect(await verifyPrintToken("")).toBeNull();
    expect(await verifyPrintToken(undefined)).toBeNull();
    const t = await signPrintToken("est_1");
    expect(await verifyPrintToken(t.slice(0, -2) + "xx")).toBeNull();
  });
  it("link do relatório não abre o display e vice-versa", async () => {
    const rel = await signPrintToken("est_1", undefined, "invoice-report");
    expect(await verifyPrintToken(rel, "invoice-report")).toBe("est_1");
    expect(await verifyPrintToken(rel)).toBeNull();
    expect(await verifyPrintToken(await signPrintToken("est_1"), "invoice-report")).toBeNull();
  });
  it("sessão comum não serve como link, nem o link serve como sessão", async () => {
    const sess = await signSession({ sub: "u1", role: "ESTABLISHMENT", establishmentId: "est_1", name: "x" });
    expect(await verifyPrintToken(sess)).toBeNull();
    expect(await verifySession(await signPrintToken("est_1"))).toBeNull();
  });
});
