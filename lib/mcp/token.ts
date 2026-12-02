import { prisma } from "@/lib/db/prisma";
import {
  MCP_ACCESS_TTL_SEC,
  MCP_REFRESH_TTL_MS,
  randomToken,
  sha256Hex,
  signMcpAccessToken,
  verifyPkceS256,
} from "./oauth";

/** Janela após a rotação em que reapresentar o refresh anterior não revoga (retry benigno). */
export const MCP_REFRESH_GRACE_MS = 60_000;

export type TokenResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; error: "invalid_grant" | "invalid_request" | "unsupported_grant_type" };

async function issue(connectionId: string, establishmentId: string, refresh: string) {
  return {
    access_token: await signMcpAccessToken(connectionId, establishmentId),
    token_type: "Bearer",
    expires_in: MCP_ACCESS_TTL_SEC,
    refresh_token: refresh,
    scope: "estabelecimento",
  };
}

/** grant_type=authorization_code (PKCE S256, código de uso único). */
export async function exchangeCode(f: Record<string, string>): Promise<TokenResult> {
  const { code, code_verifier: verifier, redirect_uri: redirectUri, client_id: clientId } = f;
  if (!code || !verifier || !redirectUri || !clientId) return { ok: false, error: "invalid_request" };

  const row = await prisma.mcpAuthCode.findUnique({ where: { codeHash: sha256Hex(code) } });
  if (
    !row ||
    row.usedAt ||
    row.expiresAt.getTime() <= Date.now() ||
    row.clientId !== clientId ||
    row.redirectUri !== redirectUri ||
    !verifyPkceS256(verifier, row.codeChallenge)
  ) {
    return { ok: false, error: "invalid_grant" };
  }
  // Marca usado de forma atômica (duas trocas simultâneas: só uma vence).
  const used = await prisma.mcpAuthCode.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (used.count === 0) return { ok: false, error: "invalid_grant" };

  const client = await prisma.mcpClient.findUnique({ where: { id: clientId } });
  const refresh = randomToken();
  const conn = await prisma.mcpConnection.create({
    data: {
      establishmentId: row.establishmentId,
      clientId,
      clientName: client?.name ?? "Assistente de IA",
      refreshHash: sha256Hex(refresh),
      refreshExpiresAt: new Date(Date.now() + MCP_REFRESH_TTL_MS),
    },
  });
  return { ok: true, body: await issue(conn.id, row.establishmentId, refresh) };
}

/** grant_type=refresh_token — rotativo; reuso de um refresh antigo revoga a conexão. */
export async function refreshTokens(f: Record<string, string>): Promise<TokenResult> {
  const { refresh_token: presented, client_id: clientId } = f;
  if (!presented) return { ok: false, error: "invalid_request" };
  const hash = sha256Hex(presented);

  const conn = await prisma.mcpConnection.findFirst({ where: { refreshHash: hash } });
  if (!conn) {
    // Refresh já girado sendo reusado = possível vazamento → derruba a conexão.
    // Exceção: logo após a rotação (retry de rede / chamadas paralelas) só recusa.
    const stale = await prisma.mcpConnection.findFirst({ where: { prevRefreshHash: hash } });
    const inGrace = stale?.rotatedAt && Date.now() - stale.rotatedAt.getTime() < MCP_REFRESH_GRACE_MS;
    if (stale && !stale.revokedAt && !inGrace) {
      await prisma.mcpConnection.update({ where: { id: stale.id }, data: { revokedAt: new Date() } });
    }
    return { ok: false, error: "invalid_grant" };
  }
  if (
    conn.revokedAt ||
    conn.refreshExpiresAt.getTime() <= Date.now() ||
    (clientId && conn.clientId !== clientId)
  ) {
    return { ok: false, error: "invalid_grant" };
  }

  // Troca atômica: só gira se o refresh ainda for o atual (duas renovações
  // simultâneas com o mesmo token → só uma vence; a outra recebe invalid_grant).
  const next = randomToken();
  const now = new Date();
  const rotated = await prisma.mcpConnection.updateMany({
    where: { id: conn.id, refreshHash: hash, revokedAt: null },
    data: {
      refreshHash: sha256Hex(next),
      prevRefreshHash: hash,
      rotatedAt: now,
      refreshExpiresAt: new Date(now.getTime() + MCP_REFRESH_TTL_MS),
      lastUsedAt: now,
    },
  });
  if (rotated.count === 0) return { ok: false, error: "invalid_grant" };
  return { ok: true, body: await issue(conn.id, conn.establishmentId, next) };
}
