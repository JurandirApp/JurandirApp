import { createOrder, getOrdersByIds, cancelPendingOrder } from "@/lib/db/orders";
import { OrderError, isClosedError, isCouponError, isMinOrderError } from "@/lib/domain/order-errors";
import { KitchenClosedError } from "@/lib/domain/kitchen";
import { reconcileOrder } from "@/lib/db/payments";
import { orderCreateSchema } from "@/lib/validation";
import { toClientOrder } from "@/lib/app/adapters";

// Consultas ao Neon a cada request.
export const dynamic = "force-dynamic";

// API pública (cliente anônimo do QR) — liberada p/ o app Flutter.
const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/**
 * POST /api/public/orders
 * Cria um pedido real (mesma regra do `createOrderAction` do web) e devolve o
 * pedido no formato do app (`toClientOrder`). Pagamento fica adiado: o app
 * envia método CREDIT (placeholder que NÃO dispara cobrança dentro do
 * createOrder), então o pedido nasce AWAITING_PAYMENT sem depender de gateway.
 */
export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400, headers: CORS });
  }

  const parsed = orderCreateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid", issues: parsed.error.issues }, { status: 422, headers: CORS });
  }

  try {
    const created = await createOrder(parsed.data);
    // Conta dividida flexível: token de quem abriu (edita valores) + link de cada parte.
    const ownerToken = (created as { splitOwnerToken?: string }).splitOwnerToken;
    const split = ownerToken
      ? {
          ownerToken,
          shares: created.splitShares.map((s) => ({
            personIndex: s.personIndex,
            code: s.code,
            amount: Number(s.amount),
            label: s.label,
          })),
        }
      : undefined;
    return Response.json({ order: toClientOrder(created), ...(split ? { split } : {}) }, { status: 201, headers: CORS });
  } catch (e) {
    // Bar fechado agora → 409 { error: "closed" } (o app mostra o aviso).
    if (isClosedError(e)) {
      return Response.json({ error: "closed" }, { status: 409, headers: CORS });
    }
    // Abaixo do consumo mínimo (bar no modo "bloquear") → 422 { error: "minOrder" }.
    if (isMinOrderError(e)) {
      return Response.json({ error: "minOrder" }, { status: 422, headers: CORS });
    }
    // Cupom inválido (errado, de outro dia, parceiro desativado) → 422 { error: "coupon" }.
    if (isCouponError(e)) {
      return Response.json({ error: "coupon" }, { status: 422, headers: CORS });
    }
    // Plano de conta dividida inválido (soma, mínimo, itens…) → 422 com o código.
    if (e instanceof OrderError && e.code.startsWith("split_")) {
      return Response.json({ error: e.code }, { status: 422, headers: CORS });
    }
    // Item que não bate com o cardápio do bar (inventado, pausado, preço adulterado não importa: o preço é do cardápio).
    if (e instanceof OrderError && e.code === "itemUnavailable") {
      return Response.json({ error: "itemUnavailable" }, { status: 409, headers: CORS });
    }
    if (e instanceof KitchenClosedError) {
      return Response.json({ error: "kitchenClosed" }, { status: 409, headers: CORS });
    }
    return Response.json({ error: "failed" }, { status: 500, headers: CORS });
  }
}

/**
 * GET /api/public/orders?ids=a,b,c
 * Status dos pedidos que o cliente guardou localmente (aba Pedidos + tela do Pix).
 * Reconcilia no gateway os que ainda estão AWAITING_PAYMENT — assim que o Pix é
 * pago, o pedido vira "em produção" (idempotente; `reconcileOrder` só chama a
 * Pagar.me quando faz sentido).
 */
export async function GET(req: Request): Promise<Response> {
  const idsParam = new URL(req.url).searchParams.get("ids") ?? "";
  const ids = idsParam.split(",").map((s) => s.trim()).filter(Boolean);
  if (!ids.length) {
    return Response.json({ orders: [] }, { headers: CORS });
  }

  await Promise.allSettled(ids.map((id) => reconcileOrder(id)));
  const rows = await getOrdersByIds(ids);
  return Response.json({ orders: rows.map(toClientOrder) }, { headers: CORS });
}

/**
 * DELETE /api/public/orders?id=xxx
 * Cancela um pedido AINDA não pago (AWAITING_PAYMENT) — o app chama isto quando
 * o cliente edita o pedido: o antigo é descartado e um novo criado no lugar.
 * `ok:false` se já não estava aguardando (ex.: já foi pago).
 */
export async function DELETE(req: Request): Promise<Response> {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!id) return Response.json({ ok: false, error: "invalid" }, { status: 422, headers: CORS });
  const ok = await cancelPendingOrder(id);
  return Response.json({ ok }, { headers: CORS });
}
