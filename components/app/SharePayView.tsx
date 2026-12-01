"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { money } from "@/lib/panel/helpers";
import { PM, isComingSoon } from "@/lib/data/app";
import type { ShareView } from "@/lib/db/split";
import { sharePageState } from "@/lib/app/share-page";
import type { TunaSessionResult } from "@/lib/payments/tuna-browser";
import {
  getShareAction,
  payShareAction,
  shareCardSessionAction,
  shareCardStatusAction,
} from "@/lib/actions/split";
import { TunaCardModal, type TunaChargeResult } from "./TunaCardModal";
import { useTunaFingerprint } from "./useTunaFingerprint";

const POLL_MS = 5000;

type ShareTarget = { dbId: string };

/** Página da parte: valor, itens, andamento da conta e o pagamento (Pix ou
 *  cartão Tuna). O estado vem SEMPRE do servidor (polling a cada 5 s enquanto
 *  a conta está aberta e a aba visível). */
export function SharePayView({
  code,
  initial,
  card,
}: {
  code: string;
  initial: ShareView | null;
  card: { credit: boolean; debit: boolean };
}) {
  const t = useTranslations("app.sharePay");
  const tApp = useTranslations("app");
  const [view, setView] = useState<ShareView | null>(initial);
  const [pix, setPix] = useState<{ payload: string; qrImage: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [cardMethod, setCardMethod] = useState<"credito" | "debito" | null>(null);
  const [justPaid, setJustPaid] = useState(false);

  const state = sharePageState(view);
  const terminal = state === "invalid" || state === "orderPaid" || state === "closed";

  const canCredit = card.credit && !isComingSoon("credito");
  // Débito liberado na página da parte (decisão do usuário, 2026-12-01), mesmo
  // com o débito ainda "em breve" no checkout do site: Tuna com 3DS.
  const canDebit = card.debit;
  // Antifraude da Tuna (Device Fingerprint): só quando há cartão nesta página.
  const deviceSessionId = useTunaFingerprint(canCredit || canDebit);
  const fpRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    fpRef.current = deviceSessionId;
  }, [deviceSessionId]);

  const refresh = useCallback(async () => {
    try {
      const v = await getShareAction(code);
      setView(v);
    } catch {
      /* transitório — o próximo tique tenta de novo */
    }
  }, [code]);

  // Polling enquanto a conta está aberta e a aba visível.
  useEffect(() => {
    if (terminal || !code) return;
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const id = window.setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [terminal, code, refresh]);

  const payPix = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await payShareAction(code, { method: "pix" });
      if (r.pix) setPix(r.pix);
      else if (r.error === "inPayment") setError(t("inPayment"));
      else if (r.error) await refresh();
      else setError(t("error"));
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  };

  const copyPix = () => {
    if (!pix?.payload) return;
    try {
      navigator.clipboard?.writeText(pix.payload);
    } catch {
      /* sem clipboard: mostra o retorno mesmo assim */
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  // Cartão (Tuna): a "ordem" do modal é a própria parte (id = código).
  const requestSession = async (id: string): Promise<TunaSessionResult> => {
    const r = await shareCardSessionAction(id, cardMethod === "debito" ? "debit" : "credit");
    if (r.ok) return { ok: true, sessionId: r.sessionId, tokenUrl: r.tokenUrl };
    return { ok: false, reason: r.error === "unavailable" ? "unavailable" : "notChargeable" };
  };
  const charge = async (
    id: string,
    cardToken: string,
    cpf: string,
    tuna: Parameters<Parameters<typeof TunaCardModal<ShareTarget>>[0]["charge"]>[3],
  ): Promise<TunaChargeResult<ShareTarget>> => {
    const fp = fpRef.current;
    const r = await payShareAction(id, {
      method: cardMethod === "debito" ? "debit" : "credit",
      cardToken,
      cpf,
      tuna: { ...tuna, ...(fp ? { deviceSessionId: fp } : {}) },
    });
    const order = { dbId: id };
    if (r.error === "alreadyPaid") return { ok: true, status: "paid", order };
    // Outra pessoa cobrando a mesma parte / desfecho incerto: nunca "recusado".
    if (r.error === "inPayment" || r.uncertain) return { ok: false, status: "pending", uncertain: true, order };
    if (r.error) return { ok: false, status: "failed", order };
    return {
      ok: r.status !== "failed",
      status: r.status,
      order,
      ...(r.statusDetail ? { detail: r.statusDetail } : {}),
      ...(r.challenge ? { challenge: r.challenge } : {}),
    };
  };

  const progress = view
    ? t("progress", { paid: view.order.paidCount, total: view.order.shareCount, amount: money(view.order.remaining) })
    : "";

  return (
    <div className="min-h-screen bg-[#F8EFDA] text-ink">
      <div className="mx-auto max-w-[448px] px-5 pb-16 pt-6">
        {view && (
          <div className="mb-5 flex items-center gap-3">
            {view.est.logo ? (
              // Logo do bar (URL do Cloudinary/externa).
              // eslint-disable-next-line @next/next/no-img-element
              <img src={view.est.logo} alt="" className="h-12 w-12 rounded-full bg-white object-cover" />
            ) : (
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-ink text-[#EDD8A3]">
                <Icon name="storefront" size={22} />
              </span>
            )}
            <div className="min-w-0">
              <p className="m-0 truncate font-display text-lg font-extrabold uppercase tracking-[-0.01em]">{view.est.name}</p>
              <p className="m-0 text-xs text-ink/60">{t("of", { code: view.order.code })}</p>
            </div>
          </div>
        )}

        <h1 className="m-0 mb-4 font-display text-2xl font-extrabold uppercase tracking-[-0.02em]">{t("title")}</h1>

        {state === "invalid" ? (
          <Notice icon="link_off" text={t("invalid")} />
        ) : (
          view && (
            <>
              <div className="mb-4 rounded-2xl bg-white p-4" style={{ boxShadow: "0 4px 12px -6px rgba(12,67,71,.15)" }}>
                <p className="m-0 text-xs font-semibold uppercase tracking-wide text-ink/50">
                  {t("yourPart")}
                  {view.label ? ` · ${view.label}` : ""}
                </p>
                <p className="m-0 mt-1 font-display text-3xl font-extrabold text-coral-emph">{money(view.amount)}</p>
                {view.items.length > 0 && (
                  <div className="mt-3 border-t border-[#f1f5f9] pt-2">
                    <p className="m-0 mb-1 text-xs font-semibold text-ink/60">{t("items")}</p>
                    {view.items.map((it, i) => (
                      <div key={i} className="flex justify-between py-0.5 text-sm text-ink/70">
                        <span className="truncate">
                          {it.units}× {it.name}
                        </span>
                        <span>{money(it.unitPrice * it.units)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <p className="m-0 mt-3 text-xs font-semibold text-[#d97706]">{progress}</p>
              </div>

              {state === "orderPaid" && <Notice icon="celebration" ok text={t("orderPaid")} />}
              {state === "closed" && <Notice icon="block" text={t("closed")} />}
              {state === "sharePaid" && <Notice icon="check_circle" ok text={justPaid ? t("thanks") : t("sharePaid")} />}
              {state === "paying" && !pix && (
                <>
                  <Notice icon="hourglass_top" text={t("paying")} />
                  {/* Pix já gerado nesta parte (ex.: reabriu o link): o MESMO QR. */}
                  <MethodButton icon={PM.pix.icon} color={PM.pix.color} label={t("pixShow")} disabled={busy} onClick={() => void payPix()} />
                </>
              )}

              {pix && state !== "sharePaid" && state !== "orderPaid" && (
                <div className="mb-4 rounded-2xl bg-white p-4 text-center" style={{ boxShadow: "0 4px 12px -6px rgba(12,67,71,.15)" }}>
                  <p className="m-0 font-semibold">{t("pixTitle")}</p>
                  <p className="m-0 mb-2 text-xs text-ink/60">{t("pixHint")}</p>
                  {pix.qrImage && (
                    // QR Pix em base64 vindo do gateway; next/image não otimiza data-URI.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`data:image/png;base64,${pix.qrImage}`} alt="QR Pix" className="mx-auto h-48 w-48 rounded-lg" />
                  )}
                  <button
                    type="button"
                    onClick={copyPix}
                    className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl py-3 text-sm font-bold"
                    style={{ background: copied ? "#10b981" : "#141821", color: copied ? "#fff" : "#EDD8A3" }}
                  >
                    <Icon name={copied ? "check" : "content_copy"} size={16} />
                    {copied ? tApp("pixCopied") : tApp("pixCopy")}
                  </button>
                  <p className="m-0 mt-3 text-[13px] text-[#d97706]">{t("pixWaiting")}</p>
                </div>
              )}

              {state === "open" && !pix && (
                <>
                  <h2 className="m-0 mb-2 text-sm font-semibold text-ink/70">{t("choose")}</h2>
                  <div className="flex flex-col gap-2">
                    <MethodButton icon={PM.pix.icon} color={PM.pix.color} label={t("pix")} disabled={busy} onClick={() => void payPix()} />
                    {canCredit && (
                      <MethodButton
                        icon={PM.credito.icon}
                        color={PM.credito.color}
                        label={t("credit")}
                        disabled={busy}
                        onClick={() => setCardMethod("credito")}
                      />
                    )}
                    {canDebit && (
                      <MethodButton
                        icon={PM.debito.icon}
                        color={PM.debito.color}
                        label={t("debit")}
                        disabled={busy}
                        onClick={() => setCardMethod("debito")}
                      />
                    )}
                  </div>
                </>
              )}

              {error && <p className="m-0 mt-3 text-sm font-semibold text-[#b91c1c]">{error}</p>}
            </>
          )
        )}
      </div>

      {cardMethod && view && (
        <TunaCardModal<ShareTarget>
          amount={view.amount}
          method={cardMethod}
          createOrder={async () => ({ order: { dbId: code } })}
          requestSession={requestSession}
          charge={charge}
          checkStatus={async (id) => ({ ...(await shareCardStatusAction(id)), order: { dbId: id } })}
          onApproved={() => {
            setCardMethod(null);
            setJustPaid(true);
            void refresh();
          }}
          onUncertain={() => {
            setCardMethod(null);
            void refresh();
          }}
          onClose={() => setCardMethod(null)}
        />
      )}
    </div>
  );
}

function Notice({ icon, text, ok = false }: { icon: string; text: string; ok?: boolean }) {
  return (
    <div
      className="mb-4 flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm font-medium"
      style={{ background: ok ? "#ecfdf5" : "#fffbeb", color: ok ? "#047857" : "#92400e" }}
    >
      <Icon name={icon} size={20} className="mt-px flex-shrink-0" />
      <span>{text}</span>
    </div>
  );
}

function MethodButton({
  icon,
  color,
  label,
  disabled,
  onClick,
}: {
  icon: string;
  color: string;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-3 rounded-2xl border-2 border-[#e2e8f0] bg-white p-3 text-left disabled:opacity-60"
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-full text-white" style={{ background: color }}>
        <Icon name={icon} size={18} />
      </span>
      <span className="flex-1 font-semibold">{label}</span>
      <Icon name="chevron_right" size={20} className="text-ink/40" />
    </button>
  );
}
