import { authEstablishment } from "@/lib/auth/bearer";
import { listMenu, upsertMenuItem, deleteMenuItem } from "@/lib/db/menu";
import { toPanelMenuItem } from "@/lib/panel/adapters";
import { MenuCategoryError } from "@/lib/db/menu-taxonomy";
import { effectiveTaxonomy, sortByTaxonomy } from "@/lib/domain/menu-taxonomy";
import { prisma } from "@/lib/db/prisma";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/** GET — cardápio real do estabelecimento logado (inclui `active`), na ordem do
 *  cardápio, + `categories`: a lista do bar (categorias e subcategorias ordenadas)
 *  que o formulário do app oferece. */
export async function GET(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
  const [rows, est] = await Promise.all([
    listMenu(s.establishmentId!),
    prisma.establishment.findUnique({ where: { id: s.establishmentId! }, select: { menuTaxonomy: true } }),
  ]);
  const categories = effectiveTaxonomy(est?.menuTaxonomy ?? null, rows);
  const items = sortByTaxonomy(rows, categories).map((m) => ({ ...toPanelMenuItem(m), active: m.active }));
  return Response.json({ items, categories }, { headers: CORS });
}

/** POST — cria ou edita um item. O establishmentId vem SEMPRE do token. */
export async function POST(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid" }, { status: 400, headers: CORS });
  }

  try {
    const item = await upsertMenuItem({
      ...body,
      establishmentId: s.establishmentId!,
    } as Parameters<typeof upsertMenuItem>[0]);
    if (!item) return Response.json({ error: "not found" }, { status: 404, headers: CORS });
    return Response.json({ item: { ...toPanelMenuItem(item), active: item.active } }, { headers: CORS });
  } catch (e) {
    // Categoria fora da lista do bar → o app mostra "escolha uma categoria da lista".
    if (e instanceof MenuCategoryError) return Response.json({ error: e.code }, { status: 422, headers: CORS });
    return Response.json({ error: "invalid" }, { status: 422, headers: CORS });
  }
}

/** DELETE ?id=... — exclui um item do estabelecimento logado. */
export async function DELETE(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!id) return Response.json({ error: "invalid" }, { status: 422, headers: CORS });
  const r = await deleteMenuItem(id, s.establishmentId!);
  return Response.json({ ok: true, deleted: r.count }, { headers: CORS });
}
