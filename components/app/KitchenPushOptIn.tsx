"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { subscribeKitchenReminderAction } from "@/lib/actions/push";

type State = "idle" | "working" | "on" | "denied" | "error" | "unsupported";

/**
 * "Me avise quando a cozinha estiver fechando" (tela de pedido confirmado do
 * site): pede permissão de notificação, registra o service worker e manda a
 * assinatura pro servidor, que agenda os avisos de 30 e 10 min. Some quando o
 * navegador não suporta (ex.: iPhone fora da tela inicial) ou não há o que avisar.
 */
export function KitchenPushOptIn({ orderId, pushKey }: { orderId: string; pushKey: string }) {
  const t = useTranslations("app");
  const locale = useLocale();
  const storeKey = `jur_kpush_${orderId}`;
  // Estado inicial lido do navegador (esta tela só aparece no cliente, depois
  // do pedido — nunca no HTML do servidor).
  const [state, setState] = useState<State>(() => {
    const supported =
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window;
    if (!supported) return "unsupported";
    if (Notification.permission === "denied") return "denied";
    try {
      if (localStorage.getItem(storeKey) === "1") return "on";
    } catch {
      /* sem storage: segue */
    }
    return "idle";
  });

  if (state === "unsupported") return null;

  const enable = async () => {
    setState("working");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "denied" : "idle");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlB64ToBytes(pushKey),
        }));
      const r = await subscribeKitchenReminderAction(orderId, sub.toJSON(), locale);
      if (!r.ok) return setState("error");
      try {
        localStorage.setItem(storeKey, "1");
      } catch {
        /* ok */
      }
      setState("on");
    } catch {
      setState("error");
    }
  };

  if (state === "on") {
    return (
      <p className="m-0 mt-3 flex items-center justify-center gap-1.5 text-xs font-semibold text-[#047857]">
        <Icon name="notifications_active" size={15} />
        {t("kitchenPushOn")}
      </p>
    );
  }
  if (state === "denied") {
    return <p className="m-0 mt-3 text-center text-[11px] text-ink/45">{t("kitchenPushDenied")}</p>;
  }
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={enable}
        disabled={state === "working"}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-ink bg-white py-2.5 text-sm font-semibold text-ink disabled:opacity-60"
      >
        <Icon name="notifications" size={16} />
        {t("kitchenPushCta")}
      </button>
      {state === "error" && <p className="m-0 mt-1.5 text-center text-[11px] text-[#b91c1c]">{t("kitchenPushError")}</p>}
    </div>
  );
}

function urlB64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
