"use server";

import { prisma } from "@/lib/db/prisma";
import { verifyPassword } from "@/lib/auth/password";
import { MCP_CODE_TTL_MS, randomToken, sha256Hex } from "@/lib/mcp/oauth";
import type { AuthorizeParams } from "@/lib/mcp/authorize";

export type AuthorizeMcpResult =
  | { ok: true; redirectTo: string }
  | { ok: false; error: "invalidCredentials" | "notEstablishment" | "invalidRequest" };

/**
 * Tela "Permitir acesso": confere login e senha do ESTABELECIMENTO (admin e
 * garçom recusados), cria o código de autorização (5 min, uso único, só o hash
 * no banco) e devolve o redirect para o cliente de IA.
 */
export async function authorizeMcpAction(
  params: AuthorizeParams,
  email: string,
  password: string,
): Promise<AuthorizeMcpResult> {
  // Revalida o cliente: os params vieram do navegador.
  const client = await prisma.mcpClient.findUnique({ where: { id: params.clientId } });
  if (!client || !client.redirectUris.includes(params.redirectUri)) {
    return { ok: false, error: "invalidRequest" };
  }
  if (!params.codeChallenge || params.codeChallenge.length < 43 || params.codeChallenge.length > 128) {
    return { ok: false, error: "invalidRequest" };
  }

  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return { ok: false, error: "invalidCredentials" };
  }
  if (user.role !== "ESTABLISHMENT" || !user.establishmentId) {
    return { ok: false, error: "notEstablishment" };
  }

  const code = randomToken();
  await prisma.mcpAuthCode.create({
    data: {
      codeHash: sha256Hex(code),
      clientId: client.id,
      establishmentId: user.establishmentId,
      userId: user.id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      expiresAt: new Date(Date.now() + MCP_CODE_TTL_MS),
    },
  });

  const u = new URL(params.redirectUri);
  u.searchParams.set("code", code);
  if (params.state) u.searchParams.set("state", params.state);
  return { ok: true, redirectTo: u.toString() };
}
