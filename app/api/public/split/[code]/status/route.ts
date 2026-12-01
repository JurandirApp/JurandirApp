import { shareChargeStatus } from "@/lib/db/split";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/** GET /api/public/split/<code>/status — desfecho da cobrança da parte
 *  (paid | pending | failed), ex.: depois do desafio 3DS. Só consulta. */
export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }): Promise<Response> {
  const { code } = await ctx.params;
  const clean = String(code ?? "").trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(clean)) return Response.json({ status: "pending" }, { status: 404, headers: CORS });
  let status: "paid" | "pending" | "failed" = "pending";
  try {
    status = await shareChargeStatus(clean);
  } catch {
    status = "pending";
  }
  return Response.json({ status }, { headers: { ...CORS, "Cache-Control": "no-store" } });
}
