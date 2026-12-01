import { describe, it, expect } from "vitest";
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify, randomBytes } from "node:crypto";
import { encryptPayload, vapidAuthorization, parseSubscription, b64u, fromB64u } from "@/lib/push/webpush";

const hmac = (k: Buffer, d: Buffer) => createHmac("sha256", k).update(d).digest();
const expand = (prk: Buffer, info: Buffer, len: number) => hmac(prk, Buffer.concat([info, Buffer.from([1])])).subarray(0, len);

/** Decifra como o navegador faria (RFC 8291) — prova que a cifra está certa. */
function decrypt(msg: Buffer, ua: ReturnType<typeof createECDH>, auth: Buffer): Buffer {
  const salt = msg.subarray(0, 16);
  const idlen = msg.readUInt8(20);
  const asPublic = msg.subarray(21, 21 + idlen);
  const ct = msg.subarray(21 + idlen);
  const shared = ua.computeSecret(asPublic);
  const ikm = expand(hmac(auth, shared), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic]), 32);
  const prk = hmac(salt, ikm);
  const cek = expand(prk, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = expand(prk, Buffer.from("Content-Encoding: nonce\0"), 12);
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const out = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  expect(out[out.length - 1]).toBe(2); // delimitador do último registro
  return out.subarray(0, out.length - 1);
}

describe("web push (sem dependência)", () => {
  it("cifra aes128gcm que o navegador consegue abrir", () => {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const auth = randomBytes(16);
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } };
    const msg = encryptPayload(Buffer.from('{"title":"Cozinha"}'), sub);
    expect(decrypt(msg, ua, auth).toString()).toBe('{"title":"Cozinha"}');
  });

  it("VAPID: JWT ES256 válido pro dono da chave, com aud = origem do endpoint", () => {
    const kp = createECDH("prime256v1");
    kp.generateKeys();
    const keys = { publicKey: b64u(kp.getPublicKey()), privateKey: b64u(kp.getPrivateKey()), subject: "mailto:x@y.z" };
    const h = vapidAuthorization("https://updates.push.services.mozilla.com/wpush/v2/abc", keys, 1000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h)!;
    expect(m[4]).toBe(keys.publicKey);
    const claims = JSON.parse(fromB64u(m[2]).toString());
    expect(claims.aud).toBe("https://updates.push.services.mozilla.com");
    expect(claims.exp).toBe(1000 + 12 * 3600);
    const pub = kp.getPublicKey();
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: "ieee-p1363" }, fromB64u(m[3]))).toBe(true);
  });

  it("só aceita assinatura bem formada", () => {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const ok = { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(randomBytes(16)) } };
    expect(parseSubscription(ok)).toEqual(ok);
    expect(parseSubscription({ ...ok, endpoint: "http://inseguro" })).toBeNull();
    expect(parseSubscription({ ...ok, keys: { ...ok.keys, auth: "curto" } })).toBeNull();
    expect(parseSubscription(null)).toBeNull();
  });
});
