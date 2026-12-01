import { createHash } from "node:crypto";
import { jwtVerify } from "jose";

// Upstash QStash (gratuito): agenda uma chamada HTTP pra um horário exato.
// Usado pra disparar o aviso "cozinha finalizando" 30/10 min antes — o plano
// grátis da Vercel só tem cron diário. Envs: QSTASH_TOKEN (+ QSTASH_URL se a
// conta for de outra região), QSTASH_CURRENT_SIGNING_KEY / QSTASH_NEXT_SIGNING_KEY.

export function qstashConfigured(): boolean {
  return Boolean(
    process.env.QSTASH_TOKEN && process.env.QSTASH_CURRENT_SIGNING_KEY && process.env.QSTASH_NEXT_SIGNING_KEY,
  );
}

/** Agenda um POST JSON pra `url` em `at` (Date). Devolve o id da mensagem. */
export async function scheduleCall(url: string, body: unknown, at: Date): Promise<string | null> {
  const token = process.env.QSTASH_TOKEN;
  if (!token) return null;
  const base = (process.env.QSTASH_URL || "https://qstash.upstash.io").replace(/\/$/, "");
  const res = await fetch(`${base}/v2/publish/${url}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Upstash-Not-Before": String(Math.floor(at.getTime() / 1000)),
      "Upstash-Retries": "2",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) return null;
  const j = (await res.json().catch(() => null)) as { messageId?: string } | null;
  return j?.messageId ?? null;
}

/** Confere a assinatura `Upstash-Signature` (JWT HS256) da chamada recebida. */
export async function verifyQstashSignature(signature: string | null, rawBody: string): Promise<boolean> {
  if (!signature) return false;
  const keys = [process.env.QSTASH_CURRENT_SIGNING_KEY, process.env.QSTASH_NEXT_SIGNING_KEY].filter(
    (k): k is string => Boolean(k),
  );
  const bodyHash = createHash("sha256").update(rawBody).digest("base64url");
  for (const k of keys) {
    try {
      const { payload } = await jwtVerify(signature, new TextEncoder().encode(k), {
        issuer: "Upstash",
        clockTolerance: 60,
      });
      const claimed = String(payload.body ?? "").replace(/=+$/, "");
      if (claimed === bodyHash) return true;
    } catch {
      /* tenta a próxima chave */
    }
  }
  return false;
}
