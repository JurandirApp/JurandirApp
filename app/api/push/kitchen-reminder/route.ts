import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { kitchenClosesAt, kitchenConfigOf } from "@/lib/domain/kitchen";
import { reminderStillValid, reminderText } from "@/lib/push/kitchen-reminder";
import { verifyQstashSignature } from "@/lib/push/qstash";
import { parseSubscription, sendWebPush } from "@/lib/push/webpush";

export const dynamic = "force-dynamic";

/**
 * Chamado pelo QStash no horário agendado (30/10 min antes da cozinha fechar):
 * manda a notificação do navegador pro cliente do pedido. Só aceita chamada
 * assinada pelo QStash. Se o bar mudou o horário, não avisa errado.
 */
export async function POST(req: Request): Promise<Response> {
  const raw = await req.text();
  if (!(await verifyQstashSignature(req.headers.get("upstash-signature"), raw))) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  let body: { orderId?: unknown; minutes?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "invalid" }, { status: 400 });
  }
  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  const minutes = typeof body.minutes === "number" ? body.minutes : 0;
  if (!orderId || !(minutes > 0)) return Response.json({ error: "invalid" }, { status: 400 });

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      webPush: true,
      establishment: { select: { name: true, slug: true, kitchenHours: true, kitchenCategories: true } },
    },
  });
  const sub = parseSubscription(order?.webPush);
  if (!order || !sub) return Response.json({ ok: true, skipped: "noSubscription" });

  const now = new Date();
  const closes = kitchenClosesAt(kitchenConfigOf(order.establishment), now);
  if (!reminderStillValid(closes, now, minutes)) return Response.json({ ok: true, skipped: "hoursChanged" });

  const lang = (order.webPush as { lang?: string } | null)?.lang;
  const base = (process.env.APP_BASE_URL || "https://jurandir.app.br").replace(/\/$/, "");
  const prefix = lang === "en" || lang === "es" ? `/${lang}` : "";
  const r = await sendWebPush(sub, {
    title: order.establishment.name,
    body: reminderText(lang, minutes),
    url: `${base}${prefix}/${order.establishment.slug}`,
    tag: `kitchen-${order.id}`,
  });
  if (r.gone) await prisma.order.update({ where: { id: order.id }, data: { webPush: Prisma.DbNull } });
  return Response.json({ ok: r.ok, status: r.status });
}
