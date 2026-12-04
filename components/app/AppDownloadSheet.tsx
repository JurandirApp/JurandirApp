"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import {
  APP_BANNER_STORAGE_KEY,
  shouldShowAppBanner,
  storeFor,
  type Store,
} from "@/lib/app/app-download-banner";

// Convite para baixar o app quando o cliente chega pelo QR da mesa (celular).
// Decide só no navegador (UA + localStorage), depois de montar — o HTML do
// servidor nunca traz a janela, então não há divergência na hidratação.
export function AppDownloadSheet({ fromQr, preview }: { fromQr: boolean; preview: boolean }) {
  const t = useTranslations("app.appBanner");
  const [store, setStore] = useState<Store | null>(null);

  useEffect(() => {
    let dismissedAt: number | null = null;
    try {
      const raw = window.localStorage.getItem(APP_BANNER_STORAGE_KEY);
      dismissedAt = raw ? Number(raw) : null;
    } catch {
      /* sem localStorage (aba anônima restrita): mostra normalmente */
    }
    const ua = navigator.userAgent;
    if (!shouldShowAppBanner({ ua, fromQr, preview, paidReturn: false, dismissedAt, now: Date.now() })) return;
    const id = window.setTimeout(() => setStore(storeFor(ua)), 600);
    return () => window.clearTimeout(id);
  }, [fromQr, preview]);

  if (!store) return null;

  const close = () => {
    try {
      window.localStorage.setItem(APP_BANNER_STORAGE_KEY, String(Date.now()));
    } catch {
      /* ignora */
    }
    setStore(null);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40"
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-banner-title"
    >
      <div
        className="animate-rise-in w-full max-w-[480px] rounded-t-28 bg-white px-6 pb-7 pt-5 text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-ink/15" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/jurandir-mascot.svg" alt="" className="mx-auto h-16 w-16" />
        <h2 id="app-banner-title" className="m-0 mt-3 font-display text-[22px] font-extrabold">
          {t("title")}
        </h2>
        <p className="m-0 mt-1.5 text-[14px] text-ink/60">{t("body")}</p>
        <a
          href={store.url}
          onClick={close}
          rel="noopener"
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-ink px-4 py-3.5 text-[15px] font-bold text-sand no-underline"
        >
          <Icon name="download" size={18} />
          {store.platform === "ios" ? t("appStore") : t("googlePlay")}
        </a>
        <p className="m-0 mt-2 text-[11px] text-ink/40">{t("alreadyHave")}</p>
        <button
          type="button"
          onClick={close}
          className="mt-3 bg-transparent text-[14px] font-bold text-ink/55 underline underline-offset-2"
        >
          {t("continue")}
        </button>
      </div>
    </div>
  );
}
