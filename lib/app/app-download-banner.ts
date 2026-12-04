// Convite "baixe o app" no site do cliente quando ele chega pelo QR da mesa.
// Regra pura (testável); a janela fica em components/app/AppDownloadSheet.tsx.

export const APP_STORE_URL = "https://apps.apple.com/br/app/id6806360406";
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=br.app.jurandirgarcomdigital";

/** Depois de "Continuar no site", não mostra de novo por 7 dias naquele aparelho. */
export const APP_BANNER_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
export const APP_BANNER_STORAGE_KEY = "jur_app_banner_dismissed";

export type Store = { platform: "ios" | "android"; url: string };

/** Loja certa para o celular; computador (ou desconhecido) → null. */
export function storeFor(ua: string): Store | null {
  if (/iPhone|iPad|iPod/i.test(ua)) return { platform: "ios", url: APP_STORE_URL };
  if (/Android/i.test(ua)) return { platform: "android", url: PLAY_STORE_URL };
  return null;
}

export function shouldShowAppBanner(o: {
  ua: string;
  fromQr: boolean;
  preview: boolean;
  paidReturn: boolean;
  dismissedAt: number | null;
  now: number;
}): boolean {
  if (!o.fromQr || o.preview || o.paidReturn || !storeFor(o.ua)) return false;
  const d = o.dismissedAt;
  if (d != null && Number.isFinite(d) && o.now - d < APP_BANNER_SNOOZE_MS) return false;
  return true;
}

/** Ordem dos selos das lojas: a do aparelho primeiro (Android → Google Play). */
export function storeOrder(ua: string): ("ios" | "android")[] {
  return storeFor(ua)?.platform === "android" ? ["android", "ios"] : ["ios", "android"];
}
