"use server";

import { headers } from "next/headers";
import { prisma } from "@/lib/db/prisma";
import { verifyPassword } from "@/lib/auth/password";
import { MCP_CODE_TTL_MS, randomToken, sha256Hex } from "@/lib/mcp/oauth";
import type { AuthorizeParams } from "@/lib/mcp/authorize";

export type AuthorizeMcpResult =
  | { ok: true; redirectTo: string }
  | { ok: false; error: "invalidCredentials" | "notEstablishment" | "invalidRequest" | "tooManyAttempts" };

/** Janela e limites de tentativas erradas na tela de permissão. Sem `export`:
 *  arquivo "use server" só pode exportar funções async — exportar um número
 *  faz o Next recusar TODA chamada da action ("Could not connect right now"). */
const MCP_LOGIN_WINDOW_MS = 15 * 60_000;
const MAX_FAILS_PER_EMAIL = 10;
const MAX_FAILS_PER_IP = 30;
/** Hash bcrypt descartável: e-mail inexistente custa o mesmo tempo que senha errada. */
const DUMMY_HASH = "$2a$10$GApIe5SwQ.F4KRHfyHHXiulKSq/OR/kNujINptRoReX0LajolCfiC";

async function clientIp(): Promise<string | null> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "";
  return ip || null;
}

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

  const normEmail = email.trim().toLowerCase();
  const ip = await clientIp();
  const keys = [`email:${normEmail}`, ...(ip ? [`ip:${ip}`] : [])];
  const since = new Date(Date.now() - MCP_LOGIN_WINDOW_MS);
  const [emailFails, ipFails] = await Promise.all([
    prisma.mcpLoginAttempt.count({ where: { key: keys[0], createdAt: { gte: since } } }),
    ip ? prisma.mcpLoginAttempt.count({ where: { key: `ip:${ip}`, createdAt: { gte: since } } }) : 0,
  ]);
  if (emailFails >= MAX_FAILS_PER_EMAIL || ipFails >= MAX_FAILS_PER_IP) {
    return { ok: false, error: "tooManyAttempts" };
  }

  const user = await prisma.user.findUnique({ where: { email: normEmail } });
  const passOk = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !passOk) {
    await Promise.all(keys.map((key) => prisma.mcpLoginAttempt.create({ data: { key } })));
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
