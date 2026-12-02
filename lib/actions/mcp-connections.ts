"use server";

import { getSession } from "@/lib/auth/session";
import { listMcpAudit, listMcpConnections, revokeMcpConnection } from "@/lib/db/mcp";

async function requireEst(): Promise<string> {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) throw new Error("unauthorized");
  return s.establishmentId;
}

export type McpPanelData = {
  connections: { id: string; clientName: string; createdAt: number; lastUsedAt: number | null; revokedAt: number | null }[];
  audit: { tool: string; summary: string; clientName: string; createdAt: number }[];
};

/** Aba "Conexões com IA": conexões + histórico do bar logado. */
export async function listMcpConnectionsAction(): Promise<McpPanelData> {
  const est = await requireEst();
  const [conns, audit] = await Promise.all([listMcpConnections(est), listMcpAudit(est)]);
  return {
    connections: conns.map((c) => ({
      id: c.id,
      clientName: c.clientName,
      createdAt: c.createdAt.getTime(),
      lastUsedAt: c.lastUsedAt?.getTime() ?? null,
      revokedAt: c.revokedAt?.getTime() ?? null,
    })),
    audit: audit.map((a) => ({ ...a, createdAt: a.createdAt.getTime() })),
  };
}

export async function revokeMcpConnectionAction(id: string): Promise<{ ok: boolean }> {
  const est = await requireEst();
  return { ok: await revokeMcpConnection(est, id) };
}
