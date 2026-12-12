import { PUBLIC_READ_CACHE } from "@/lib/app/public-cache";
import { minOrderOf } from "@/lib/domain/min-order";
import { listEstablishments } from "@/lib/db/establishments";
import { toAppPayments, toOpenFields } from "@/lib/app/adapters";
import { tunaPublicReadiness } from "@/lib/payments/tuna-public";
import { labelLocale } from "@/lib/domain/schedule";
import { listActiveMenuForKinds } from "@/lib/db/menu";
import { menuKinds, type KindMenuItem } from "@/lib/domain/menu-kinds";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/**
 * GET /api/public/establishments
 * Lista pública (card da Home/Buscar): nome, local, culinária, pedidos, rating.
 * Só estabelecimentos ativos; sem segredos.
 * `?lang=en` / `?lang=es` traduz o `nextOpenLabel` (padrão pt).
 */
export async function GET(req: Request): Promise<Response> {
  const lang = labelLocale(new URL(req.url).searchParams.get("lang"));
  const ests = (await listEstablishments()).filter((e) => e.status === "ACTIVE");
  // Prontidão da Tuna: modo + chave dos cartões lidos uma vez pra lista toda.
  const tunaOf = await tunaPublicReadiness(ests);
  // Categorias da Home ("Cervejas", "Porções"…) que cada bar tem no cardápio.
  const menuByEst = new Map<string, KindMenuItem[]>();
  for (const r of await listActiveMenuForKinds(ests.map((e) => e.id))) {
    const list = menuByEst.get(r.establishmentId) ?? [];
    list.push(r);
    menuByEst.set(r.establishmentId, list);
  }
  const now = new Date();
  const establishments = ests.map((e) => ({
    id: e.id,
    slug: e.slug,
    name: e.name,
    location: [e.neighborhood, e.city].filter(Boolean).join(", "),
    cuisine: e.cuisine ?? e.type,
    orders: e.rankingOrders,
    rating: e.rating == null ? null : Number(e.rating),
    open: e.status === "ACTIVE",
    // Aberto AGORA pelo horário semanal (fuso de SP); sem horário → true.
    // `nextOpenLabel` só vem quando fechado ("Abre hoje às 18:00").
    ...toOpenFields(e.weeklyHours, now, lang),
    // Taxas reais do bar (o checkout do app usa pra mostrar o total certo).
    platformFeePct: e.platformFeePct,
    serviceFeePct: e.serviceFeePct,
    // Coordenadas p/ ordenar por proximidade no app (null = sem geocode ainda).
    lat: e.lat ?? null,
    lng: e.lng ?? null,
    // Imagens do bar (thumb dos cards). logo = quadrado; cover = capa.
    logo: e.logoImg ?? null,
    cover: e.coverImg ?? null,
    // Consumo mínimo por pedido (null = desligado) — aviso/bloqueio no cardápio.
    minOrder: minOrderOf(e),
    // Cupom diário de parceiros ligado → o app mostra "Tenho um cupom".
    coupon: Boolean(e.couponEnabled),
    ...toAppPayments({ ...e, tuna: tunaOf(e) }),
    // Filtro "O que vai ser hoje?" da Home: ex. ["beers", "portions"].
    kinds: menuKinds(menuByEst.get(e.id) ?? []),
  }));

  return Response.json({ establishments }, { headers: { ...CORS, ...PUBLIC_READ_CACHE } });
}
