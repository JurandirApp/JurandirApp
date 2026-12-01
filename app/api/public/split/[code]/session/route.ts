import { z } from "zod";
import { openShareCardSession } from "@/lib/db/split";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

const bodySchema = z.object({ method: z.enum(["credit", "debit"]) });

const STATUS_BY_ERROR = {
  notFound: 404,
  closed: 409,
  alreadyPaid: 409,
  inPayment: 409,
  notTuna: 403,
  cardsDisabled: 403,
} as const;

/**
 * POST /api/public/split/<code>/session — sessão de tokenização da Tuna para
 * pagar UMA parte com cartão. Body: { method: "credit" | "debit" }. Resposta:
 * { sessionId, tokenUrl } — o cartão vai direto do aparelho pra
 * `<tokenUrl>/api/Token/Generate`; depois `POST .../pay` com `tuna.sessionId`.
 * O `sessionId` nunca é logado.
 */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }): Promise<Response> {
  const { code } = await ctx.params;
  const clean = String(code ?? "").trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(clean)) return Response.json({ error: "notFound" }, { status: 404, headers: CORS });
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ error: "invalid" }, { status: 400, headers: CORS });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return Response.json({ error: "invalid" }, { status: 422, headers: CORS });
  try {
    const r = await openShareCardSession(clean, parsed.data.method);
    if (!r.ok) return Response.json({ error: r.error }, { status: STATUS_BY_ERROR[r.error], headers: CORS });
    return Response.json({ sessionId: r.sessionId, tokenUrl: r.tokenUrl }, { headers: { ...CORS, "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[split/session] falha:", e instanceof Error ? e.name : "erro");
    return Response.json({ error: "unavailable" }, { status: 502, headers: CORS });
  }
}
