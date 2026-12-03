"use server";

import { prisma } from "@/lib/db/prisma";
import { acceptWaiterInvite } from "@/lib/db/waiter-invites";

export type AcceptWaiterInviteActionResult =
  | { ok: true; name: string }
  | { ok: false; error: "expired" | "userTaken" | "invalidUser" | "weakPassword" };

/** Página do convite: o garçom escolhe login e senha (nunca passa pela IA). */
export async function acceptWaiterInviteAction(
  token: string,
  login: string,
  password: string,
): Promise<AcceptWaiterInviteActionResult> {
  if (typeof token !== "string" || typeof login !== "string" || typeof password !== "string") {
    return { ok: false, error: "invalidUser" };
  }
  const r = await acceptWaiterInvite(token, login, password);
  if (!r.ok) return r;
  try {
    await prisma.mcpAuditLog.create({
      data: {
        connectionId: r.connectionId,
        establishmentId: r.establishmentId,
        tool: "convite_garcom",
        summary: `${r.name} aceitou o convite de garçom`,
      },
    });
  } catch {
    /* histórico é best-effort: o garçom já foi criado */
  }
  return { ok: true, name: r.name };
}
