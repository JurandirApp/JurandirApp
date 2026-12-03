import { z } from "zod";
import { formatWeekly, toMin, type WeekSchedule } from "@/lib/domain/schedule";
import { McpUserError } from "./context";

/** Ordem do WeekSchedule: índice 0 = domingo. */
export const DAY_KEYS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"] as const;
const DIAS_PT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const windowSchema = z.object({
  abre: z.string().describe("HH:MM"),
  fecha: z.string().describe("HH:MM (pode ser depois da meia-noite, ex.: 02:00)"),
});

/** Semana inteira: dia omitido = fechado. Até 2 turnos por dia. */
export const weekArgSchema = z
  .object(Object.fromEntries(DAY_KEYS.map((d) => [d, z.array(windowSchema).optional()])) as Record<
    (typeof DAY_KEYS)[number],
    z.ZodOptional<z.ZodArray<typeof windowSchema>>
  >)
  .describe("Horário da semana inteira. Dia não informado = fechado. Até 2 turnos por dia.");

export type WeekArg = Partial<Record<(typeof DAY_KEYS)[number], { abre: string; fecha: string }[]>>;

const pad = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Converte e VALIDA (o normalizeWeekly do painel descarta inválidos em silêncio; aqui é erro). */
export function parseWeekArg(arg: WeekArg): WeekSchedule {
  return DAY_KEYS.map((day) => {
    const ws = arg[day] ?? [];
    if (ws.length > 2) throw new McpUserError(`${day}: no máximo 2 turnos por dia.`);
    return ws.map((w) => {
      const o = toMin(w.abre);
      const c = toMin(w.fecha);
      if (o === null || c === null) throw new McpUserError(`${day}: horário inválido (${w.abre}–${w.fecha}); use HH:MM de 00:00 a 23:59.`);
      if (o === c) throw new McpUserError(`${day}: abre e fecha no mesmo horário.`);
      return { o: pad(o), c: pad(c) };
    });
  });
}

/** Texto gravado em Establishment.hours — idêntico ao do painel (saveProfileAction). */
export function panelHoursText(week: WeekSchedule): string {
  return formatWeekly(week, { labels: DIAS_PT, and: "e", allClosed: "Fechado" });
}

export function weekText(week: WeekSchedule): string {
  return formatWeekly(week, { labels: DIAS_PT, and: "e", allClosed: "Fechado todos os dias" });
}
