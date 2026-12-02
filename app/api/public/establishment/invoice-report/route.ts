import { authEstablishment } from "@/lib/auth/bearer";
import { signPrintToken } from "@/lib/auth/print-link";
import { loadInvoiceReport, setInvoiceIssued } from "@/lib/db/invoice-report";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/**
 * GET ?de=YYYY-MM-DD&ate=YYYY-MM-DD&lang=pt|en|es — relatório para nota fiscal
 * do bar logado no app + links temporários (30 min) da planilha e do PDF, que o
 * app abre no navegador do celular (sem a sessão do site).
 */
export async function GET(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s?.establishmentId) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
  const url = new URL(req.url);
  const from = url.searchParams.get("de") ?? "";
  const to = url.searchParams.get("ate") ?? "";
  const lang = url.searchParams.get("lang");
  const prefix = lang === "en" || lang === "es" ? `/${lang}` : "";
  try {
    const report = await loadInvoiceReport(s.establishmentId, from, to);
    const token = await signPrintToken(s.establishmentId, undefined, "invoice-report");
    const qs = new URLSearchParams({ de: from, ate: to, t: token }).toString();
    return Response.json(
      {
        report,
        sheetUrl: `${url.origin}/api/painel/relatorio-nf?${qs}`,
        pdfUrl: `${url.origin}${prefix}/painel/relatorio-nf?${qs}`,
      },
      { headers: CORS },
    );
  } catch (e) {
    const bad = e instanceof Error && e.message === "invalid_range";
    return Response.json({ error: bad ? "invalid_range" : "failed" }, { status: bad ? 400 : 500, headers: CORS });
  }
}

/** POST { orderIds: string[], issued: boolean } — marca/desmarca "nota emitida". */
export async function POST(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s?.establishmentId) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
  const body = (await req.json().catch(() => null)) as { orderIds?: unknown; issued?: unknown } | null;
  const ids = body?.orderIds;
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string") || typeof body?.issued !== "boolean") {
    return Response.json({ error: "invalid" }, { status: 422, headers: CORS });
  }
  try {
    const count = await setInvoiceIssued(s.establishmentId, ids as string[], body.issued);
    return Response.json({ ok: true, count }, { headers: CORS });
  } catch {
    return Response.json({ error: "invalid" }, { status: 422, headers: CORS });
  }
}
