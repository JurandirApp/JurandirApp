import { authEstablishment } from "@/lib/auth/bearer";
import { getPaymentRoutingView, savePaymentRouting } from "@/lib/db/payment-routing";
import { ROUTE_KEYS, type Routing } from "@/lib/payments/capabilities";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

const unauthorized = () => Response.json({ ok: false, error: "unauthorized" }, { status: 401, headers: CORS });

/**
 * GET /api/public/establishment/payments
 * Gateway de cada método do bar logado (Bearer) + as opções de cada um (mesma
 * regra do painel do site). `routing.applePayDebit === ""` = carteira só no crédito.
 */
export async function GET(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s) return unauthorized();
  try {
    const v = await getPaymentRoutingView(s.establishmentId!);
    return Response.json({ ok: true, ...v }, { headers: CORS });
  } catch {
    return Response.json({ ok: false, error: "failed" }, { status: 500, headers: CORS });
  }
}

/**
 * POST /api/public/establishment/payments   { routing: { pix: "TUNA", ... } }
 * Salva (só as chaves enviadas mudam o débito da carteira). Resposta: valores efetivos.
 */
export async function POST(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s) return unauthorized();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "invalid" }, { status: 400, headers: CORS });
  }
  const raw = (body as { routing?: unknown } | null)?.routing;
  if (!raw || typeof raw !== "object") {
    return Response.json({ ok: false, error: "invalid" }, { status: 422, headers: CORS });
  }
  const routing: Partial<Routing> = {};
  for (const k of ROUTE_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "string") routing[k] = v;
  }
  try {
    const eff = await savePaymentRouting(s.establishmentId!, routing);
    return Response.json({ ok: true, routing: eff }, { headers: CORS });
  } catch {
    return Response.json({ ok: false, error: "failed" }, { status: 500, headers: CORS });
  }
}
