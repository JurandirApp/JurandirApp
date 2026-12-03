import { authEstablishment } from "@/lib/auth/bearer";
import { listMcpAudit, listMcpConnections, revokeMcpConnection } from "@/lib/db/mcp";
import { mcpResource } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** GET — "Conexões com IA" do bar logado (app): endereço do conector (o mesmo
 *  resource do OAuth), assistentes conectados e histórico do que alteraram. */
export async function GET(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s?.establishmentId) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
  const [conns, audit] = await Promise.all([listMcpConnections(s.establishmentId), listMcpAudit(s.establishmentId)]);
  return Response.json(
    {
      connectorUrl: mcpResource(),
      connections: conns.map((c) => ({
        id: c.id,
        clientName: c.clientName,
        createdAt: iso(c.createdAt),
        lastUsedAt: iso(c.lastUsedAt),
        revokedAt: iso(c.revokedAt),
      })),
      audit: audit.map((a) => ({ tool: a.tool, summary: a.summary, clientName: a.clientName, createdAt: iso(a.createdAt) })),
    },
    { headers: CORS },
  );
}

/** POST `{ connectionId }` — desconecta o assistente (só do bar logado). */
export async function POST(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s?.establishmentId) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
  let id: unknown;
  try {
    id = ((await req.json()) as { connectionId?: unknown } | null)?.connectionId;
  } catch {
    id = undefined;
  }
  if (typeof id !== "string" || !id || id.length > 100) {
    return Response.json({ error: "invalid" }, { status: 400, headers: CORS });
  }
  const ok = await revokeMcpConnection(s.establishmentId, id);
  return Response.json(ok ? { ok: true } : { error: "not found" }, { status: ok ? 200 : 404, headers: CORS });
}
