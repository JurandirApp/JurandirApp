import { getSession } from "@/lib/auth/session";
import { loadInvoiceReport } from "@/lib/db/invoice-report";
import { invoiceReportCsv } from "@/lib/domain/invoice-report";

/** Planilha do relatório para nota fiscal (CSV que o Excel abre direto).
 *  GET ?de=YYYY-MM-DD&ate=YYYY-MM-DD — sessão do estabelecimento. */
export async function GET(req: Request) {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) {
    return new Response("unauthorized", { status: 401 });
  }
  const url = new URL(req.url);
  const from = url.searchParams.get("de") ?? "";
  const to = url.searchParams.get("ate") ?? "";
  try {
    const report = await loadInvoiceReport(s.establishmentId, from, to);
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
