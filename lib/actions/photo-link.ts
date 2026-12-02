"use server";

import { prisma } from "@/lib/db/prisma";
import { cloudinaryConfigured, signUpload, type SignedUpload } from "@/lib/cloudinary";
import { isOwnMenuPhotoUrl, resolvePhotoLink } from "@/lib/mcp/photo-link";

/** Assinatura de upload p/ a página do link de fotos (pasta do bar do token). */
export async function signPhotoUploadByLinkAction(
  t: string,
): Promise<SignedUpload | { error: "expired" | "notConfigured" }> {
  const link = await resolvePhotoLink(t);
  if (!link) return { error: "expired" };
  if (!cloudinaryConfigured()) return { error: "notConfigured" };
  return signUpload(`jurandir/menu/${link.establishmentId}`, Math.floor(Date.now() / 1000));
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
