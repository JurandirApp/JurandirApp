// Aviso "cozinha finalizando" no SITE (notificação do navegador): regras puras.
// O app faz o mesmo com notificação local (lib/core/alert/kitchen_reminder.dart).

export const REMINDER_MINUTES = [30, 10] as const;

/** Horários (no futuro) em que avisar, dado quando a cozinha fecha. */
export function reminderPlan(closesAt: Date, now: Date): { minutes: number; at: Date }[] {
  return REMINDER_MINUTES.map((m) => ({ minutes: m, at: new Date(closesAt.getTime() - m * 60_000) })).filter(
    (r) => r.at.getTime() > now.getTime(),
  );
}

/** Na hora do disparo: ainda vale avisar "faltam `minutes`"? (o bar pode ter
 *  mudado o horário depois do pedido). Tolerância de 3 min. */
export function reminderStillValid(closesAt: Date | null, now: Date, minutes: number): boolean {
  if (!closesAt) return false;
  const left = (closesAt.getTime() - now.getTime()) / 60_000;
  return Math.abs(left - minutes) <= 3;
}

const MSG = {
  pt: (n: number) => `Horário da cozinha está finalizando em ${n} minutos`,
  en: (n: number) => `The kitchen is closing in ${n} minutes`,
  es: (n: number) => `La cocina cierra en ${n} minutos`,
} as const;

export function reminderText(lang: string | null | undefined, minutes: number): string {
  const l = lang === "en" || lang === "es" ? lang : "pt";
  return MSG[l](minutes);
}

/** Pedido recente o bastante pra aceitar inscrição de aviso (12 h). */
export function orderRecent(createdAt: Date, now: Date): boolean {
  return now.getTime() - createdAt.getTime() < 12 * 3600_000;
}
