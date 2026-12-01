import { z } from "zod";
import { payShareByCode, type SharePayInput } from "@/lib/db/split";
import { clientInfoFromHeaders, sanitizeDeviceSessionId } from "@/lib/payments/tuna-fingerprint";
import { parseTunaCardExtras } from "@/lib/payments/tuna-card-input";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

const bodySchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("pix") }),
  z.object({
    method: z.enum(["credit", "debit"]),
    cardToken: z.string().min(1).max(4000),
    installments: z.number().int().min(1).max(12).optional(),
    customerDocument: z.string().max(20).optional(),
    tuna: z.unknown().optional(),
  }),
  z.object({
    method: z.enum(["google_pay", "apple_pay"]),
    token: z.string().min(1).max(20000),
    funding: z.enum(["credit", "debit"]).optional(),
    deviceSessionId: z.unknown().optional(),
  }),
]);

const STATUS_BY_ERROR = { notFound: 404, inPayment: 409, alreadyPaid: 409, closed: 409 } as const;

/**
 * POST /api/public/split/<code>/pay — paga UMA parte da conta dividida.
 * Body: { method: "pix" } | { method: "credit"|"debit", cardToken, installments?,
 * tuna? } | { method: "google_pay"|"apple_pay", token, funding? }.
 * Resposta: { ok, status: paid|pending|failed, pix?, challenge?, detail?, error? }.
 * Quem paga não informa nada sobre si (decisão do produto).
 */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }): Promise<Response> {
  const { code } = await ctx.params;
  const clean = String(code ?? "").trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(clean)) return Response.json({ ok: false, error: "notFound" }, { status: 404, headers: CORS });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "invalid" }, { status: 400, headers: CORS });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return Response.json({ ok: false, error: "invalid" }, { status: 422, headers: CORS });
  const b = parsed.data;
  const client = clientInfoFromHeaders(req.headers, "MOBILE");

  let input: SharePayInput;
  if (b.method === "pix") {
    input = { method: "pix" };
  } else if ("cardToken" in b) {
    const tuna = parseTunaCardExtras(b.tuna);
    input = {
      method: b.method,
      cardToken: b.cardToken,
      ...(b.installments ? { installments: b.installments } : {}),
      ...(b.customerDocument ? { customerDocument: b.customerDocument } : {}),
      ...(tuna ? { tuna } : {}),
      client,
    };
  } else {
    const deviceSessionId = sanitizeDeviceSessionId(b.deviceSessionId);
    input = {
      method: b.method,
      token: b.token,
      ...(b.funding ? { funding: b.funding } : {}),
      ...(deviceSessionId ? { deviceSessionId } : {}),
      client,
    };
  }

  const r = await payShareByCode(clean, input);
  if (r.error) {
    return Response.json({ ok: false, status: r.status, error: r.error }, { status: STATUS_BY_ERROR[r.error], headers: CORS });
  }
  return Response.json(
    {
      ok: r.status !== "failed",
      status: r.status,
      ...(r.pix ? { pix: r.pix } : {}),
      ...(r.challenge ? { challenge: r.challenge } : {}),
      ...(r.statusDetail ? { detail: r.statusDetail } : {}),
    },
    { headers: CORS },
  );
}
