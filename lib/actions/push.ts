"use server";

import { prisma } from "@/lib/db/prisma";
import { kitchenClosesAt, kitchenConfigOf } from "@/lib/domain/kitchen";
import { orderRecent, reminderPlan } from "@/lib/push/kitchen-reminder";
import { parseSubscription, vapidFromEnv } from "@/lib/push/webpush";
import { qstashConfigured, scheduleCall } from "@/lib/push/qstash";

const baseUrl = () => (process.env.APP_BASE_URL || "https://jurandir.app.br").replace(/\/$/, "");

/**
 * Cliente do SITE pediu "me avise quando a cozinha estiver fechando": guarda a
 * assinatura do navegador no pedido e agenda (QStash) os avisos de 30 e 10 min
 * antes do fechamento. Só pedido recente (12 h); sem cozinha configurada ou
 * fechando hoje → nada a agendar.
 */
export async function subscribeKitchenReminderAction(
  orderId: string,
  rawSubscription: unknown,
  lang?: string,
): Promise<{ ok: boolean; scheduled?: number; error?: "invalid" | "unavailable" | "notFound" }> {
  if (!vapidFromEnv() || !qstashConfigured()) return { ok: false, error: "unavailable" };
  const sub = parseSubscription(rawSubscription);
  if (!sub || typeof orderId !== "string" || orderId.length > 64) return { ok: false, error: "invalid" };

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      createdAt: true,
      establishment: { select: { kitchenHours: true, kitchenCategories: true } },
    },
  });
  const now = new Date();
  if (!order || !orderRecent(order.createdAt, now)) return { ok: false, error: "notFound" };

  const l = lang === "en" || lang === "es" ? lang : "pt";
  await prisma.order.update({ where: { id: order.id }, data: { webPush: { ...sub, lang: l } } });

  const closes = kitchenClosesAt(kitchenConfigOf(order.establishment), now);
  if (!closes) return { ok: true, scheduled: 0 };
  let scheduled = 0;
  for (const r of reminderPlan(closes, now)) {
    const id = await scheduleCall(`${baseUrl()}/api/push/kitchen-reminder`, { orderId: order.id, minutes: r.minutes }, r.at);
    if (id) scheduled++;
  }
  return { ok: true, scheduled };
}
