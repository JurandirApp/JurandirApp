"use server";

import { prisma } from "@/lib/db/prisma";
import { cloudinaryConfigured, signUpload, type SignedUpload } from "@/lib/cloudinary";
import { estImageFolder, isOwnEstImageUrl, isOwnMenuPhotoUrl, resolvePhotoLink, type EstImageKind } from "@/lib/mcp/photo-link";

/** Assinatura de upload p/ a página do link de fotos (pasta do bar do token). */
export async function signPhotoUploadByLinkAction(
  t: string,
  target: "menu" | EstImageKind = "menu",
): Promise<SignedUpload | { error: "expired" | "notConfigured" }> {
  const link = await resolvePhotoLink(t);
  if (!link) return { error: "expired" };
  if (!cloudinaryConfigured()) return { error: "notConfigured" };
  const folder =
    target === "logo" || target === "cover" ? estImageFolder(link.establishmentId, target) : `jurandir/menu/${link.establishmentId}`;
  return signUpload(folder, Math.floor(Date.now() / 1000));
}

/** Grava logo ou capa do bar do token (URL da pasta certa) e registra no histórico. */
export async function saveEstImageByLinkAction(t: string, kind: EstImageKind, url: string): Promise<{ ok: boolean }> {
  if (kind !== "logo" && kind !== "cover") return { ok: false };
  const link = await resolvePhotoLink(t);
  if (!link) return { ok: false };
  if (!isOwnEstImageUrl(url, link.establishmentId, process.env.CLOUDINARY_CLOUD_NAME ?? "", kind)) return { ok: false };
  await prisma.establishment.update({
    where: { id: link.establishmentId },
    data: kind === "logo" ? { logoImg: url } : { coverImg: url },
  });
  await prisma.mcpAuditLog.create({
    data: {
      connectionId: link.connectionId,
      establishmentId: link.establishmentId,
      tool: "link_fotos",
      summary: kind === "logo" ? "Nova logo do bar" : "Nova capa do bar",
    },
  });
  return { ok: true };
}

/** Grava a foto no item (escopado ao bar) e registra no histórico da conexão. */
export async function savePhotoByLinkAction(t: string, itemId: string, url: string): Promise<{ ok: boolean }> {
  const link = await resolvePhotoLink(t);
  if (!link) return { ok: false };
  if (!isOwnMenuPhotoUrl(url, link.establishmentId, process.env.CLOUDINARY_CLOUD_NAME ?? "")) return { ok: false };
  const r = await prisma.menuItem.updateMany({
    where: { id: itemId, establishmentId: link.establishmentId },
    data: { photo: url },
  });
  if (r.count === 0) return { ok: false };
  const item = await prisma.menuItem.findFirst({
    where: { id: itemId, establishmentId: link.establishmentId },
    select: { name: true },
  });
  await prisma.mcpAuditLog.create({
    data: {
      connectionId: link.connectionId,
      establishmentId: link.establishmentId,
      tool: "link_fotos",
      summary: `Foto de ${item?.name ?? itemId}`,
    },
  });
  return { ok: true };
}
