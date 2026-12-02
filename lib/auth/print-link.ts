import { SignJWT, jwtVerify } from "jose";

// Link temporário pra abrir o display de mesa (QR) fora do painel web — o app
// do estabelecimento pede o link (autenticado por Bearer) e abre no navegador
// do celular, que não tem a sessão do site. Só vale pra ESTE uso (`pur`), por
// pouco tempo, e só pro estabelecimento que pediu.

/** Finalidades: display de mesa (padrão) e relatório para nota fiscal. Um link
 *  de uma finalidade não vale para a outra. */
export type PrintPurpose = "qr-print" | "invoice-report";
export const PRINT_LINK_TTL_SEC = 60 * 30;

function secret(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(s);
}

/** Token (JWT HS256) do link de impressão do estabelecimento. */
export async function signPrintToken(
  establishmentId: string,
  ttlSec = PRINT_LINK_TTL_SEC,
  purpose: PrintPurpose = "qr-print",
): Promise<string> {
  return new SignJWT({ pur: purpose })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(establishmentId)
    .setIssuedAt()
    .setExpirationTime(`${ttlSec}s`)
    .sign(secret());
}

/** Id do estabelecimento do link, ou null (inválido, vencido ou de outro uso —
 *  um token de sessão comum NÃO serve aqui, e este não serve como sessão). */
export async function verifyPrintToken(
  token: string | null | undefined,
  purpose: PrintPurpose = "qr-print",
): Promise<string | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (payload.pur !== purpose || typeof payload.sub !== "string" || !payload.sub) return null;
    return payload.sub;
  } catch {
    return null;
  }
}
