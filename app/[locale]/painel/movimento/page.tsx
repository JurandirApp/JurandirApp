import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { getSession } from "@/lib/auth/session";
import { getEstablishment } from "@/lib/db/panel";
import { loadDailyMovement } from "@/lib/db/daily-movement";
import { movementMethodText } from "@/lib/domain/daily-movement";
import { brDateTime, type MethodKey } from "@/lib/domain/invoice-report";
import { money } from "@/lib/panel/helpers";
import { Icon } from "@/components/ui/Icon";
import { PrintButton } from "../qr-lote/PrintButton";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "panel.movement" });
  return { title: t("title"), robots: { index: false } };
}

/** Versão de impressão do movimento diário ("Imprimir" → Salvar como PDF). */
export default async function MovimentoPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ data?: string }>;
}) {
  const { locale } = await params;
  const { data } = await searchParams;
  setRequestLocale(locale);
  const session = await getSession();
  const estId = session?.role === "ESTABLISHMENT" ? session.establishmentId : null;
  const est = estId ? await getEstablishment(estId) : null;
  if (!est) {
    redirect({ href: "/login", locale });
    return null;
  }
  const t = await getTranslations({ locale, namespace: "panel.movement" });
  const m = await loadDailyMovement(est.id, data);
  const s = m.summary;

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
        <h1 className="m-0 font-display text-xl font-extrabold">{t("title")}</h1>
        <p className="m-0 mt-1 text-ink/60">
          {est.name} · {m.date.split("-").reverse().join("/")}
        </p>

        <table className="mt-4 w-full border-collapse">
          <tbody>
            <Row k={t("orders")} v={String(s.orders)} />
            <Row k={t("subtotal")} v={money(s.subtotal)} />
            <Row k={t("discount")} v={money(s.discount)} />
            <Row k={t("serviceFee")} v={money(s.serviceFee)} />
            <Row k={t("platformFee")} v={money(s.platformFee)} />
            <Row k={t("total")} v={money(s.total)} bold />
            <Row k={t("gatewayFee")} v={money(s.gatewayFee)} />
            <Row k={t("net")} v={money(s.net)} bold />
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

        {s.byPartner.length > 0 && (
          <>
            <h2 className="mb-1 mt-5 text-sm font-extrabold">{t("byPartner")}</h2>
            <table className="w-full border-collapse">
              <tbody>
                {s.byPartner.map((p) => (
                  <Row key={p.partner} k={`${p.partner} · ${t("partnerOrders", { n: p.orders })}`} v={money(p.discount)} />
                ))}
              </tbody>
            </table>
          </>
        )}

        <h2 className="mb-1 mt-5 text-sm font-extrabold">{t("ordersTitle")}</h2>
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="border-b-2 border-ink text-left">
              <th className="py-1 pr-2">{t("colTime")}</th>
              <th className="py-1 pr-2">{t("colOrder")}</th>
              <th className="py-1 pr-2">{t("colWaiter")}</th>
              <th className="py-1 pr-2">{t("colPayment")}</th>
              <th className="py-1 text-right">{t("colTotal")}</th>
            </tr>
          </thead>
          <tbody>
            {m.rows.map((r) => (
              <tr key={r.id} className="break-inside-avoid border-b border-ink/15">
                <td className="py-1 pr-2">{brDateTime(r.at).time}</td>
                <td className="py-1 pr-2">
                  #{r.number} · {r.table}
                </td>
                <td className="py-1 pr-2">{r.waiters.join(", ") || "—"}</td>
                <td className="py-1 pr-2">
                  {movementMethodText(r)}
                  {r.couponPartner ? ` · ${t("coupon")} ${r.couponPartner}` : ""}
                </td>
                <td className="py-1 text-right font-bold">{money(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <p className="mt-5 text-[11px] text-ink/55">{t("hint")}</p>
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
