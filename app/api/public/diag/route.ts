import { prisma } from "@/lib/db/prisma";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/**
 * GET /api/public/diag?ev=...&... — diagnóstico do app (sem dados pessoais).
 * Usado pela rede de segurança do crash de abertura no iOS 27 (SynchronizeShim no
 * AppDelegate): quando ela dispara, o app manda a classe que chamou `synchronize`
 * + a pilha. Só registra no log da Vercel — buscar por "[diag]" nos Runtime Logs.
 * Erros de conexão do app Android/iOS (`ev=net_error|net_timeout`) também vão
 * pra tabela DiagEvent.
 */
export async function GET(req: Request): Promise<Response> {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  // corta valores longos pra não poluir o log
  for (const k of Object.keys(params)) params[k] = String(params[k]).slice(0, 2000);
  console.log("[diag]", JSON.stringify(params));
  // Erros de conexão do app (ev "net_*") ficam guardados no banco — o log da
  // Vercel (plano grátis) só guarda 1 h.
  if (typeof params.ev === "string" && params.ev.startsWith("net_")) {
    const { ev, ...data } = params;
    try {
      await prisma.diagEvent.create({ data: { ev: ev.slice(0, 40), data } });
    } catch {
      /* diagnóstico nunca derruba nada */
    }
  }
  return new Response(null, { status: 204, headers: CORS });
}
