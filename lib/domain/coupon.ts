/**
 * Cupom diário de parceiros: cada parceiro do bar (ex.: Gave) tem um código que
 * vale só no dia operacional e troca sozinho no dia seguinte. O desconto (%)
 * incide SÓ no consumo; a taxa de serviço e a do Jurandir são calculadas sobre o
 * consumo já com desconto. Um cupom por pedido. Funções puras (navegador e servidor).
 */
import { computeTotals } from "./pricing";

export const COUPON_PCT_MIN = 1;
export const COUPON_PCT_MAX = 50;
export const PARTNER_NAME_MAX = 40;

/** Sem 0/O, 1/I/L: fácil de ditar e de digitar. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Como o cliente digitou → forma canônica ("gave 7k3q" → "GAVE7K3Q"). */
export function normalizeCouponCode(raw: string): string {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** Prefixo legível do parceiro: até 4 letras/números do nome ("Gavê Turismo" → "GAVE"). */
export function partnerPrefix(name: string): string {
  return normalizeCouponCode(name).slice(0, 4) || "CUPO";
}

/** Código novo: prefixo do parceiro + 6 caracteres aleatórios ("GAVE7K3QX2") —
 *  ~887 milhões de combinações por prefixo: inviável de adivinhar num dia.
 *  `rand` devolve [0, 1) — injetável nos testes. */
export function makeCouponCode(name: string, rand: () => number = Math.random): string {
  let tail = "";
  for (let i = 0; i < 6; i++) tail += ALPHABET[Math.floor(rand() * ALPHABET.length) % ALPHABET.length];
  return partnerPrefix(name) + tail;
}

/** % válido (1–50), arredondado a 2 casas; inválido → null. */
export function parseCouponPct(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : Number(v);
  if (!Number.isFinite(n) || n < COUPON_PCT_MIN || n > COUPON_PCT_MAX) return null;
  return Math.round(n * 100) / 100;
}

/** Desconto em R$ do consumo (centavos exatos). */
export function couponDiscount(subtotal: number, pct: number): number {
  if (!(pct > 0) || !(subtotal > 0)) return 0;
  return Math.round((Math.round(subtotal * 100) * pct) / 100) / 100;
}

/** Totais do pedido com cupom (`pct` = 0 sem cupom). Mesma conta no app, site e servidor. */
export function totalsWithCoupon(subtotal: number, pct: number, platformFeePct: number, serviceFeePct: number) {
  const discount = couponDiscount(subtotal, pct);
  const net = Math.round((subtotal - discount) * 100) / 100;
  return { discount, net, ...computeTotals(net, platformFeePct, serviceFeePct) };
}
