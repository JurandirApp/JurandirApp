// Consumo mínimo por pedido (configurável por bar no painel → Configurações).
// - warn:  o cliente vê o aviso e pode pedir mesmo abaixo do mínimo;
// - block: o pedido abaixo do mínimo é recusado (no app/site E no servidor).
// A base é o CONSUMO (soma dos itens), sem taxa de serviço nem comissão.
// Módulo puro (sem Prisma): usado pelo servidor, pelo painel e pelo site.

export type MinOrderMode = "warn" | "block";

export type MinOrderConfig = {
  amount: number; // R$
  mode: MinOrderMode;
  message: string; // texto do aviso; "{valor}" vira o valor formatado
};

/** Configuração salva no painel (o que o formulário edita). */
export type MinOrderSettings = MinOrderConfig & { enabled: boolean };

export const DEFAULT_MIN_ORDER_MESSAGE = "Para utilização das mesas, há consumo mínimo de {valor}.";

export const MIN_ORDER_DEFAULTS: MinOrderSettings = {
  enabled: false,
  amount: 250,
  mode: "warn",
  message: DEFAULT_MIN_ORDER_MESSAGE,
};

type MinOrderRow = {
  minOrderEnabled: boolean;
  minOrderAmount: unknown; // Prisma Decimal | number | null
  minOrderMode: string;
  minOrderMessage: string | null;
};

/** O que o painel edita, a partir da linha do banco (com os padrões). */
export function minOrderSettingsOf(e: MinOrderRow): MinOrderSettings {
  const amount = Number(e.minOrderAmount ?? MIN_ORDER_DEFAULTS.amount);
  return {
    enabled: e.minOrderEnabled,
    amount: Number.isFinite(amount) && amount > 0 ? amount : MIN_ORDER_DEFAULTS.amount,
    mode: e.minOrderMode === "block" ? "block" : "warn",
    message: e.minOrderMessage?.trim() || DEFAULT_MIN_ORDER_MESSAGE,
  };
}

/** Mínimo em vigor (null = desligado). É o que o app/site recebem. */
export function minOrderOf(e: MinOrderRow): MinOrderConfig | null {
  const s = minOrderSettingsOf(e);
  if (!s.enabled) return null;
  return { amount: s.amount, mode: s.mode, message: s.message };
}

const cents = (v: number) => Math.round(v * 100);

/** O consumo está abaixo do mínimo? (comparação em centavos) */
export function belowMinOrder(cfg: MinOrderConfig | null, subtotal: number): boolean {
  return !!cfg && cents(subtotal) < cents(cfg.amount);
}

/** O pedido deve ser RECUSADO? Só no modo "block" e abaixo do mínimo. */
export function minOrderBlocks(cfg: MinOrderConfig | null, subtotal: number): boolean {
  return !!cfg && cfg.mode === "block" && belowMinOrder(cfg, subtotal);
}

/** Texto do aviso com o valor formatado no lugar de "{valor}". */
export function minOrderText(cfg: MinOrderConfig, formatMoney: (v: number) => string): string {
  return cfg.message.replace(/\{valor\}/g, formatMoney(cfg.amount));
}

/** Normaliza o que veio do painel antes de salvar. Null = inválido. */
export function parseMinOrderSettings(raw: unknown): MinOrderSettings | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const amount = typeof r.amount === "number" ? r.amount : Number(String(r.amount ?? "").replace(",", "."));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return null;
  const message = typeof r.message === "string" ? r.message.trim().slice(0, 200) : "";
  return {
    enabled: r.enabled === true,
    amount: Math.round(amount * 100) / 100,
    mode: r.mode === "block" ? "block" : "warn",
    message: message || DEFAULT_MIN_ORDER_MESSAGE,
  };
}
