import { qstashConfigured } from "@/lib/push/qstash";
import { customerMenu } from "@/lib/domain/menu-taxonomy";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { getEstablishmentBySlug } from "@/lib/db/establishments";
import { listMenu, getPopularItemNames } from "@/lib/db/menu";
import { listQrSpots } from "@/lib/db/qr";
import { toAppEstablishment, toAppMenuItem } from "@/lib/app/adapters";
import { getWalletWebConfig } from "@/lib/payments/wallet-web-env";
import { tunaPublicReadiness } from "@/lib/payments/tuna-public";
import { ClientApp } from "@/components/app/ClientApp";
import { BEACH_TYPES } from "@/lib/data/admin";
import { DEFAULT_LOC_BEACH, DEFAULT_LOC_TABLE } from "@/lib/data/app";
import { isKitchenCategory, kitchenConfigOf, kitchenPublicFields } from "@/lib/domain/kitchen";
import { getSession } from "@/lib/auth/session";
import { canPreview, wantsPreview } from "@/lib/auth/preview";

// Public customer app (Fase 4): establishment + menu are fetched by slug from
// the DB. `local` (from the QR) sets the spot label shown throughout the flow.

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const est = await getEstablishmentBySlug(slug);
  return { title: est?.name ?? "Jurandir" };
}

export default async function ClientAppPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ local?: string; paid?: string; preview?: string }>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const dbEst = await getEstablishmentBySlug(slug);
  if (!dbEst) notFound();
  const tunaOf = await tunaPublicReadiness([dbEst]);
  const kitchen = kitchenConfigOf(dbEst);
  // Página dinâmica (por request): o relógio é o da requisição.
  const now = new Date();
  const appEst = {
    ...toAppEstablishment({ ...dbEst, tuna: tunaOf(dbEst) }, now, locale),
    ...kitchenPublicFields(kitchen, now, locale),
  };
  const [dbMenu, dbSpots, popularNames, wallets] = await Promise.all([
    listMenu(dbEst.id),
    listQrSpots(dbEst.id),
    getPopularItemNames(dbEst.id),
    getWalletWebConfig(appEst),
  ]);

  const beach = BEACH_TYPES.includes(dbEst.type);
  const { local, paid, preview: previewParam } = await searchParams;
  // Modo visualização: só com a sessão do PRÓPRIO bar (ou ADMIN); senão o
  // parâmetro é ignorado e a página é a normal do cliente.
  const preview = wantsPreview(previewParam) && canPreview(await getSession(), dbEst.id);
  const loc = local ?? (beach ? DEFAULT_LOC_BEACH : DEFAULT_LOC_TABLE);
  // Categorias do bar (ordem do painel) + itens em ordem alfabética dentro de cada subcategoria.
  const { items: menuRows, categories } = customerMenu(dbMenu, dbEst.menuTaxonomy);

  return (
    <ClientApp
      est={appEst}
      wallets={wallets}
      menu={menuRows.map((m) => ({ ...toAppMenuItem(m), kitchen: isKitchenCategory(kitchen, m.category) }))}
      categories={categories}
      kitchen={kitchen}
      beach={beach}
      loc={loc}
      spotFromQr={Boolean(local)}
      spots={dbSpots.map((s) => s.label)}
      popularNames={popularNames}
      paidReturn={!preview && Boolean(paid)}
      preview={preview}
      pushKey={pushReady() ? (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null) : null}
    />
  );
}

/** Aviso da cozinha por notificação do navegador: só com VAPID + QStash configurados. */
function pushReady(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && qstashConfigured());
}
