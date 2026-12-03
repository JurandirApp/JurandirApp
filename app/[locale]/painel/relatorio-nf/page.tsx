import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { getSession } from "@/lib/auth/session";
import { verifyReportToken } from "@/lib/auth/report-link";
import { verifyPrintToken } from "@/lib/auth/print-link";
import { getEstablishment } from "@/lib/db/panel";
import { loadInvoiceReport } from "@/lib/db/invoice-report";
import { brDateTime, methodText, type MethodKey } from "@/lib/domain/invoice-report";
import { money } from "@/lib/panel/helpers";
import { Icon } from "@/components/ui/Icon";
import { PrintButton } from "../qr-lote/PrintButton";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "panel.invoice" });
  return { title: t("title"), robots: { index: false } };
}

const brDate = (ymd: string) => ymd.split("-").reverse().join("/");

/** Versão de impressão do relatório para nota fiscal ("Imprimir" → Salvar como PDF). */
export default async function RelatorioNfPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ de?: string; ate?: string; t?: string }>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  // ?t= do conector de IA: bar + período vêm do token. ?t= do app: só o bar
  // vem do token (período na URL). Sem ?t=: sessão do painel.
  const grant = sp.t ? await verifyReportToken(sp.t) : null;
  let estId: string;
  let de: string;
  let ate: string;
  if (grant) {
    ({ establishmentId: estId, from: de, to: ate } = grant);
  } else {
    const fromLink = sp.t ? await verifyPrintToken(sp.t, "invoice-report") : null;
    const session = fromLink || sp.t ? null : await getSession();
    const id =
      fromLink ?? (session?.role === "ESTABLISHMENT" && session.establishmentId ? session.establishmentId : null);
    if (!id) {
      redirect({ href: "/login", locale });
      return null;
    }
    estId = id;
    de = sp.de ?? "";
    ate = sp.ate ?? "";
  }
  // Aberto por link (app ou IA): sem "voltar ao painel" — não há sessão.
  const viaLink = Boolean(sp.t);
  const est = await getEstablishment(estId);
  if (!est) {
    redirect({ href: "/login", locale });
    return null;
  }
  const t = await getTranslations({ locale, namespace: "panel.invoice" });
  let report;
  try {
    report = await loadInvoiceReport(est.id, de, ate);
  } catch {
    return <p className="p-8 text-sm">{t("errRange")}</p>;
  }
  const s = report.summary;
  const period = de === ate ? brDate(de) : `${brDate(de)} – ${brDate(ate)}`;

  return (
    <div className="min-h-screen bg-white px-6 py-6 text-[13px] text-ink print:p-0">
      <style>{`@media print { @page { size: A4; margin: 12mm; } }`}</style>
      <div className="mx-auto mb-5 flex max-w-[900px] flex-wrap items-center justify-between gap-3 print:hidden">
        {viaLink ? (
          <span />
        ) : (
          <Link href="/painel" className="inline-flex items-center gap-1 text-sm font-semibold text-ink/60 no-underline">
            <Icon name="arrow_back" size={16} />
            {t("back")}
          </Link>
        )}
        <PrintButton label={t("print")} />
      </div>

      <div className="mx-auto max-w-[900px]">
        <h1 className="m-0 font-display text-xl font-extrabold">{t("title")}</h1>
        <p className="m-0 mt-1 text-ink/60">
          {est.name} · {t("period")}: {period}
        </p>

        <table className="mt-4 w-full border-collapse">
          <tbody>
            <Row k={t("statOrders")} v={String(s.orders)} />
            <Row k={t("statItems")} v={money(s.subtotal)} />
            <Row k={t("serviceFee")} v={money(s.serviceFee)} />
            <Row k={t("platformFee")} v={money(s.platformFee)} />
            <Row k={t("statTotal")} v={money(s.total)} bold />
            <Row k={t("statPending")} v={`${s.pending} / ${s.orders}`} />
          </tbody>
        </table>

        <h2 className="mb-1 mt-5 text-sm font-extrabold">{t("byMethod")}</h2>
        <table className="w-full border-collapse">
          <tbody>
            {(Object.keys(s.byMethod) as MethodKey[])
              .filter((k) => s.byMethod[k] > 0)
              .map((k) => (
                <Row key={k} k={t(`method.${k}`)} v={money(s.byMethod[k])} />
              ))}
          </tbody>
        </table>

        <h2 className="mb-1 mt-5 text-sm font-extrabold">{t("byProduct")}</h2>
        <table className="w-full border-collapse">
          <tbody>
            {s.byProduct.map((p) => (
              <Row
                key={p.name}
                k={`${p.qty}× ${p.name}${p.fiscal?.ncm ? ` · NCM ${p.fiscal.ncm}` : ""}${p.fiscal?.cfop ? ` · CFOP ${p.fiscal.cfop}` : ""}`}
                v={money(p.amount)}
              />
            ))}
          </tbody>
        </table>

        <h2 className="mb-1 mt-5 text-sm font-extrabold">{t("ordersTitle")}</h2>
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="border-b-2 border-ink text-left">
              <th className="py-1 pr-2">{t("colWhen")}</th>
              <th className="py-1 pr-2">{t("colOrder")}</th>
              <th className="py-1 pr-2">{t("colItems")}</th>
              <th className="py-1 pr-2">{t("colPayment")}</th>
              <th className="py-1 pr-2 text-right">{t("colTotal")}</th>
              <th className="py-1">{t("colInvoice")}</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r) => {
              const { date, time } = brDateTime(r.at);
              return (
                <tr key={r.id} className="break-inside-avoid border-b border-ink/15 align-top">
                  <td className="whitespace-nowrap py-1 pr-2">
                    {date} {time}
                  </td>
                  <td className="whitespace-nowrap py-1 pr-2">
                    #{r.number} · {r.table}
                  </td>
                  <td className="py-1 pr-2">
                    {r.items.map((i, k) => (
                      <div key={k}>
                        {i.qty}× {i.name} ({money(i.amount)})
                      </div>
                    ))}
                  </td>
                  <td className="py-1 pr-2">{methodText(r)}</td>
                  <td className="whitespace-nowrap py-1 pr-2 text-right font-bold">{money(r.total)}</td>
                  <td className="py-1">{r.issuedBy === "auto" ? t("issuedAuto") : r.issued ? t("issued") : t("pending")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <p className="mt-5 text-[11px] text-ink/55">{t("disclaimer")}</p>
      </div>
    </div>
  );
}

function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return (
    <tr className="border-b border-ink/10">
      <td className="py-1 pr-4">{k}</td>
      <td className={`py-1 text-right ${bold ? "font-extrabold" : "font-semibold"}`}>{v}</td>
    </tr>
  );
}
