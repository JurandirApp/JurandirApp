import { getSession } from "@/lib/auth/session";
import { verifyReportToken } from "@/lib/auth/report-link";
import { verifyPrintToken } from "@/lib/auth/print-link";
import { loadInvoiceReport } from "@/lib/db/invoice-report";
import { invoiceReportCsv } from "@/lib/domain/invoice-report";

/** Planilha do relatório para nota fiscal (CSV que o Excel abre direto).
 *  GET ?de=YYYY-MM-DD&ate=YYYY-MM-DD — sessão do estabelecimento; ou ?t=:
 *  link do conector de IA (bar + período no token, ignora de/ate) ou link
 *  temporário do app (bar no token, período de/ate na URL). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const t = url.searchParams.get("t");
  let estId: string;
  let from: string;
  let to: string;
  const grant = t ? await verifyReportToken(t) : null;
  if (grant) {
    ({ establishmentId: estId, from, to } = grant);
  } else {
    const fromLink = t ? await verifyPrintToken(t, "invoice-report") : null;
    if (t && !fromLink) return new Response("unauthorized", { status: 401 });
    const s = fromLink ? null : await getSession();
    const id = fromLink ?? (s?.role === "ESTABLISHMENT" && s.establishmentId ? s.establishmentId : null);
    if (!id) return new Response("unauthorized", { status: 401 });
    estId = id;
    from = url.searchParams.get("de") ?? "";
    to = url.searchParams.get("ate") ?? "";
  }
  try {
    const report = await loadInvoiceReport(estId, from, to);
    const name = from === to ? `vendas-${from}.csv` : `vendas-${from}-a-${to}.csv`;
    return new Response(invoiceReportCsv(report), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const bad = e instanceof Error && e.message === "invalid_range";
    return new Response(bad ? "invalid_range" : "failed", { status: bad ? 400 : 500 });
  }
}
