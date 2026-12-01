"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { money } from "@/lib/panel/helpers";
import { qrSvg } from "@/lib/qr/encode";
import type { ClientOrder, Share } from "@/lib/app/helpers";
import { buildSplitPayment, draftFromShares, expandUnits, type SplitDraft } from "@/lib/app/split-editor";
import { ownerTokenFor } from "@/lib/app/split-owner";
import { editSplitAction } from "@/lib/actions/split";
import { SplitEditor } from "./SplitEditor";

export const SHARE_BASE_URL = "https://jurandir.app.br/pagar/";

const noopSubscribe = () => () => {};

/** Acompanhamento da conta dividida com link: cada parte com status, QR e
 *  link pra compartilhar; quem abriu edita os valores enquanto ninguém começou
 *  a pagar. A atualização ao vivo vem do polling de "Meus pedidos". */
export function SplitTracker({ order, barName }: { order: ClientOrder; barName: string }) {
  const t = useTranslations("app.split");
  const splits = order.splits ?? [];
  const paidCount = splits.filter((s) => s.paid).length;
  const remaining = splits.filter((s) => !s.paid).reduce((acc, s) => acc + Math.round(s.amount * 100), 0) / 100;
  const started = splits.some((s) => s.paid || s.inPayment);
  // Só no navegador (localStorage / Web Share); no servidor = sem edição/sem "compartilhar".
  const ownerToken = useSyncExternalStore(
    noopSubscribe,
    () => (order.dbId ? ownerTokenFor(order.dbId) : null),
    () => null,
  );
  const canShare = useSyncExternalStore(
    noopSubscribe,
    () => typeof navigator !== "undefined" && "share" in navigator,
    () => false,
  );
  const [forbidden, setForbidden] = useState(false);
  const canEdit = !!ownerToken && !started && !forbidden && order.status === "aguardando";

  const [open, setOpen] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const [editing, setEditing] = useState<SplitDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const units = useMemo(
    () => expandUnits(order.items.map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.price }))),
    [order.items],
  );
  const mode: "AMOUNTS" | "ITEMS" = splits.some((s) => s.items?.length) ? "ITEMS" : "AMOUNTS";

  const name = (s: Share, i: number) => s.label?.trim() || t("part", { n: i + 1 });
  const link = (s: Share) => `${SHARE_BASE_URL}${s.code}`;

  const copy = (i: number, text: string) => {
    try {
      navigator.clipboard?.writeText(text);
    } catch {
      /* sem clipboard: mostra o retorno mesmo assim */
    }
    setCopied(i);
    window.setTimeout(() => setCopied((c) => (c === i ? null : c)), 2000);
  };
  const message = (s: Share) => t("shareMsg", { bar: barName, amount: money(s.amount), link: link(s) });

  const save = async () => {
    if (!editing || !ownerToken || !order.dbId || saving) return;
    const built = buildSplitPayment(editing, units, order.grand, order.total);
    if (!built.ok) {
      setNotice({ ok: false, text: t(`err.${built.error}`) });
      return;
    }
    setSaving(true);
    try {
      const r = await editSplitAction(order.dbId, ownerToken, built.payment.shares);
      if (r.ok) {
        setEditing(null);
        setNotice({ ok: true, text: t("editSaved") });
      } else if (r.error === "started") {
        setEditing(null);
        setNotice({ ok: false, text: t("editStarted") });
      } else if (r.error === "forbidden") {
        setEditing(null);
        setForbidden(true);
      } else {
        setNotice({ ok: false, text: r.error === "invalid" ? t("editError") : t(`err.${r.error}`) });
      }
    } catch {
      setNotice({ ok: false, text: t("editError") });
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    const built = buildSplitPayment(editing, units, order.grand, order.total);
    return (
      <div className="text-left">
        <SplitEditor units={units} total={order.grand} subtotal={order.total} draft={editing} onChange={setEditing} />
        {notice && !notice.ok && <p className="m-0 mt-2 text-xs font-semibold text-[#b91c1c]">{notice.text}</p>}
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setNotice(null);
            }}
            className="flex-1 rounded-xl border border-[#e2e8f0] bg-white py-2.5 text-sm font-semibold text-ink/70"
          >
            {t("editCancel")}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!built.ok || saving}
            className="flex-1 rounded-xl py-2.5 text-sm font-bold text-white"
            style={{ background: built.ok && !saving ? "#FF6B4A" : "#cbd5e1" }}
          >
            {t("editSave")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="text-left">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-semibold">{t("progress", { paid: paidCount, total: splits.length })}</span>
        {remaining > 0 && (
          <span className="text-xs font-semibold text-[#d97706]">{t("remaining", { amount: money(remaining) })}</span>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {splits.map((s, i) => {
          const status = s.paid
            ? { text: t("statusPaid"), color: "#059669", icon: "check" }
            : s.inPayment
              ? { text: t("statusPaying"), color: "#2563eb", icon: "hourglass_top" }
              : { text: t("statusOpen"), color: "#d97706", icon: "schedule" };
          return (
            <div key={s.code ?? i} className="rounded-xl border border-[#e2e8f0] bg-white p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                  <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[#f1f5f9] text-xs font-bold">
                    {i + 1}
                  </span>
                  <span className="truncate">{name(s, i)}</span>
                </span>
                <span className="flex flex-shrink-0 items-center gap-2">
                  <span className="text-sm font-bold">{money(s.amount)}</span>
                  <span className="flex items-center gap-0.5 text-[11px] font-semibold" style={{ color: status.color }}>
                    <Icon name={status.icon} size={13} />
                    {status.text}
                  </span>
                </span>
              </div>

              {!s.paid && s.code && (
                <>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => copy(i, link(s))}
                      className="flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold"
                      style={{ background: copied === i ? "#10b981" : "#141821", color: copied === i ? "#fff" : "#EDD8A3" }}
                    >
                      <Icon name={copied === i ? "check" : "link"} size={13} />
                      {copied === i ? t("linkCopied") : t("copyLink")}
                    </button>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(message(s))}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 rounded-full bg-[#25D366] px-3 py-1.5 text-xs font-bold text-white no-underline"
                    >
                      <Icon name="chat" size={13} />
                      {t("whats")}
                    </a>
                    {canShare && (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.share({ text: message(s), url: link(s) }).catch(() => {});
                        }}
                        className="flex items-center gap-1 rounded-full border border-[#e2e8f0] px-3 py-1.5 text-xs font-semibold text-ink/70"
                      >
                        <Icon name="share" size={13} />
                        {t("share")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpen((o) => (o === i ? null : i))}
                      className="flex items-center gap-1 rounded-full border border-[#e2e8f0] px-3 py-1.5 text-xs font-semibold text-ink/70"
                    >
                      <Icon name="qr_code_2" size={13} />
                      {open === i ? t("hideQr") : t("showQr")}
                    </button>
                  </div>
                  {open === i && (
                    <div className="mt-2 flex flex-col items-center gap-1">
                      <div
                        className="h-44 w-44"
                        // SVG gerado aqui mesmo (lib/qr/encode) a partir do link fixo da parte.
                        dangerouslySetInnerHTML={{ __html: qrSvg(link(s)) }}
                      />
                      <span className="font-mono text-xs tracking-[.2em] text-ink/60">{s.code}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {notice && <p className={`m-0 mt-2 text-xs font-semibold ${notice.ok ? "text-[#059669]" : "text-[#b91c1c]"}`}>{notice.text}</p>}

      {canEdit && (
        <button
          type="button"
          onClick={() => {
            setNotice(null);
            setEditing(draftFromShares(splits, units, mode));
          }}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-coral bg-white py-2.5 text-sm font-semibold text-coral-emph"
        >
          <Icon name="edit" size={15} />
          {t("edit")}
        </button>
      )}
    </div>
  );
}
