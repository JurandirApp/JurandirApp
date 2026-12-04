import { authEstablishment } from "@/lib/auth/bearer";
import { handlePickup, PICKUP_CORS } from "@/lib/api/pickup-handler";

export const dynamic = "force-dynamic";

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: PICKUP_CORS });
}

/** POST { qr, confirm? } — dono/caixa lê o QR de retirada (Pista/Bar). */
export async function POST(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  return handlePickup(req, s?.establishmentId ? { establishmentId: s.establishmentId, actorUserId: s.sub } : null);
}
