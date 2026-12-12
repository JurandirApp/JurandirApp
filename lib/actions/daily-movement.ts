"use server";

import { getSession } from "@/lib/auth/session";
import { loadDailyMovement } from "@/lib/db/daily-movement";
import type { DailyMovement } from "@/lib/domain/daily-movement";

/** Movimento de um dia ("YYYY-MM-DD"; vazio = hoje) do bar logado. */
export async function dailyMovementAction(date?: string | null): Promise<DailyMovement> {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) throw new Error("unauthorized");
  return loadDailyMovement(s.establishmentId, date);
}
