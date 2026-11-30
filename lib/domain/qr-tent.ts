/**
 * Personalização do display de mesa (QR) por estabelecimento — guardada em
 * `Establishment.qrTent` (JSON). Texto vazio/ausente = usa o padrão (os textos
 * do Jurandir no idioma da página, e endereço/horário do Perfil).
 */

export const QR_TENT_LIMITS = {
  headline1: 28,
  headline2: 28,
  bubble: 80,
  address: 70,
  hours: 70,
} as const;

export type QrTentTextKey = keyof typeof QR_TENT_LIMITS;

export type QrTentConfig = Partial<Record<QrTentTextKey, string>> & {
  /** Mostra o nome da mesa no canto (padrão: sim). */
  showLabel: boolean;
  /** Mostra a logo do estabelecimento no rodapé (padrão: sim). */
  showLogo: boolean;
  /** Fundo do círculo da logo: "#rrggbb" ou "transparent" (sem fundo nem
   *  borda — a logo fica solta sobre o rodapé); ausente = branco. */
  logoBg?: string;
};

/** Campos de rodapé aceitam quebra de linha (até 3 linhas). */
const MULTILINE: ReadonlySet<QrTentTextKey> = new Set(["address", "hours"]);

export const DEFAULT_QR_TENT: QrTentConfig = { showLabel: true, showLogo: true };

/** Limpa o que veio do banco/formulário: só campos conhecidos, texto aparado e
 *  cortado no limite, vazio some (= padrão). Pura. */
export function normalizeQrTentConfig(raw: unknown): QrTentConfig {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: QrTentConfig = {
    showLabel: typeof src.showLabel === "boolean" ? src.showLabel : true,
    showLogo: typeof src.showLogo === "boolean" ? src.showLogo : true,
  };
  for (const key of Object.keys(QR_TENT_LIMITS) as QrTentTextKey[]) {
    const v = src[key];
    if (typeof v !== "string") continue;
    const t = MULTILINE.has(key)
      ? v
          .split(/\r?\n/)
          .map((l) => l.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .slice(0, 3)
          .join("\n")
          .slice(0, QR_TENT_LIMITS[key])
      : v.replace(/\s+/g, " ").trim().slice(0, QR_TENT_LIMITS[key]);
    if (t) out[key] = t;
  }
  if (typeof src.logoBg === "string") {
    const bg = src.logoBg.trim().toLowerCase();
    if (bg === "transparent" || /^#[0-9a-f]{6}$/.test(bg)) out.logoBg = bg;
  }
  return out;
}

/** Valor efetivo de cada texto: o personalizado ou o padrão. Pura. */
export function resolveQrTentTexts(
  cfg: QrTentConfig,
  defaults: Record<QrTentTextKey, string | null>,
): Record<QrTentTextKey, string | null> {
  const out = {} as Record<QrTentTextKey, string | null>;
  for (const key of Object.keys(QR_TENT_LIMITS) as QrTentTextKey[]) {
    out[key] = cfg[key] ?? defaults[key];
  }
  return out;
}
