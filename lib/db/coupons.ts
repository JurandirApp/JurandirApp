import { randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { operationalToday } from "@/lib/domain/report-period";
import { PARTNER_NAME_MAX, makeCouponCode, normalizeCouponCode, parseCouponPct } from "@/lib/domain/coupon";

export type CouponPartnerView = { id: string; name: string; code: string; active: boolean };
export type CouponSettings = { enabled: boolean; pct: number; today: string; partners: CouponPartnerView[] };
export type ResolvedCoupon = { partnerId: string; partnerName: string; code: string; pct: number };

async function todayOf(establishmentId: string): Promise<string> {
  const est = await prisma.establishment.findUnique({
    where: { id: establishmentId },
    select: { dayStartHour: true },
  });
  return operationalToday(Date.now(), est?.dayStartHour ?? 0);
}

/** Código novo que ainda não está em uso hoje neste bar. */
async function freshCode(establishmentId: string, name: string, today: string): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const code = makeCouponCode(name, () => randomInt(0, 1_000_000) / 1_000_000);
    const clash = await prisma.couponPartner.findFirst({
      where: { establishmentId, code, codeDate: today },
      select: { id: true },
    });
    if (!clash) return code;
  }
  throw new Error("coupon_code");
}

/** Configuração + parceiros com o código DE HOJE (troca os vencidos na leitura). */
export async function getCouponSettings(establishmentId: string): Promise<CouponSettings> {
  const est = await prisma.establishment.findUnique({
    where: { id: establishmentId },
    select: { couponEnabled: true, couponPct: true, dayStartHour: true },
  });
  const today = operationalToday(Date.now(), est?.dayStartHour ?? 0);
  const rows = await prisma.couponPartner.findMany({
    where: { establishmentId },
    orderBy: { createdAt: "asc" },
  });
  const partners: CouponPartnerView[] = [];
  for (const p of rows) {
    let code = p.code;
    if (p.codeDate !== today) {
      code = await freshCode(establishmentId, p.name, today);
      await prisma.couponPartner.update({ where: { id: p.id }, data: { code, codeDate: today } });
    }
    partners.push({ id: p.id, name: p.name, code, active: p.active });
  }
  return { enabled: est?.couponEnabled ?? false, pct: Number(est?.couponPct ?? 10), today, partners };
}

export async function saveCouponConfig(establishmentId: string, enabled: boolean, pct: unknown): Promise<void> {
  const p = parseCouponPct(pct);
  if (p == null) throw new Error("invalid_pct");
  await prisma.establishment.update({
    where: { id: establishmentId },
    data: { couponEnabled: Boolean(enabled), couponPct: new Prisma.Decimal(p) },
  });
}

export async function addCouponPartner(establishmentId: string, rawName: string): Promise<void> {
  const name = String(rawName ?? "").trim().slice(0, PARTNER_NAME_MAX);
  if (!name) throw new Error("invalid_name");
  const today = await todayOf(establishmentId);
  const code = await freshCode(establishmentId, name, today);
  await prisma.couponPartner.create({ data: { establishmentId, name, code, codeDate: today } });
}

/** "Gerar outro": o código de hoje vazou → troca na hora (o antigo para de valer). */
export async function regenerateCouponCode(establishmentId: string, partnerId: string): Promise<void> {
  const p = await prisma.couponPartner.findFirst({ where: { id: partnerId, establishmentId } });
  if (!p) throw new Error("not_found");
  const today = await todayOf(establishmentId);
  const code = await freshCode(establishmentId, p.name, today);
  await prisma.couponPartner.update({ where: { id: p.id }, data: { code, codeDate: today } });
}

export async function setCouponPartnerActive(establishmentId: string, partnerId: string, active: boolean) {
  await prisma.couponPartner.updateMany({ where: { id: partnerId, establishmentId }, data: { active } });
}

/** Remove o parceiro (os pedidos antigos guardam o nome em `couponPartnerName`). */
export async function deleteCouponPartner(establishmentId: string, partnerId: string) {
  await prisma.couponPartner.deleteMany({ where: { id: partnerId, establishmentId } });
}

/** Cupom digitado pelo cliente → parceiro + % (só o código de HOJE, parceiro
 *  ativo, cupom ligado no bar). Inválido → null. */
export async function resolveCoupon(establishmentId: string, raw: string): Promise<ResolvedCoupon | null> {
  const code = normalizeCouponCode(raw);
  if (code.length < 4 || code.length > 20) return null;
  const est = await prisma.establishment.findUnique({
    where: { id: establishmentId },
    select: { couponEnabled: true, couponPct: true, dayStartHour: true },
  });
  if (!est?.couponEnabled) return null;
  const today = operationalToday(Date.now(), est.dayStartHour ?? 0);
  const p = await prisma.couponPartner.findFirst({
    where: { establishmentId, code, codeDate: today, active: true },
    select: { id: true, name: true, code: true },
  });
  if (!p) return null;
  return { partnerId: p.id, partnerName: p.name, code: p.code, pct: Number(est.couponPct) };
}
