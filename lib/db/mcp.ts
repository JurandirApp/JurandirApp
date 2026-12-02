import { prisma } from "./prisma";

export type McpConnectionRow = {
  id: string;
  clientName: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

/** Conexões de IA do bar: ativas primeiro; revogadas dos últimos 30 dias depois. */
export async function listMcpConnections(establishmentId: string): Promise<McpConnectionRow[]> {
  const rows = await prisma.mcpConnection.findMany({
    where: {
      establishmentId,
      OR: [{ revokedAt: null }, { revokedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }],
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, clientName: true, createdAt: true, lastUsedAt: true, revokedAt: true },
  });
  return [...rows].sort((a, b) => Number(a.revokedAt != null) - Number(b.revokedAt != null));
}

export async function revokeMcpConnection(establishmentId: string, id: string): Promise<boolean> {
  const r = await prisma.mcpConnection.updateMany({
    where: { id, establishmentId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return r.count > 0;
}

export type McpAuditRow = { tool: string; summary: string; clientName: string; createdAt: Date };

export async function listMcpAudit(establishmentId: string, limit = 100): Promise<McpAuditRow[]> {
  const rows = await prisma.mcpAuditLog.findMany({
    where: { establishmentId },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { tool: true, summary: true, createdAt: true, connection: { select: { clientName: true } } },
  });
  return rows.map((r) => ({ tool: r.tool, summary: r.summary, createdAt: r.createdAt, clientName: r.connection.clientName }));
}
