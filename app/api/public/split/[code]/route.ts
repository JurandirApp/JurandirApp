import { refreshShareView } from "@/lib/db/split";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/** GET /api/public/split/<code> — dados públicos de uma parte da conta dividida
 *  (valor, itens, andamento, métodos aceitos) — reconcilia a cobrança aberta antes. 404 se não existe. */
export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }): Promise<Response> {
  const { code } = await ctx.params;
  const clean = String(code ?? "").trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(clean)) return Response.json({ error: "notFound" }, { status: 404, headers: CORS });
  const view = await refreshShareView(clean);
  if (!view) return Response.json({ error: "notFound" }, { status: 404, headers: CORS });
  return Response.json({ share: view }, { headers: { ...CORS, "Cache-Control": "no-store" } });
}
