"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { saveQrTentConfigAction } from "@/lib/actions/panel";
import {
  QR_TENT_LIMITS,
  normalizeQrTentConfig,
  resolveQrTentTexts,
  type QrTentConfig,
  type QrTentTextKey,
} from "@/lib/domain/qr-tent";
import { QrTent } from "./QrTent";

type Card = { id: string; label: string; svg: string };

const FIELDS: { key: QrTentTextKey; label: string; multiline?: boolean }[] = [
  { key: "headline1", label: "tentFHeadline1" },
  { key: "headline2", label: "tentFHeadline2" },
  { key: "bubble", label: "tentFBubble" },
  { key: "address", label: "tentFAddress", multiline: true },
  { key: "hours", label: "tentFHours", multiline: true },
];

// Cores rápidas pro fundo do círculo da logo. Na impressão os displays ficam
// encostados (gap 0): um corte na borda separa dois de uma vez.
const LOGO_BGS = ["#ffffff", "#0f4170", "#1b1a18", "#edd8a3", "#d9363e"];

/**
 * Edição do display de mesa + folha de impressão. Os campos mostram o padrão
 * como placeholder; em branco = padrão. A prévia muda na hora; "Salvar" grava
 * pro estabelecimento (vale pras próximas impressões).
 */
export function QrTentStudio({
  cards,
  saved,
  defaults,
  estName,
  logoImg,
  fontFamily,
  printToken,
}: {
  cards: Card[];
  saved: QrTentConfig;
  defaults: Record<QrTentTextKey, string | null>;
  estName: string;
  logoImg: string | null;
  fontFamily?: string;
  /** Aberto pelo app (link temporário): salvar usa o token em vez da sessão. */
  printToken?: string;
}) {
  const t = useTranslations("panel.qr");
  const [cfg, setCfg] = useState<QrTentConfig>(saved);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [open, setOpen] = useState(false);

  const texts = resolveQrTentTexts(cfg, defaults);
  const set = (patch: Partial<QrTentConfig>) => {
    setCfg((c) => ({ ...c, ...patch }));
    setStatus("idle");
  };

  const save = async () => {
    setStatus("saving");
    const r = await saveQrTentConfigAction(normalizeQrTentConfig(cfg), printToken).catch(() => ({
      ok: false as const,
    }));
    if (r.ok && "config" in r && r.config) {
      setCfg(r.config);
      setStatus("saved");
    } else {
      setStatus("error");
    }
  };

  const input =
    "w-full rounded-xl border border-ink/15 bg-white px-3 py-2 text-sm outline-none focus:border-ink";

  return (
    <>
      <div className="mx-auto mb-6 max-w-[1000px] rounded-2xl border-2 border-ink bg-white p-4 print:hidden">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-center justify-between bg-transparent p-0 text-left"
        >
          <span className="flex items-center gap-1.5 font-display text-[15px] font-semibold text-ink/80">
            <Icon name="edit" size={16} className="text-ocean-700" />
            {t("tentEditTitle")}
          </span>
          <Icon name={open ? "expand_less" : "expand_more"} size={20} className="text-ink/50" />
        </button>

        {open && (
          <div className="mt-3">
            <p className="m-0 mb-3 text-xs text-ink/50">{t("tentEditHint")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map((f) => (
                <label key={f.key} className="flex flex-col gap-1 text-xs font-medium text-ink/60">
                  {t(f.label)}
                  {f.multiline ? (
                    <textarea
                      rows={2}
                      value={cfg[f.key] ?? ""}
                      maxLength={QR_TENT_LIMITS[f.key]}
                      placeholder={defaults[f.key] ?? t("tentFEmpty")}
                      onChange={(e) => set({ [f.key]: e.target.value } as Partial<QrTentConfig>)}
                      className={`${input} resize-none`}
                    />
                  ) : (
                    <input
                      value={cfg[f.key] ?? ""}
                      maxLength={QR_TENT_LIMITS[f.key]}
                      placeholder={defaults[f.key] ?? t("tentFEmpty")}
                      onChange={(e) => set({ [f.key]: e.target.value } as Partial<QrTentConfig>)}
                      className={input}
                    />
                  )}
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink/70">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cfg.showLabel}
                  onChange={(e) => set({ showLabel: e.target.checked })}
                />
                {t("tentFShowLabel")}
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cfg.showLogo}
                  onChange={(e) => set({ showLogo: e.target.checked })}
                />
                {t("tentFShowLogo")}
              </label>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-medium text-ink/60">
              {t("tentFLogoBg")}
              {LOGO_BGS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={c}
                  onClick={() => set({ logoBg: c })}
                  className="h-6 w-6 rounded-full p-0"
                  style={{
                    background: c,
                    border: (cfg.logoBg ?? "#ffffff") === c ? "2px solid #FF6B4A" : "1px solid rgba(20,24,33,.25)",
                  }}
                />
              ))}
              {/* Sem fundo: tira a cor e a borda do círculo. */}
              <button
                type="button"
                onClick={() => set({ logoBg: "transparent" })}
                className="flex h-6 items-center gap-1 rounded-full bg-white px-2 text-[11px] font-semibold text-ink/70"
                style={{
                  border: cfg.logoBg === "transparent" ? "2px solid #FF6B4A" : "1px solid rgba(20,24,33,.25)",
                }}
              >
                <span
                  aria-hidden
                  className="h-3.5 w-3.5 rounded-full"
                  style={{
                    backgroundImage:
                      "linear-gradient(45deg,#ccc 25%,transparent 25%,transparent 75%,#ccc 75%),linear-gradient(45deg,#ccc 25%,#fff 25%,#fff 75%,#ccc 75%)",
                    backgroundSize: "6px 6px",
                    backgroundPosition: "0 0,3px 3px",
                  }}
                />
                {t("tentFLogoNoBg")}
              </button>
              <input
                type="color"
                value={cfg.logoBg && cfg.logoBg !== "transparent" ? cfg.logoBg : "#ffffff"}
                onChange={(e) => set({ logoBg: e.target.value })}
                aria-label={t("tentFLogoBg")}
                className="h-6 w-8 cursor-pointer border-0 bg-transparent p-0"
              />
            </div>
            <p className="m-0 mt-2 text-[11px] text-ink/40">{t("tentLogoHint")}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={save}
                disabled={status === "saving"}
                className="flex items-center gap-1 rounded-xl bg-coral px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                <Icon name="save" size={16} />
                {status === "saving" ? t("tentSaving") : t("tentSave")}
              </button>
              <button
                type="button"
                onClick={() =>
                  set({
                    ...Object.fromEntries(FIELDS.map((f) => [f.key, undefined])),
                    logoBg: undefined,
                    showLabel: true,
                    showLogo: true,
                  })
                }
                className="rounded-xl border border-ink/15 bg-white px-4 py-2 text-sm font-semibold text-ink/70"
              >
                {t("tentReset")}
              </button>
              {status === "saved" && <span className="text-xs font-semibold text-[#047857]">{t("tentSaved")}</span>}
              {status === "error" && <span className="text-xs font-semibold text-[#b91c1c]">{t("tentSaveError")}</span>}
            </div>
          </div>
        )}
      </div>

      <div className="qr-sheet mx-auto flex max-w-[1000px] flex-wrap justify-center gap-4 print:max-w-none print:gap-0">
        {cards.map((c) => (
          <QrTent
            key={c.id}
            label={c.label}
            qrSvg={c.svg}
            estName={estName}
            logoImg={logoImg}
            address={texts.address}
            hours={texts.hours}
            texts={{
              headline1: texts.headline1 ?? "",
              headline2: texts.headline2 ?? "",
              bubble: texts.bubble ?? "",
            }}
            showLabel={cfg.showLabel}
            showLogo={cfg.showLogo}
            logoBg={cfg.logoBg}
            fontFamily={fontFamily}
          />
        ))}
      </div>
    </>
  );
}
