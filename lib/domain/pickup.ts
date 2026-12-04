import { createHmac, timingSafeEqual } from "node:crypto";

// QR de retirada do "Pista/Bar" (só servidor: usa o segredo).
export { PICKUP_SPOT, isPickupSpot } from "./pickup-spot";

const PREFIX = "JURRET1";

function sign(orderId: string): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", s).update(`pickup:${orderId}`).digest("base64url").slice(0, 22);
}

/** Conteúdo do QR de retirada: `JURRET1.<orderId>.<assinatura>`. Não dá para
 *  montar o de outro pedido sem o segredo do servidor. */
export function pickupToken(orderId: string): string {
  return `${PREFIX}.${orderId}.${sign(orderId)}`;
}

/** Id do pedido do QR, ou null (outro QR, adulterado, malformado). */
export function parsePickupToken(raw: string | null | undefined): string | null {
  const parts = (raw ?? "").trim().split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX || !parts[1] || !parts[2]) return null;
  const [, orderId, sig] = parts;
  const want = Buffer.from(sign(orderId));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return orderId;
}
