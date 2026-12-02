import { prisma } from "@/lib/db/prisma";
import { validateAuthorizeParams } from "@/lib/mcp/authorize";
import { mcpBaseUrl } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

function pickLocale(req: Request): string {
  const al = (req.headers.get("accept-language") ?? "").toLowerCase();
  if (al.startsWith("en")) return "en";
  if (al.startsWith("es")) return "es";
  return "pt";
}

/**
 * GET /api/mcp/oauth/authorize — valida o pedido do cliente de IA e manda
 * pra tela de login/permissão do Jurandir. Pedido inválido NÃO redireciona
 * pro redirect_uri (pode ser de um atacante): mostra erro em texto.
 */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const clientId = url.searchParams.get("client_id") ?? "";
  const client = clientId ? await prisma.mcpClient.findUnique({ where: { id: clientId } }) : null;
  const v = validateAuthorizeParams(url.searchParams, client);
  if (!v.ok) {
    return new Response(`Pedido de autorização inválido (${v.error}).`, {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const locale = pickLocale(req);
  // Português é o padrão e não leva prefixo (localePrefix "as-needed").
  const target = new URL(`${mcpBaseUrl()}${locale === "pt" ? "" : `/${locale}`}/mcp/autorizar`);
  target.search = url.search;
  return Response.redirect(target.toString(), 302);
}
