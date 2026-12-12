// Período dos relatórios do painel nos links de baixar/imprimir:
// ?periodo=hoje|ontem|d7  ou  ?de=YYYY-MM-DD&ate=YYYY-MM-DD (intervalo).
import type { OrdersPeriod } from "./period";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export function periodToQuery(p: OrdersPeriod): string {
  return p.kind === "custom"
    ? `de=${encodeURIComponent(p.from)}&ate=${encodeURIComponent(p.to)}`
    : `periodo=${p.kind}`;
}

/** Lê o período da URL; ausente ou inválido → hoje. */
export function periodFromQuery(get: (k: string) => string | null | undefined): OrdersPeriod {
  const de = get("de") ?? "";
  const ate = get("ate") ?? "";
  if (YMD.test(de) && YMD.test(ate) && de <= ate) return { kind: "custom", from: de, to: ate };
  const k = get("periodo");
  return k === "ontem" || k === "d7" ? { kind: k } : { kind: "hoje" };
}

/** "Hoje", "Ontem", "Últimos 7 dias" ou "01/12/2026 a 07/12/2026". */
export function periodLabelPt(p: OrdersPeriod): string {
  const br = (s: string) => s.split("-").reverse().join("/");
  if (p.kind === "custom") return p.from === p.to ? br(p.from) : `${br(p.from)} a ${br(p.to)}`;
  return p.kind === "ontem" ? "Ontem" : p.kind === "d7" ? "Últimos 7 dias" : "Hoje";
}

/** Pedaço seguro pro nome do arquivo baixado. */
export function periodFileTag(p: OrdersPeriod): string {
  return p.kind === "custom" ? (p.from === p.to ? p.from : `${p.from}-a-${p.to}`) : p.kind;
}

/** Data ("YYYY-MM-DD", Brasília) do dia operacional em curso — antes da virada
 *  (`dayStartHour`) ainda conta como o dia anterior. */
export function operationalToday(nowMs: number, dayStartHour: number): string {
  const h = Math.min(23, Math.max(0, Math.floor(Number(dayStartHour) || 0)));
  return new Date(nowMs - (3 + h) * 3_600_000).toISOString().slice(0, 10);
}
