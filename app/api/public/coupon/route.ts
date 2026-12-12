import { resolveCoupon } from "@/lib/db/coupons";

// API pública (site e app Flutter): confere o cupom antes do pagamento.
const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/** POST { establishmentId, code } → { ok: true, code, pct, partner } | { ok: false }.
 *  O pedido revalida no servidor — isto só mostra o desconto no checkout. */
export async function POST(req: Request): Promise<Response> {
  let body: { establishmentId?: unknown; code?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false }, { status: 400, headers: CORS });
  }
  const estId = typeof body.establishmentId === "string" ? body.establishmentId : "";
  const code = typeof body.code === "string" ? body.code : "";
  if (!estId || !code) return Response.json({ ok: false }, { status: 400, headers: CORS });
  const c = await resolveCoupon(estId, code).catch(() => null);
  return Response.json(
    c ? { ok: true, code: c.code, pct: c.pct, partner: c.partnerName } : { ok: false },
    { headers: { ...CORS, "Cache-Control": "no-store" } },
  );
}
