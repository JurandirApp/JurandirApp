import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/db/prisma";

// Link temporário do relatório para nota fiscal (planilha CSV e versão de
// impressão) aberto fora do painel — gerado pelo conector de IA. Preso ao bar,
// ao período E à conexão do assistente (desconectar a IA ou trocar a senha do
// bar derruba os links já gerados). Não serve como sessão.

const PURPOSE = "nf-report";
export const REPORT_LINK_TTL_SEC = 60 * 30;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

function secret(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(s);
}

export type ReportGrant = { establishmentId: string; connectionId: string; from: string; to: string };

export async function signReportToken(
  establishmentId: string,
  connectionId: string,
  from: string,
  to: string,
  ttlSec = REPORT_LINK_TTL_SEC,
): Promise<string> {
  return new SignJWT({ pur: PURPOSE, cid: connectionId, de: from, ate: to })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(establishmentId)
    .setIssuedAt()
    .setExpirationTime(`${ttlSec}s`)
    .sign(secret());
}

export async function verifyReportToken(token: string | null | undefined): Promise<ReportGrant | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    const { pur, sub, cid, de, ate } = payload as Record<string, unknown>;
    if (pur !== PURPOSE || typeof sub !== "string" || !sub || typeof cid !== "string" || !cid) return null;
    if (typeof de !== "string" || typeof ate !== "string" || !YMD.test(de) || !YMD.test(ate)) return null;
    const conn = await prisma.mcpConnection.findUnique({ where: { id: cid }, select: { establishmentId: true, revokedAt: true } });
    if (!conn || conn.revokedAt || conn.establishmentId !== sub) return null;
    return { establishmentId: sub, connectionId: cid, from: de, to: ate };
  } catch {
    return null;
  }
}
