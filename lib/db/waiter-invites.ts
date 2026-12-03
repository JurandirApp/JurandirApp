import { prisma } from "./prisma";
import { hashPassword } from "@/lib/auth/password";
import { randomToken, sha256Hex } from "@/lib/mcp/oauth";

export const WAITER_INVITE_TTL_MS = 24 * 60 * 60 * 1000;
// Sem "@": login de garçom não pode ser e-mail (senão o link do convite viraria
// um jeito de descobrir quais e-mails têm conta, e o garçom poderia tomar o e-mail de alguém).
const LOGIN_RE = /^[a-z0-9._-]{3,60}$/;
/** Logins já existentes tentados no MESMO convite antes de ele ser bloqueado. */
const MAX_TAKEN_TRIES = 10;
const MIN_PASSWORD = 6;

/** Convite (só o hash vai pro banco). Devolve o token cru pra montar o link. */
export async function createWaiterInvite(
  establishmentId: string,
  connectionId: string,
  name: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + WAITER_INVITE_TTL_MS);
  await prisma.waiterInvite.create({
    data: { tokenHash: sha256Hex(token), establishmentId, connectionId, name: name.trim().slice(0, 120), expiresAt },
  });
  return { token, expiresAt };
}

/** Convite ainda válido: existe, não usado, não vencido e a conexão do assistente ativa. */
export async function findValidInvite(token: string | null | undefined) {
  if (!token) return null;
  const inv = await prisma.waiterInvite.findUnique({
    where: { tokenHash: sha256Hex(token) },
    include: { connection: { select: { revokedAt: true, establishmentId: true } } },
  });
  if (
    !inv ||
    inv.usedAt ||
    inv.expiresAt.getTime() <= Date.now() ||
    inv.connection.revokedAt ||
    inv.connection.establishmentId !== inv.establishmentId
  ) {
    return null;
  }
  return inv;
}

export type AcceptInviteResult =
  | { ok: true; name: string; establishmentId: string; connectionId: string; userId: string }
  | { ok: false; error: "expired" | "userTaken" | "invalidUser" | "weakPassword" };

/** O garçom escolhe login e senha. Marca o convite e cria o usuário na MESMA transação. */
export async function acceptWaiterInvite(token: string, login: string, password: string): Promise<AcceptInviteResult> {
  const user = login.trim().toLowerCase();
  if (!LOGIN_RE.test(user)) return { ok: false, error: "invalidUser" };
  if (typeof password !== "string" || password.length < MIN_PASSWORD) return { ok: false, error: "weakPassword" };
  const inv = await findValidInvite(token);
  if (!inv) return { ok: false, error: "expired" };
  const triesKey = `waiter-invite:${inv.id}`;
  if ((await prisma.mcpLoginAttempt.count({ where: { key: triesKey } })) >= MAX_TAKEN_TRIES) {
    return { ok: false, error: "expired" };
  }
  const passwordHash = await hashPassword(password);
  return prisma.$transaction(async (tx) => {
    const used = await tx.waiterInvite.updateMany({
      where: { id: inv.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (used.count === 0) return { ok: false as const, error: "expired" as const };
    if (await tx.user.findUnique({ where: { email: user }, select: { id: true } })) {
      // Lança pra desfazer o "usado" — o garçom pode tentar outro login no mesmo link.
      throw new UserTakenError();
    }
    const created = await tx.user.create({
      data: { name: inv.name, email: user, passwordHash, role: "WAITER", establishmentId: inv.establishmentId },
      select: { id: true },
    });
    await tx.waiterInvite.updateMany({ where: { id: inv.id }, data: { userId: created.id } });
    return { ok: true as const, name: inv.name, establishmentId: inv.establishmentId, connectionId: inv.connectionId, userId: created.id };
  }).catch(async (e: unknown) => {
    const taken = e instanceof UserTakenError || (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002");
    if (!taken) throw e;
    await prisma.mcpLoginAttempt.create({ data: { key: triesKey } });
    return { ok: false as const, error: "userTaken" as const };
  });
}

class UserTakenError extends Error {}

/** Convites pendentes (não usados e no prazo) do bar. */
export function listPendingInvites(establishmentId: string) {
  return prisma.waiterInvite.findMany({
    where: { establishmentId, usedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, name: true, expiresAt: true },
    orderBy: { createdAt: "desc" },
  });
}
