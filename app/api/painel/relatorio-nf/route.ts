import { getSession } from "@/lib/auth/session";
import { verifyReportToken } from "@/lib/auth/report-link";
import { loadInvoiceReport } from "@/lib/db/invoice-report";
import { invoiceReportCsv } from "@/lib/domain/invoice-report";

/** Planilha do relatório para nota fiscal (CSV que o Excel abre direto).
 *  GET ?de=YYYY-MM-DD&ate=YYYY-MM-DD — sessão do estabelecimento; ou ?t= (link do
 *  conector de IA), que já carrega bar + período e ignora de/ate da URL. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const t = url.searchParams.get("t");
  let estId: string;
  let from: string;
  let to: string;
  if (t) {
    const g = await verifyReportToken(t);
    if (!g) return new Response("unauthorized", { status: 401 });
    ({ establishmentId: estId, from, to } = g);
  } else {
    const s = await getSession();
    if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) {
      return new Response("unauthorized", { status: 401 });
    }
    estId = s.establishmentId;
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
