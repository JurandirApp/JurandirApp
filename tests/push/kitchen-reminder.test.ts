import { describe, it, expect, beforeAll } from "vitest";
import { createHash } from "node:crypto";
import { SignJWT } from "jose";
import { reminderPlan, reminderStillValid, reminderText, orderRecent } from "@/lib/push/kitchen-reminder";
import { verifyQstashSignature } from "@/lib/push/qstash";

const T = (iso: string) => new Date(iso);

describe("aviso da cozinha no site — regras", () => {
  it("agenda 30 e 10 min antes, só o que ainda está no futuro", () => {
    const closes = T("2026-12-01T02:00:00Z");
    expect(reminderPlan(closes, T("2026-12-01T01:00:00Z")).map((r) => r.minutes)).toEqual([30, 10]);
    expect(reminderPlan(closes, T("2026-12-01T01:40:00Z")).map((r) => r.minutes)).toEqual([10]);
    expect(reminderPlan(closes, T("2026-12-01T01:55:00Z"))).toEqual([]);
  });

  it("na hora do disparo, não avisa se o horário mudou", () => {
    const now = T("2026-12-01T01:30:00Z");
    expect(reminderStillValid(T("2026-12-01T02:00:00Z"), now, 30)).toBe(true);
    expect(reminderStillValid(T("2026-12-01T02:02:00Z"), now, 30)).toBe(true);
    expect(reminderStillValid(T("2026-12-01T03:00:00Z"), now, 30)).toBe(false);
    expect(reminderStillValid(null, now, 30)).toBe(false);
  });

  it("texto no idioma do cliente", () => {
    expect(reminderText("pt", 30)).toBe("Horário da cozinha está finalizando em 30 minutos");
    expect(reminderText("en", 10)).toContain("10 minutes");
    expect(reminderText(undefined, 10)).toContain("cozinha");
  });

  it("só pedido das últimas 12 h", () => {
    const now = T("2026-12-01T12:00:00Z");
    expect(orderRecent(T("2026-12-01T01:00:00Z"), now)).toBe(true);
    expect(orderRecent(T("2026-11-30T20:00:00Z"), now)).toBe(false);
  });
});

describe("assinatura do QStash", () => {
  beforeAll(() => {
    process.env.QSTASH_CURRENT_SIGNING_KEY = "sig_current_test";
    process.env.QSTASH_NEXT_SIGNING_KEY = "sig_next_test";
  });
  const sign = (key: string, body: string, iss = "Upstash") =>
    new SignJWT({ body: createHash("sha256").update(body).digest("base64url") })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(iss)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(key));

  it("aceita assinada com a chave atual ou a próxima", async () => {
    const body = '{"orderId":"o1","minutes":30}';
    expect(await verifyQstashSignature(await sign("sig_current_test", body), body)).toBe(true);
    expect(await verifyQstashSignature(await sign("sig_next_test", body), body)).toBe(true);
  });

  it("recusa chave errada, corpo trocado, emissor errado ou sem assinatura", async () => {
    const body = '{"orderId":"o1","minutes":30}';
    expect(await verifyQstashSignature(await sign("outra", body), body)).toBe(false);
    expect(await verifyQstashSignature(await sign("sig_current_test", body), '{"orderId":"o2","minutes":30}')).toBe(false);
    expect(await verifyQstashSignature(await sign("sig_current_test", body, "Hacker"), body)).toBe(false);
    expect(await verifyQstashSignature(null, body)).toBe(false);
  });
});
