import { describe, it, expect } from "vitest";
import {
  APP_BANNER_SNOOZE_MS,
  APP_STORE_URL,
  PLAY_STORE_URL,
  shouldShowAppBanner,
  storeFor,
} from "@/lib/app/app-download-banner";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; 23090RA98G Build/UP1A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const NOW = 1_800_000_000_000;

describe("storeFor", () => {
  it("iPhone → App Store do Jurandir", () => {
    expect(storeFor(IPHONE)).toEqual({ platform: "ios", url: APP_STORE_URL });
    expect(APP_STORE_URL).toContain("id6806360406");
  });
  it("Android → Google Play do Jurandir", () => {
    expect(storeFor(ANDROID)).toEqual({ platform: "android", url: PLAY_STORE_URL });
    expect(PLAY_STORE_URL).toContain("id=br.app.jurandirgarcomdigital");
  });
  it("computador → sem loja", () => {
    expect(storeFor(DESKTOP)).toBeNull();
    expect(storeFor("")).toBeNull();
  });
});

describe("shouldShowAppBanner", () => {
  const base = { ua: IPHONE, fromQr: true, preview: false, paidReturn: false, dismissedAt: null, now: NOW };
  it("celular vindo do QR, nunca fechou → mostra", () => {
    expect(shouldShowAppBanner(base)).toBe(true);
  });
  it("sem QR (landing) → não mostra", () => {
    expect(shouldShowAppBanner({ ...base, fromQr: false })).toBe(false);
  });
  it("computador → não mostra", () => {
    expect(shouldShowAppBanner({ ...base, ua: DESKTOP })).toBe(false);
  });
  it("pré-visualização do painel ou volta do pagamento → não mostra", () => {
    expect(shouldShowAppBanner({ ...base, preview: true })).toBe(false);
    expect(shouldShowAppBanner({ ...base, paidReturn: true })).toBe(false);
  });
  it("fechou há menos de 7 dias → não mostra; depois de 7 dias → mostra de novo", () => {
    expect(APP_BANNER_SNOOZE_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(shouldShowAppBanner({ ...base, dismissedAt: NOW - APP_BANNER_SNOOZE_MS + 1000 })).toBe(false);
    expect(shouldShowAppBanner({ ...base, dismissedAt: NOW - APP_BANNER_SNOOZE_MS - 1000 })).toBe(true);
  });
  it("valor salvo inválido → trata como nunca fechou", () => {
    expect(shouldShowAppBanner({ ...base, dismissedAt: Number.NaN })).toBe(true);
  });
});

describe("storeOrder (selos da landing)", () => {
  it("Android vê o Google Play primeiro; iPhone e computador, a App Store", async () => {
    const { storeOrder } = await import("@/lib/app/app-download-banner");
    expect(storeOrder(ANDROID)).toEqual(["android", "ios"]);
    expect(storeOrder(IPHONE)).toEqual(["ios", "android"]);
    expect(storeOrder(DESKTOP)).toEqual(["ios", "android"]);
  });
});
