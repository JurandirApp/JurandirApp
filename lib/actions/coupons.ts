"use server";

import { getSession } from "@/lib/auth/session";
import {
  addCouponPartner,
  deleteCouponPartner,
  getCouponSettings,
  regenerateCouponCode,
  saveCouponConfig,
  setCouponPartnerActive,
  type CouponSettings,
} from "@/lib/db/coupons";

type Result = { ok: true; settings: CouponSettings } | { ok: false; error: string };

async function requireEst(): Promise<string> {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) throw new Error("unauthorized");
  return s.establishmentId;
}

/** Roda a mudança e devolve a configuração atualizada (com os códigos de hoje). */
async function run(fn: (estId: string) => Promise<unknown>): Promise<Result> {
  const estId = await requireEst();
  try {
    await fn(estId);
    return { ok: true, settings: await getCouponSettings(estId) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "failed" };
  }
}

export async function couponSettingsAction(): Promise<Result> {
  return run(async () => {});
}

export async function saveCouponConfigAction(enabled: boolean, pct: number): Promise<Result> {
  return run((id) => saveCouponConfig(id, enabled, pct));
}

export async function addCouponPartnerAction(name: string): Promise<Result> {
  return run((id) => addCouponPartner(id, name));
}

export async function regenerateCouponAction(partnerId: string): Promise<Result> {
  return run((id) => regenerateCouponCode(id, String(partnerId)));
}

export async function setCouponPartnerActiveAction(partnerId: string, active: boolean): Promise<Result> {
  return run((id) => setCouponPartnerActive(id, String(partnerId), Boolean(active)));
}

export async function deleteCouponPartnerAction(partnerId: string): Promise<Result> {
  return run((id) => deleteCouponPartner(id, String(partnerId)));
}
