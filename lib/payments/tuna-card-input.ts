// Leitura dos campos opcionais da Tuna vindos do app/site (rotas de cartão e de
// pagamento de parte da conta dividida). Tudo revalidado; o que não passa some.

import { sanitizeDeviceSessionId } from "./tuna-fingerprint";
import { sanitizeDeviceKey } from "./tuna-cards";
import { parseTunaThreeDs, sanitizeTunaBrowserInfo } from "./tuna-3ds";
import type { CardTokenPaymentInput } from "./types";

/** Campos opcionais da Tuna. Só vale com `sessionId` string não-vazia; `brand`
 *  só string; `threeDs` só com `referenceId` E `transactionId` não-vazios
 *  (`code` só no formato `[A-Za-z0-9_-]{8,50}`, senão some); `browser` (dados
 *  do navegador pro 3DS) campo a campo; `deviceSessionId` (Device
 *  Fingerprint) e `deviceKey` (chave do aparelho, cartões salvos) só no formato
 *  aceito — senão somem. */
export function parseTunaCardExtras(raw: unknown): CardTokenPaymentInput["tuna"] {
  if (!raw || typeof raw !== "object") return undefined;
  const t = raw as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const sessionId = s(t.sessionId);
  if (!sessionId) return undefined;
  const brand = s(t.brand);
  const threeDs = parseTunaThreeDs(t.threeDs);
  const browser = sanitizeTunaBrowserInfo(t.browser);
  const deviceSessionId = sanitizeDeviceSessionId(t.deviceSessionId);
  const deviceKey = sanitizeDeviceKey(t.deviceKey);
  return {
    sessionId,
    ...(brand ? { brand } : {}),
    ...(deviceSessionId ? { deviceSessionId } : {}),
    ...(deviceKey ? { deviceKey } : {}),
    ...(threeDs ? { threeDs } : {}),
    ...(browser ? { browser } : {}),
  };
}
