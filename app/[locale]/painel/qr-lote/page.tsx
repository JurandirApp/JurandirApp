import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { getSession } from "@/lib/auth/session";
import { verifyPrintToken } from "@/lib/auth/print-link";
import { getEstablishment, listPanelQrSpots } from "@/lib/db/panel";
import { qrUrl } from "@/lib/panel/helpers";
import { qrSvg } from "@/lib/qr/encode";
import { BEACH_TYPES } from "@/lib/data/admin";
import { formatWeekly, labelLocale, normalizeWeekly } from "@/lib/domain/schedule";
import { QrTentStudio } from "@/components/panel/qr/QrTentStudio";
import { normalizeQrTentConfig } from "@/lib/domain/qr-tent";
import { Fredoka } from "next/font/google";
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

// Fonte do design do display (Claude Design "Cardapio QR Jurandir").
const fredoka = Fredoka({ subsets: ["latin"], weight: ["500", "600", "700"], display: "block" });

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
  searchParams: Promise<{ mesa?: string; t?: string }>;
}) {
  const { locale } = await params;
  const { mesa, t: printToken } = await searchParams;
  setRequestLocale(locale);
  // Painel web: sessão do estabelecimento. App: link temporário (`?t=`) pedido
  // em /api/public/establishment/qr-print-link (o navegador do celular não tem
  // a sessão do site).
  const fromLink = await verifyPrintToken(printToken);
  const session = fromLink ? null : await getSession();
  const estId =
    fromLink ?? (session?.role === "ESTABLISHMENT" && session.establishmentId ? session.establishmentId : null);
  if (!estId) {
    redirect({ href: "/login", locale });
    return null;
  }
  const est = await getEstablishment(estId);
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
  const hours = tentHours(
    formatWeekly(week, { labels: [...days.labels], and: days.and, allClosed: "" }),
    labelLocale(locale),
  );
  const address = [est.address, est.city].filter(Boolean).join("\n") || null;
  const defaults = {
    headline1: t("tentHeadline1"),
    headline2: t("tentHeadline2"),
    bubble: t("tentBubble"),
    address,
    hours,
  };

  return (
    <div className="min-h-screen bg-white px-6 py-6 text-ink print:p-0">
      {/* A4 sem margem: 4 displays A6 (2 × 2) por folha, cores de fundo mantidas. */}
      <style>{`@media print { @page { size: A4; margin: 0; } html, body { background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; } .qr-sheet { width: 210mm; } }`}</style>
      <div className="mx-auto mb-6 flex max-w-[1000px] flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          {!fromLink && (
            <Link
              href="/painel"
              className="mb-1 inline-flex items-center gap-1 text-sm font-semibold text-ink/60 no-underline"
            >
              <Icon name="arrow_back" size={16} />
              {t("batchBack")}
            </Link>
          )}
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
        <QrTentStudio
          cards={cards}
          saved={normalizeQrTentConfig(est.qrTent)}
          defaults={defaults}
          estName={est.name}
          logoImg={est.logoImg}
          fontFamily={`${fredoka.style.fontFamily}, system-ui, sans-serif`}
          printToken={fromLink ? printToken : undefined}
        />
      )}
    </div>
  );
}

/** Horário no estilo do design: "qua a dom" / "18h às 1h" (um grupo = 2 linhas;
 *  vários grupos = uma linha cada). Vazio → null. */
function tentHours(summary: string, loc: "pt" | "en" | "es"): string | null {
  if (!summary) return null;
  const to = { pt: " a ", en: " to ", es: " a " }[loc];
  const at = { pt: " às ", en: " – ", es: " a " }[loc];
  const groups = summary.split(" · ").map((g) => {
    const sp = g.indexOf(" ");
    const daysPart = sp > 0 ? g.slice(0, sp).replace("–", to) : g;
    const timePart = sp > 0 ? g.slice(sp + 1).replace(/–/g, at) : "";
    return { daysPart, timePart };
  });
  if (groups.length === 1) return [groups[0].daysPart, groups[0].timePart].filter(Boolean).join("\n");
  return groups.map((g) => `${g.daysPart} ${g.timePart}`.trim()).join("\n");
}
