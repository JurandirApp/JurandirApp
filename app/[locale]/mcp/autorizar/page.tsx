import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { prisma } from "@/lib/db/prisma";
import { validateAuthorizeParams } from "@/lib/mcp/authorize";
import { AuthorizeForm } from "@/components/mcp/AuthorizeForm";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "mcpAuth" });
  return { title: t("metaTitle"), robots: { index: false } };
}

export default async function McpAuthorizePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "mcpAuth" });

  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    if (typeof v === "string") sp.set(k, v);
  }
  const clientId = sp.get("client_id") ?? "";
  const client = clientId ? await prisma.mcpClient.findUnique({ where: { id: clientId } }) : null;
  const v = validateAuthorizeParams(sp, client);

  if (!v.ok || !client) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-page px-6">
        <p className="max-w-sm text-center text-[15px] font-semibold text-ink/70">{t("invalid")}</p>
      </main>
    );
  }
  return <AuthorizeForm clientName={client.name} params={v.params} />;
}
