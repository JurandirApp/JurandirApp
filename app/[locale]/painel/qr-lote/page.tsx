import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { getSession } from "@/lib/auth/session";
import { getEstablishment, listPanelQrSpots } from "@/lib/db/panel";
import { qrUrl } from "@/lib/panel/helpers";
import { qrSvg } from "@/lib/qr/encode";
import { BEACH_TYPES } from "@/lib/data/admin";
import { formatWeekly, labelLocale, normalizeWeekly } from "@/lib/domain/schedule";
import { QrTent } from "@/components/panel/qr/QrTent";
import { Icon } from "@/components/ui/Icon";
import { PrintButton } from "./PrintButton";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "panel.qr" });
  return { title: t("batchTitle"), robots: { index: false } };
}

// Dias abreviados (índice 0 = domingo) e conjunção pro horário do rodapé.
const DAYS = {
  pt: { labels: ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"], and: "e" },
  en: { labels: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], and: "and" },
  es: { labels: ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"], and: "y" },
} as const;

/**
 * Folha de impressão dos DISPLAYS de mesa (A6, 4 por A4) de todas as
 * mesas/guarda-sóis do estabelecimento logado — ou só de uma (`?mesa=Mesa 1`).
 * Os QRs são gerados aqui no servidor (SVG nível H, sem API externa); o
 * "Imprimir" do navegador também salva em PDF.
 */
export default async function QrLotePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ mesa?: string }>;
}) {
  const { locale } = await params;
  const { mesa } = await searchParams;
  setRequestLocale(locale);
  const session = await getSession();
  if (session?.role !== "ESTABLISHMENT" || !session.establishmentId) {
    redirect({ href: "/login", locale });
    return null;
  }
  const est = await getEstablishment(session.establishmentId);
  if (!est) {
    redirect({ href: "/login", locale });
    return null;
  }
  const all = await listPanelQrSpots(est.id);
  const spots = mesa ? all.filter((s) => s.label === mesa) : all;
  const t = await getTranslations({ locale, namespace: "panel.qr" });
  const beach = BEACH_TYPES.includes(est.type);
  const cards = spots.map((s) => ({
    id: s.id,
    label: s.label,
    svg: qrSvg(qrUrl(est.slug, s.label), { ecl: "H", margin: 2 }),
  }));
  const days = DAYS[labelLocale(locale)];
  const week = normalizeWeekly(est.weeklyHours);
  const hours = formatWeekly(week, { labels: [...days.labels], and: days.and, allClosed: "" }) || null;
  const address = [est.address, est.city].filter(Boolean).join(" · ") || null;
  const texts = {
    headline1: t("tentHeadline1"),
    headline2: t("tentHeadline2"),
    bubble: t("tentBubble"),
  };

  return (
    <div className="min-h-screen bg-white px-6 py-6 text-ink print:p-0">
      {/* A4 sem margem: 4 displays A6 (2 × 2) por folha, cores de fundo mantidas. */}
      <style>{`@media print { @page { size: A4; margin: 0; } html, body { background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; } .qr-sheet { width: 210mm; } }`}</style>
      <div className="mx-auto mb-6 flex max-w-[1000px] flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <Link
            href="/painel"
            className="mb-1 inline-flex items-center gap-1 text-sm font-semibold text-ink/60 no-underline"
          >
            <Icon name="arrow_back" size={16} />
            {t("batchBack")}
          </Link>
          <h1 className="m-0 font-display text-[22px] font-extrabold">{t("batchTitle")}</h1>
          <p className="m-0 mt-0.5 text-[13px] text-ink/50">
            {t("batchSubtitle", { n: cards.length, name: est.name })}
          </p>
          <p className="m-0 mt-0.5 text-[12px] text-ink/40">{t("tentSize")}</p>
        </div>
        {cards.length > 0 && <PrintButton label={t("batchPrint")} />}
      </div>

      {cards.length === 0 ? (
        <p className="mx-auto max-w-[1000px] text-sm text-ink/50">
          {beach ? t("batchEmptyBeach") : t("batchEmptyTable")}
        </p>
      ) : (
        <div className="qr-sheet mx-auto flex max-w-[1000px] flex-wrap justify-center gap-4 print:max-w-none print:gap-0">
          {cards.map((c) => (
            <QrTent
              key={c.id}
              label={c.label}
              qrSvg={c.svg}
              estName={est.name}
              logoImg={est.logoImg}
              address={address}
              hours={hours}
              texts={texts}
            />
          ))}
        </div>
      )}
    </div>
  );
}
