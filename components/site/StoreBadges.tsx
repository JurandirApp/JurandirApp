"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { APP_STORE_URL, PLAY_STORE_URL, storeOrder } from "@/lib/app/app-download-banner";

const APPLE =
  "M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701";
const PLAY =
  "M22.018 13.298l-3.919 2.218-3.515-3.493 3.543-3.521 3.891 2.202a1.49 1.49 0 0 1 0 2.594zM1.337.924a1.486 1.486 0 0 0-.112.568v21.017c0 .217.045.419.124.6l11.155-11.087L1.337.924zm12.207 10.065l3.258-3.238L3.45.195a1.466 1.466 0 0 0-.946-.179l11.04 10.973zm0 2.067l-11 10.933c.298.036.612-.016.906-.183l13.324-7.54-3.23-3.21z";

const noopSubscribe = () => () => {};

/** Selos "App Store" / "Google Play" com o link do Jurandir em cada loja. A
 *  loja do aparelho vem primeiro. */
export function StoreBadges({ className = "", tone = "dark" }: { className?: string; tone?: "dark" | "light" }) {
  const t = useTranslations("stores");
  // No servidor (e na hidratação) App Store primeiro; no navegador, a loja do aparelho.
  const first = useSyncExternalStore(
    noopSubscribe,
    () => storeOrder(navigator.userAgent)[0],
    () => "ios" as const,
  );
  const order: ("ios" | "android")[] = first === "android" ? ["android", "ios"] : ["ios", "android"];

  // Mesmo estilo dos cards do site: pílula branca, borda escura e sombra
  // deslocada (no rodapé escuro a sombra é coral). Ícone num círculo amarelo.
  const cls =
    tone === "dark"
      ? "border-ink shadow-[4px_4px_0_#141821] hover:shadow-[6px_6px_0_#141821]"
      : "border-white shadow-[4px_4px_0_#FF6B4A] hover:shadow-[6px_6px_0_#FF6B4A]";

  const badge = (p: "ios" | "android") => {
    const ios = p === "ios";
    return (
      <a
        key={p}
        href={ios ? APP_STORE_URL : PLAY_STORE_URL}
        target="_blank"
        rel="noopener"
        className={`group inline-flex items-center gap-3 rounded-full border-2 bg-white py-1.5 pl-1.5 pr-5 text-ink no-underline transition-all duration-150 hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none ${cls}`}
      >
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-sun transition-transform duration-150 group-hover:rotate-[-8deg]">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" className={ios ? "" : "ml-0.5"}>
            <path d={ios ? APPLE : PLAY} />
          </svg>
        </span>
        <span className="flex flex-col text-left leading-none">
          <span className="text-[10px] font-semibold uppercase tracking-[.08em] text-ink/55">
            {t(ios ? "appStoreSmall" : "googlePlaySmall")}
          </span>
          <span className="mt-1 font-display text-[17px] font-extrabold tracking-[-0.01em]">
            {ios ? "App Store" : "Google Play"}
          </span>
        </span>
      </a>
    );
  };

  return <div className={`flex flex-wrap gap-4 ${className}`}>{order.map(badge)}</div>;
}
