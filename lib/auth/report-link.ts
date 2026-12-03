import { SignJWT, jwtVerify } from "jose";

// Link temporário do relatório para nota fiscal (planilha CSV e versão de
// impressão) aberto fora do painel — gerado pelo conector de IA. Preso ao bar
// E ao período: não abre outro bar nem outras datas. Não serve como sessão.

const PURPOSE = "nf-report";
export const REPORT_LINK_TTL_SEC = 60 * 30;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

function secret(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(s);
}

export type ReportGrant = { establishmentId: string; from: string; to: string };

export async function signReportToken(establishmentId: string, from: string, to: string, ttlSec = REPORT_LINK_TTL_SEC): Promise<string> {
  return new SignJWT({ pur: PURPOSE, de: from, ate: to })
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
    const { pur, sub, de, ate } = payload as Record<string, unknown>;
    if (pur !== PURPOSE || typeof sub !== "string" || !sub) return null;
    if (typeof de !== "string" || typeof ate !== "string" || !YMD.test(de) || !YMD.test(ate)) return null;
    return { establishmentId: sub, from: de, to: ate };
  } catch {
    return null;
  }
}
