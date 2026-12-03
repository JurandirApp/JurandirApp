import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { periodRange, type OrdersPeriod } from "@/lib/domain/period";
import { McpUserError } from "./context";

export const MAX_PERIOD_DAYS = 31;

/** Argumentos de período comuns às ferramentas de pedidos/vendas/impressora. */
export const periodArgShape = {
  periodo: z
    .enum(["hoje", "ontem", "7dias", "personalizado"])
    .default("hoje")
    .describe("Período (dia operacional do bar). 'personalizado' exige de/ate."),
  de: z.string().optional().describe("Início, AAAA-MM-DD (só no personalizado)"),
  ate: z.string().optional().describe("Fim inclusivo, AAAA-MM-DD (só no personalizado)"),
};
export type PeriodArgs = { periodo?: "hoje" | "ontem" | "7dias" | "personalizado"; de?: string; ate?: string };

function ymdToUtc(s: string): number | null {
  const mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!mm) return null;
  const [y, mo, d] = [Number(mm[1]), Number(mm[2]), Number(mm[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}

const br = (s: string) => s.split("-").reverse().join("/");

/** Período → intervalo [from, to) respeitando o dayStartHour do bar. */
export async function resolvePeriod(
  establishmentId: string,
  args: PeriodArgs,
  nowMs = Date.now(),
): Promise<{ from: Date; to: Date; label: string }> {
  const kind = args.periodo ?? "hoje";
  let period: OrdersPeriod;
  let label: string;
  if (kind === "personalizado") {
    if (!args.de || !args.ate) throw new McpUserError("No período personalizado informe de e ate (AAAA-MM-DD).");
    const a = ymdToUtc(args.de);
    const b = ymdToUtc(args.ate);
    if (a === null || b === null) throw new McpUserError("Data inválida; use AAAA-MM-DD.");
    if (b < a) throw new McpUserError("A data final não pode ser antes da inicial (ate vem depois de de).");
    if ((b - a) / 86_400_000 + 1 > MAX_PERIOD_DAYS) {
      throw new McpUserError(`Período máximo: ${MAX_PERIOD_DAYS} dias. Divida em partes.`);
    }
    period = { kind: "custom", from: args.de.trim(), to: args.ate.trim() };
    label = `${br(args.de.trim())} a ${br(args.ate.trim())}`;
  } else {
    period = { kind: kind === "7dias" ? "d7" : kind };
    label = kind === "7dias" ? "últimos 7 dias" : kind;
  }
  const est = await prisma.establishment.findUnique({ where: { id: establishmentId }, select: { dayStartHour: true } });
  const { from, to } = periodRange(period, est?.dayStartHour ?? 0, nowMs);
  return { from, to, label };
}
