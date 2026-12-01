import { z } from "zod";
import { editSplitShares } from "@/lib/db/split";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

const bodySchema = z.object({
  ownerToken: z.string().min(1).max(200),
  shares: z
    .array(
      z.object({
        label: z.string().trim().max(30).optional(),
        amount: z.number().positive().optional(),
        items: z
          .array(z.object({ itemIndex: z.number().int().min(0), units: z.number().int().positive() }))
          .max(100)
          .optional(),
      }),
    )
    .min(2)
    .max(8),
});

/**
 * PATCH /api/public/split/order/<orderId> — quem abriu a conta dividida muda os
 * valores/itens das partes (só antes de qualquer pagamento).
 * Body: { ownerToken, shares: [{ amount? | items?, label? }] }.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ orderId: string }> }): Promise<Response> {
  const { orderId } = await ctx.params;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "invalid" }, { status: 400, headers: CORS });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return Response.json({ ok: false, error: "invalid" }, { status: 422, headers: CORS });

  const r = await editSplitShares(String(orderId ?? ""), parsed.data.ownerToken, parsed.data.shares);
  if (r.ok) return Response.json({ ok: true }, { headers: CORS });
  if (r.error === "forbidden") return Response.json({ ok: false, error: "forbidden" }, { status: 403, headers: CORS });
  if (r.error === "started") return Response.json({ ok: false, error: "started" }, { status: 409, headers: CORS });
  return Response.json({ ok: false, error: `split_${r.error}` }, { status: 422, headers: CORS });
}
