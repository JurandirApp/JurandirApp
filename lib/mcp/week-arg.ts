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

/** "Terça-feira" → "terca"; "SÁBADO" → "sabado". */
export function normalizeDayKey(k: string): string {
  return k
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[-\s]*feira$/, "");
}

/** Semana inteira: dia omitido = fechado. Até 2 turnos por dia. Aceita dia com
 *  acento/"-feira"; dia desconhecido é ERRO (senão viraria "fechado" em silêncio). */
export const weekArgSchema = z
  .preprocess(
    (v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [normalizeDayKey(k), x]))
        : v,
    z
      .object(Object.fromEntries(DAY_KEYS.map((d) => [d, z.array(windowSchema).optional()])) as Record<
        (typeof DAY_KEYS)[number],
        z.ZodOptional<z.ZodArray<typeof windowSchema>>
      >)
      .strict(),
  )
  .describe("Horário da semana inteira (domingo, segunda, terca, quarta, quinta, sexta, sabado). Dia não informado = fechado. Até 2 turnos por dia.");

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
