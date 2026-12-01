import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { refreshShareView } from "@/lib/db/split";
import { getEstablishmentBySlug } from "@/lib/db/establishments";
import { tunaPublicReadiness } from "@/lib/payments/tuna-public";
import { toAppEstablishment } from "@/lib/app/adapters";
import { SharePayView } from "@/components/app/SharePayView";

// Página pública de UMA parte da conta dividida (link/QR que quem abriu a conta
// compartilha). Quem paga não informa nada sobre si; o valor vem do servidor.

export const dynamic = "force-dynamic";

const cleanCode = (raw: string) => {
  const c = String(raw ?? "").trim().toUpperCase();
  return /^[A-Z2-9]{6}$/.test(c) ? c : null;
};

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const code = cleanCode((await params).code);
  const view = code ? await refreshShareView(code).catch(() => null) : null;
  // Só o nome do bar — nunca dados de quem abriu ou de quem paga.
  return { title: view?.est.name ?? "Jurandir", robots: { index: false, follow: false } };
}

export default async function SharePayPage({ params }: { params: Promise<{ locale: string; code: string }> }) {
  const { locale, code: raw } = await params;
  setRequestLocale(locale);
  const code = cleanCode(raw);
  const view = code ? await refreshShareView(code).catch(() => null) : null;

  // Cartão só pela Tuna (e com a Tuna pronta no bar): mesma regra do cardápio.
  let card = { credit: false, debit: false };
  if (view) {
    const dbEst = await getEstablishmentBySlug(view.est.slug);
    if (dbEst) {
      const tunaOf = await tunaPublicReadiness([dbEst]);
      const appEst = toAppEstablishment({ ...dbEst, tuna: tunaOf(dbEst) }, new Date(), locale);
      card = { credit: appEst.gateways.credit === "TUNA", debit: appEst.gateways.debit === "TUNA" };
    }
  }

  return <SharePayView code={code ?? ""} initial={view} card={card} />;
}
