import { prisma } from "@/lib/db/prisma";
import { verifyMcpAccessToken } from "./oauth";

/** Erro "de negócio" que vira resultado da ferramenta (isError) com a mensagem em português. */
export class McpUserError extends Error {}

export const MCP_WRITES_PER_MINUTE = 60;

/** Contexto de cada chamada: o bar vem SEMPRE do token, nunca da IA. */
export type McpCtx = {
  establishmentId: string;
  connectionId: string;
  audit(tool: string, summary: string): Promise<void>;
  assertWriteBudget(): Promise<void>;
};

export function makeCtx(conn: { id: string; establishmentId: string }): McpCtx {
  return {
    establishmentId: conn.establishmentId,
    connectionId: conn.id,
    async audit(tool, summary) {
      await prisma.mcpAuditLog.create({
        data: { connectionId: conn.id, establishmentId: conn.establishmentId, tool, summary: summary.slice(0, 500) },
      });
    },
    async assertWriteBudget() {
      const n = await prisma.mcpAuditLog.count({
        where: { connectionId: conn.id, createdAt: { gte: new Date(Date.now() - 60_000) } },
      });
      if (n >= MCP_WRITES_PER_MINUTE) {
        throw new McpUserError("Muitas alterações seguidas; aguarde um minuto.");
      }
    },
  };
}

/** Bearer → JWT do MCP → conexão ativa do mesmo bar. Null = 401. */
export async function authenticateMcp(req: Request): Promise<McpCtx | null> {
  const h = req.headers.get("authorization") ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!token) return null;
  const claims = await verifyMcpAccessToken(token);
  if (!claims) return null;
  const conn = await prisma.mcpConnection.findUnique({ where: { id: claims.connectionId } });
  if (!conn || conn.revokedAt || conn.establishmentId !== claims.establishmentId) return null;
  if (!conn.lastUsedAt || Date.now() - conn.lastUsedAt.getTime() > 5 * 60_000) {
    await prisma.mcpConnection
      .update({ where: { id: conn.id }, data: { lastUsedAt: new Date() } })
      .catch(() => {});
  }
  return makeCtx(conn);
}
