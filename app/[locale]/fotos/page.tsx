import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { prisma } from "@/lib/db/prisma";
import { resolvePhotoLink } from "@/lib/mcp/photo-link";
import { PhotoUploadList } from "@/components/mcp/PhotoUploadList";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "photoLink" });
  return { title: t("metaTitle"), robots: { index: false } };
}

export default async function PhotoLinkPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "photoLink" });
  const { t: token } = await searchParams;
  const link = await resolvePhotoLink(token);

  if (!link || !token) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-page px-6">
        <p className="max-w-sm text-center text-[15px] font-semibold text-ink/70">{t("expired")}</p>
      </main>
    );
  }

  const [est, items] = await Promise.all([
    prisma.establishment.findUnique({ where: { id: link.establishmentId }, select: { name: true, logoImg: true, coverImg: true } }),
    prisma.menuItem.findMany({
      where: { establishmentId: link.establishmentId },
      orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, photo: true, category: true, subcategory: true },
    }),
  ]);

  return (
    <PhotoUploadList
      token={token}
      barName={est?.name ?? ""}
      items={items}
      estImages={{ logo: est?.logoImg ?? null, cover: est?.coverImg ?? null }}
    />
  );
}
