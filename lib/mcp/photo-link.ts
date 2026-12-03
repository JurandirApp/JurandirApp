import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/db/prisma";
import { mcpBaseUrl } from "./oauth";

/** Link de envio de fotos: JWT de finalidade própria, 24 h, preso ao bar e à conexão. */
export const PHOTO_LINK_TTL_SEC = 24 * 60 * 60;

function secret(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(s);
}

export async function signPhotoLinkToken(establishmentId: string, connectionId: string): Promise<string> {
  return new SignJWT({ pur: "menu-photos", est: establishmentId, cid: connectionId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${PHOTO_LINK_TTL_SEC}s`)
    .sign(secret());
}

export async function verifyPhotoLinkToken(
  t: string | null | undefined,
): Promise<{ establishmentId: string; connectionId: string } | null> {
  if (!t) return null;
  try {
    const { payload } = await jwtVerify(t, secret());
    if (payload.pur !== "menu-photos" || typeof payload.est !== "string" || typeof payload.cid !== "string") {
      return null;
    }
    return { establishmentId: payload.est, connectionId: payload.cid };
  } catch {
    return null;
  }
}

/** Token válido E conexão ainda ativa (desconectar a IA derruba o link). */
export async function resolvePhotoLink(
  t: string | null | undefined,
): Promise<{ establishmentId: string; connectionId: string } | null> {
  const claims = await verifyPhotoLinkToken(t);
  if (!claims) return null;
  const conn = await prisma.mcpConnection.findUnique({ where: { id: claims.connectionId } });
  if (!conn || conn.revokedAt || conn.establishmentId !== claims.establishmentId) return null;
  return claims;
}

export function photoLinkUrl(token: string, locale = "pt"): string {
  // Português é o idioma padrão e não leva prefixo (localePrefix "as-needed").
  const prefix = locale === "pt" ? "" : `/${locale}`;
  return `${mcpBaseUrl()}${prefix}/fotos?t=${encodeURIComponent(token)}`;
}

/** Só aceita imagem enviada pela nossa conta Cloudinary, na pasta do próprio bar. */
export function isOwnMenuPhotoUrl(url: string, establishmentId: string, cloudName: string): boolean {
  return isOwnFolderUrl(url, `jurandir/menu/${establishmentId}`, cloudName);
}

export type EstImageKind = "logo" | "cover";
export const estImageFolder = (establishmentId: string, kind: EstImageKind) =>
  `jurandir/${kind === "logo" ? "logos" : "covers"}/${establishmentId}`;

/** Logo/capa: mesma regra, pasta jurandir/logos|covers/<bar>. */
export function isOwnEstImageUrl(url: string, establishmentId: string, cloudName: string, kind: EstImageKind): boolean {
  return isOwnFolderUrl(url, estImageFolder(establishmentId, kind), cloudName);
}

function isOwnFolderUrl(url: string, folder: string, cloudName: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.hostname !== "res.cloudinary.com") return false;
  if (!u.pathname.startsWith(`/${cloudName}/image/upload/`)) return false;
  return u.pathname.includes(`/${folder}/`);
}
