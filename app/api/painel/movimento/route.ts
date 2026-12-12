import { getSession } from "@/lib/auth/session";
import { getEstablishment } from "@/lib/db/panel";
import { loadDailyMovement } from "@/lib/db/daily-movement";
import { dailyMovementCsv } from "@/lib/domain/daily-movement";

/** Planilha do movimento diário (CSV que o Excel abre direto).
 *  GET ?data=YYYY-MM-DD (vazio = hoje) — sessão do estabelecimento. */
export async function GET(req: Request) {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) {
    return new Response("unauthorized", { status: 401 });
  }
  const date = new URL(req.url).searchParams.get("data");
  try {
    const est = await getEstablishment(s.establishmentId);
    const m = await loadDailyMovement(s.establishmentId, date);
    return new Response(dailyMovementCsv(m, est?.name ?? ""), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="movimento-${m.date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("failed", { status: 500 });
  }
}
