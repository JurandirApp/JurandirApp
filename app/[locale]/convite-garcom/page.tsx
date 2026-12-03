import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { prisma } from "@/lib/db/prisma";
import { findValidInvite } from "@/lib/db/waiter-invites";
import { WaiterInviteForm } from "@/components/mcp/WaiterInviteForm";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "waiterInvite" });
  return { title: t("metaTitle"), robots: { index: false } };
}

/** Convite de garçom (criado pelo assistente de IA): o garçom escolhe login e senha. */
export default async function WaiterInvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "waiterInvite" });
  const { t: token } = await searchParams;
  const inv = await findValidInvite(token);
  if (!inv || !token) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-page px-6">
        <p className="max-w-sm text-center text-[15px] font-semibold text-ink/70">{t("expired")}</p>
      </main>
    );
  }
  const est = await prisma.establishment.findUnique({ where: { id: inv.establishmentId }, select: { name: true } });
  return <WaiterInviteForm token={token} name={inv.name} barName={est?.name ?? ""} />;
}
