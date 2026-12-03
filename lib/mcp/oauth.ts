import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/db/prisma";

/**
 * Núcleo OAuth do conector MCP do estabelecimento. Access token = JWT HS256
 * (AUTH_SECRET) com finalidade "mcp", amarrado a uma McpConnection revogável.
 */

export const MCP_ACCESS_TTL_SEC = 60 * 60; // 1 h
export const MCP_REFRESH_TTL_MS = 90 * 24 * 3600e3; // 90 dias
export const MCP_CODE_TTL_MS = 5 * 60e3; // 5 min

/** Domínio do conector (issuer/resource do OAuth e links das ferramentas).
 *  Separado de APP_BASE_URL (usado pelos pagamentos): em produção é sempre o
 *  domínio público jurandir.app.br; MCP_BASE_URL sobrescreve; preview/local
 *  seguem APP_BASE_URL. */
export function mcpBaseUrl(): string {
  const base =
    process.env.MCP_BASE_URL ||
    (process.env.VERCEL_ENV === "production" ? "https://jurandir.app.br" : undefined) ||
    process.env.APP_BASE_URL ||
    "https://jurandir.app.br";
  return base.replace(/\/$/, "");
}

export function mcpResource(): string {
  return `${mcpBaseUrl()}/api/mcp`;
}

function secret(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(s);
}

export function sha256Hex(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** PKCE S256: base64url(sha256(verifier)) === challenge. */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!verifier || !challenge) return false;
  return createHash("sha256").update(verifier).digest("base64url") === challenge;
}

/** https em qualquer host; http só em localhost/127.0.0.1 (clientes locais). */
export function isAllowedRedirectUri(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.protocol === "https:") return true;
  if (u.protocol === "http:") return u.hostname === "localhost" || u.hostname === "127.0.0.1";
  return false;
}

export async function signMcpAccessToken(connectionId: string, establishmentId: string): Promise<string> {
  return new SignJWT({ pur: "mcp", est: establishmentId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(connectionId)
    .setAudience(mcpResource())
    .setIssuedAt()
    .setExpirationTime(`${MCP_ACCESS_TTL_SEC}s`)
    .sign(secret());
}

export async function verifyMcpAccessToken(
  token: string,
): Promise<{ connectionId: string; establishmentId: string } | null> {
  try {
    const { payload } = await jwtVerify(token, secret(), { audience: mcpResource() });
    if (payload.pur !== "mcp" || typeof payload.sub !== "string" || typeof payload.est !== "string") {
      return null;
    }
    return { connectionId: payload.sub, establishmentId: payload.est };
  } catch {
    return null;
  }
}

/** Derruba todas as conexões de IA do bar (ex.: troca de senha). */
export async function revokeAllMcpConnections(establishmentId: string): Promise<number> {
  const r = await prisma.mcpConnection.updateMany({
    where: { establishmentId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return r.count;
}
