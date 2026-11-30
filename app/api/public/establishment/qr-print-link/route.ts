import { authEstablishment } from "@/lib/auth/bearer";
import { signPrintToken } from "@/lib/auth/print-link";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/**
 * GET — link temporário (30 min) da folha de displays de mesa (QR) do
 * estabelecimento logado no app. Query: `mesa` (só uma mesa; sem = todas) e
 * `lang` (pt|en|es). Resposta: `{ url }` — o app abre no navegador do celular,
 * onde dá pra personalizar, imprimir ou salvar em PDF (mesmo layout do painel).
 */
export async function GET(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
  const q = new URL(req.url).searchParams;
  const lang = q.get("lang");
  const prefix = lang === "en" || lang === "es" ? `/${lang}` : "";
  const mesa = (q.get("mesa") ?? "").trim().slice(0, 80);
  const token = await signPrintToken(s.establishmentId!);
  const base = new URL(req.url).origin;
  const params = new URLSearchParams({ t: token });
  if (mesa) params.set("mesa", mesa);
  return Response.json({ url: `${base}${prefix}/painel/qr-lote?${params}` }, { headers: CORS });
}
