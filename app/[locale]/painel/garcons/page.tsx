import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { getSession } from "@/lib/auth/session";
import { getEstablishment } from "@/lib/db/panel";
import { loadWaiterReport } from "@/lib/db/waiter-report";
import { periodFromQuery, periodLabelPt } from "@/lib/domain/report-period";
import { money } from "@/lib/panel/helpers";
import { Icon } from "@/components/ui/Icon";
import { PrintButton } from "../qr-lote/PrintButton";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "panel.garcons" });
  return { title: t("printTitle"), robots: { index: false } };
}

/** Versão de impressão do relatório dos garçons ("Imprimir" → Salvar como PDF). */
export default async function GarconsPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const session = await getSession();
  const estId = session?.role === "ESTABLISHMENT" ? session.establishmentId : null;
  const est = estId ? await getEstablishment(estId) : null;
  if (!est) {
    redirect({ href: "/login", locale });
    return null;
  }
  const t = await getTranslations({ locale, namespace: "panel.garcons" });
  const period = periodFromQuery((k) => sp[k]);
  const waiterId = sp.garcom || null;
  const report = await loadWaiterReport(est.id, period, waiterId);
  const tot = report.totals;

  return (
    <div className="min-h-screen bg-white px-6 py-6 text-[13px] text-ink print:p-0">
      <style>{`@media print { @page { size: A4; margin: 12mm; } }`}</style>
      <div className="mx-auto mb-5 flex max-w-[900px] flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href="/painel" className="inline-flex items-center gap-1 text-sm font-semibold text-ink/60 no-underline">
          <Icon name="arrow_back" size={16} />
          {t("back")}
        </Link>
        <PrintButton label={t("print")} />
      </div>

      <div className="mx-auto max-w-[900px]">
        <h1 className="m-0 font-display text-xl font-extrabold">{t("printTitle")}</h1>
        <p className="m-0 mt-1 text-ink/60">
          {est.name} · {t("period")}: {periodLabelPt(period)}
          {waiterId && report.byWaiter[0] ? ` · ${report.byWaiter[0].name}` : ""}
        </p>

        <h2 className="mb-1 mt-5 text-sm font-extrabold">{t("byWaiter")}</h2>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b-2 border-ink text-left">
              <th className="py-1 pr-2">{t("colWaiter")}</th>
              <th className="py-1 pr-2 text-right">{t("statTables")}</th>
              <th className="py-1 pr-2 text-right">{t("statOrders")}</th>
              <th className="py-1 pr-2 text-right">{t("colSold")}</th>
              <th className="py-1 text-right">{t("colFee")}</th>
            </tr>
          </thead>
          <tbody>
            {report.byWaiter.map((w) => (
              <tr key={w.id} className="border-b border-ink/15">
                <td className="py-1 pr-2">{w.name}</td>
                <td className="py-1 pr-2 text-right">{w.tables}</td>
                <td className="py-1 pr-2 text-right">{w.orders}</td>
                <td className="py-1 pr-2 text-right">{money(w.value)}</td>
                <td className="py-1 text-right font-semibold">{money(w.serviceFee)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-ink font-extrabold">
              <td className="py-1 pr-2">{t("totalRow")}</td>
              <td className="py-1 pr-2 text-right">{tot.tables}</td>
              <td className="py-1 pr-2 text-right">{tot.orders}</td>
              <td className="py-1 pr-2 text-right">{money(tot.value)}</td>
              <td className="py-1 text-right">{money(tot.serviceFee)}</td>
            </tr>
          </tbody>
        </table>

        <h2 className="mb-1 mt-5 text-sm font-extrabold">{t("byTable")}</h2>
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="border-b-2 border-ink text-left">
              <th className="py-1 pr-2">{t("colTable")}</th>
              <th className="py-1 pr-2 text-right">{t("colOrders")}</th>
              <th className="py-1 pr-2 text-right">{t("colSold")}</th>
              <th className="py-1">{t("colWaiter")}</th>
            </tr>
          </thead>
          <tbody>
            {report.byTable.map((tb) => (
              <tr key={tb.label} className="break-inside-avoid border-b border-ink/15">
                <td className="py-1 pr-2">{tb.label}</td>
                <td className="py-1 pr-2 text-right">{tb.orders}</td>
                <td className="py-1 pr-2 text-right">{money(tb.value)}</td>
                <td className="py-1">{tb.waiters.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <p className="mt-5 text-[11px] text-ink/55">{t("reportHint")}</p>
      </div>
    </div>
  );
}
