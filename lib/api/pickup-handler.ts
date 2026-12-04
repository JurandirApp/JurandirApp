import { confirmPickup, lookupPickup } from "@/lib/db/pickup";

// Leitura do QR de retirada ("Pista/Bar") — mesma lógica nas rotas do app do
// estabelecimento e do app do garçom; só muda quem está logado.

export const PICKUP_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const STATUS: Record<string, number> = {
  invalid: 400,
  notfound: 404,
  notPickup: 422,
  unpaid: 409,
  alreadyDelivered: 409,
};

/** Corpo `{ qr, confirm? }`: sem confirm só confere o pedido; com confirm:true
 *  entrega em nome de `actorUserId`. */
export async function handlePickup(
  req: Request,
  who: { establishmentId: string; actorUserId: string } | null,
): Promise<Response> {
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PICKUP_CORS });
  if (!who) return json({ error: "unauthorized" }, 401);
  let body: { qr?: unknown; confirm?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return json({ error: "invalid" }, 400);
  }
  const qr = typeof body.qr === "string" ? body.qr.slice(0, 500) : "";
  if (!qr) return json({ error: "invalid" }, 400);

  if (body.confirm === true) {
    const r = await confirmPickup(who.establishmentId, who.actorUserId, qr);
    if (r.ok) return json({ ok: true });
    const err = r.error === "alreadyDelivered" ? { error: r.error, deliveredAt: r.deliveredAt } : { error: r.error };
    return json(err, STATUS[r.error] ?? 400);
  }
  const r = await lookupPickup(who.establishmentId, qr);
  if (r.ok) return json({ order: r.order });
  return json({ error: r.error }, STATUS[r.error] ?? 400);
}
