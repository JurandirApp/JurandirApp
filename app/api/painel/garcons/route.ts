import { getSession } from "@/lib/auth/session";
import { loadWaiterReport } from "@/lib/db/waiter-report";
import { periodFileTag, periodFromQuery, periodLabelPt } from "@/lib/domain/report-period";
import { waiterReportCsv } from "@/lib/domain/waiter-report";

/** Planilha do relatório dos garçons (10% por garçom), CSV que o Excel abre direto.
 *  GET ?periodo=hoje|ontem|d7 ou ?de=YYYY-MM-DD&ate=YYYY-MM-DD [&garcom=id] —
 *  sessão do estabelecimento. */
export async function GET(req: Request) {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) {
    return new Response("unauthorized", { status: 401 });
  }
  const url = new URL(req.url);
  const period = periodFromQuery((k) => url.searchParams.get(k));
  const waiterId = url.searchParams.get("garcom") || null;
  try {
    const report = await loadWaiterReport(s.establishmentId, period, waiterId);
    return new Response(waiterReportCsv(report, periodLabelPt(period)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="garcons-${periodFileTag(period)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("failed", { status: 500 });
  }
}
