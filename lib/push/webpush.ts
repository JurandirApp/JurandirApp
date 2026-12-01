import { createCipheriv, createECDH, createHmac, randomBytes, createPrivateKey, sign } from "node:crypto";

// Web Push (notificação do navegador) SEM dependência: criptografia
// `aes128gcm` (RFC 8291 / RFC 8188) + autenticação VAPID (RFC 8292, JWT ES256).
// Usado pelo aviso "cozinha finalizando" do site (o app usa notificação local).

export type PushSubscriptionJSON = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export const b64u = (b: Buffer | Uint8Array): string => Buffer.from(b).toString("base64url");
export const fromB64u = (s: string): Buffer => Buffer.from(s, "base64url");

function hmac(key: Buffer, data: Buffer): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** HKDF-Expand com 1 bloco (len ≤ 32), que é tudo o que o Web Push usa. */
function hkdfExpand(prk: Buffer, info: Buffer, len: number): Buffer {
  return hmac(prk, Buffer.concat([info, Buffer.from([1])])).subarray(0, len);
}

/**
 * Cifra `payload` pra assinatura do navegador (formato `aes128gcm`, um registro).
 * `ephemeral`/`salt` só pra teste — em produção são aleatórios.
 */
export function encryptPayload(
  payload: Buffer,
  sub: PushSubscriptionJSON,
  opts: { ephemeral?: ReturnType<typeof createECDH>; salt?: Buffer } = {},
): Buffer {
  const uaPublic = fromB64u(sub.keys.p256dh);
  const authSecret = fromB64u(sub.keys.auth);
  const as = opts.ephemeral ?? createECDH("prime256v1");
  if (!opts.ephemeral) as.generateKeys();
  const asPublic = as.getPublicKey();
  const shared = as.computeSecret(uaPublic);

  const prkKey = hmac(authSecret, shared);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hkdfExpand(prkKey, keyInfo, 32);

  const salt = opts.salt ?? randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdfExpand(prk, Buffer.from("Content-Encoding: nonce\0"), 12);

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** Cabeçalho `Authorization: vapid t=…, k=…` pro endpoint do serviço de push. */
export function vapidAuthorization(
  endpoint: string,
  keys: { publicKey: string; privateKey: string; subject: string },
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const pub = fromB64u(keys.publicKey); // 65 bytes: 0x04 || x || y
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: b64u(pub.subarray(1, 33)),
    y: b64u(pub.subarray(33, 65)),
    d: keys.privateKey,
  };
  const key = createPrivateKey({ key: jwk, format: "jwk" });
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(
    Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: keys.subject })),
  );
  const input = `${header}.${claims}`;
  const sig = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${input}.${b64u(sig)}, k=${keys.publicKey}`;
}

export function vapidFromEnv(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: process.env.VAPID_SUBJECT || "https://jurandir.app.br" };
}

/** Envia a notificação. `gone` = assinatura não existe mais (apagar). */
export async function sendWebPush(
  sub: PushSubscriptionJSON,
  data: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; gone: boolean }> {
  const vapid = vapidFromEnv();
  if (!vapid) return { ok: false, status: 0, gone: false };
  const body = encryptPayload(Buffer.from(JSON.stringify(data)), sub);
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidAuthorization(sub.endpoint, vapid),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "900",
      Urgency: "high",
    },
    body: new Uint8Array(body),
  });
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410 };
}

/** Assinatura válida vinda do navegador (formato `PushSubscription.toJSON()`). */
export function parseSubscription(raw: unknown): PushSubscriptionJSON | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof r.endpoint !== "string" || !/^https:\/\/\S+$/.test(r.endpoint) || r.endpoint.length > 1000) return null;
  const p = r.keys?.p256dh;
  const a = r.keys?.auth;
  if (typeof p !== "string" || typeof a !== "string") return null;
  if (fromB64u(p).length !== 65 || fromB64u(a).length !== 16) return null;
  return { endpoint: r.endpoint, keys: { p256dh: p, auth: a } };
}
