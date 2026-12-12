"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { dailyMovementAction } from "@/lib/actions/daily-movement";
import { movementMethodText, type DailyMovement } from "@/lib/domain/daily-movement";
import { brDateTime, type MethodKey } from "@/lib/domain/invoice-report";
import { money } from "@/lib/panel/helpers";
import { usePanel } from "../context";

const DAY = 24 * 60 * 60 * 1000;
const shift = (ymd: string, days: number) =>
  new Date(Date.parse(`${ymd}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Aba "Movimento": fechamento do dia (padrão: hoje), com baixar e imprimir. */
export function MovimentoSection() {
  const { toast } = usePanel();
  const t = useTranslations("panel.movement");
  // "" = hoje (o servidor resolve o dia operacional com a virada do bar).
  const [date, setDate] = useState("");
  const [m, setM] = useState<DailyMovement | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const loading = loadedKey !== date;

  const toastRef = useRef(toast);
  const tRef = useRef(t);
  useEffect(() => {
    toastRef.current = toast;
    tRef.current = t;
  });

  useEffect(() => {
    let alive = true;
    dailyMovementAction(date || null)
      .then((r) => alive && setM(r))
      .catch(() => alive && toastRef.current(tRef.current("loadError")))
      .finally(() => alive && setLoadedKey(date));
    return () => {
      alive = false;
    };
  }, [date]);

  const shown = m?.date ?? "";
  const s = m?.summary;
  const qs = shown ? `data=${shown}` : "";

  return (
    <div>
      <div className="mb-4 rounded-2xl bg-ink p-4 text-sand">
        <h2 className="m-0 flex items-center gap-1.5 font-display text-base font-extrabold">
          <Icon name="point_of_sale" size={16} className="text-sun" />
          {t("title")}
        </h2>
        <p className="m-0 mt-1 text-xs text-sand/70">{t("description")}</p>
      </div>

      <div className="mb-4 rounded-2xl border-2 border-ink bg-white p-4 shadow-hard">
        <div className="flex flex-wrap items-end gap-2">
          <button
            type="button"
            aria-label={t("prevDay")}
            disabled={!shown}
            onClick={() => setDate(shift(shown, -1))}
            className="rounded-lg border-2 border-ink/15 bg-white p-2 text-ink/70"
          >
            <Icon name="chevron_left" size={18} />
          </button>
          <label className="block text-[11px] font-bold uppercase tracking-wide text-ink/60">
            {t("date")}
            <input
              type="date"
              value={shown}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="mt-1 block rounded-lg border-2 border-ink/15 bg-white px-3 py-2 text-sm normal-case outline-none focus:border-ink"
            />
          </label>
          <button
            type="button"
            aria-label={t("nextDay")}
            disabled={!shown}
            onClick={() => setDate(shift(shown, 1))}
            className="rounded-lg border-2 border-ink/15 bg-white p-2 text-ink/70"
          >
            <Icon name="chevron_right" size={18} />
          </button>
          <button
            type="button"
            onClick={() => setDate("")}
            className={`rounded-full border-2 px-3.5 py-1.5 text-xs font-bold ${
              date === "" ? "border-ink bg-ink text-sand" : "border-ink/15 bg-white text-ink/70"
            }`}
          >
            {t("today")}
          </button>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <a
            href={`/api/painel/movimento?${qs}`}
            className="flex items-center gap-1.5 rounded-xl bg-coral px-4 py-2.5 text-sm font-semibold text-white no-underline"
          >
            <Icon name="table_view" size={16} />
            {t("downloadSheet")}
          </a>
          <a
            href={`/painel/movimento?${qs}`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 rounded-xl border-2 border-ink bg-white px-4 py-2 text-sm font-semibold text-ink no-underline"
          >
            <Icon name="print" size={16} />
            {t("printPdf")}
          </a>
        </div>
      </div>

      {!s ? (
        <div className="rounded-2xl border-2 border-ink bg-white p-10 text-center text-sm text-ink/50 shadow-hard">
          {loading ? t("loading") : t("loadError")}
        </div>
      ) : (
        <div className={loading ? "opacity-50 transition-opacity" : "transition-opacity"} aria-busy={loading}>
          <div className="mb-4 grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))" }}>
            <Stat label={t("total")} value={money(s.total)} />
            <Stat label={t("serviceFee")} value={money(s.serviceFee)} />
            <Stat label={t("discount")} value={money(s.discount)} />
            <Stat label={t("net")} value={money(s.net)} accent />
          </div>

          {s.orders === 0 ? (
            <div className="rounded-2xl border-2 border-ink bg-white p-10 text-center text-sm text-ink/50 shadow-hard">
              {t("empty")}
            </div>
          ) : (
            <>
              <div className="mb-4 grid gap-3 md:grid-cols-2">
                <Card title={t("summary")}>
                  <Line left={t("orders")} right={String(s.orders)} />
                  <Line left={t("subtotal")} right={money(s.subtotal)} />
                  <Line left={t("discount")} right={money(s.discount)} />
                  <Line left={t("serviceFee")} right={money(s.serviceFee)} />
                  <Line left={t("platformFee")} right={money(s.platformFee)} />
                  <Line left={t("total")} right={money(s.total)} bold />
                  <Line left={t("gatewayFee")} right={money(s.gatewayFee)} />
                  <Line left={t("net")} right={money(s.net)} bold />
                </Card>
                <div className="flex flex-col gap-3">
                  <Card title={t("byMethod")}>
                    {(Object.keys(s.byMethod) as MethodKey[])
                      .filter((k) => s.byMethod[k] > 0)
                      .map((k) => (
                        <Line key={k} left={t(`method.${k}`)} right={money(s.byMethod[k])} />
                      ))}
                  </Card>
                  {s.byPartner.length > 0 && (
                    <Card title={t("byPartner")}>
                      {s.byPartner.map((p) => (
                        <Line
                          key={p.partner}
                          left={`${p.partner} · ${t("partnerOrders", { n: p.orders })}`}
                          right={money(p.discount)}
                        />
                      ))}
                    </Card>
                  )}
                </div>
              </div>

              <Card title={t("ordersTitle")}>
                <div className="flex items-center gap-2 border-b border-ink/10 pb-1.5 text-[11px] font-bold uppercase tracking-wide text-ink/45">
                  <span className="w-12 flex-none">{t("colTime")}</span>
                  <span className="min-w-0 flex-1">{t("colOrder")}</span>
                  <span className="w-24 flex-none text-right">{t("colTotal")}</span>
                </div>
                {[...m.rows].reverse().map((r) => (
                  <div key={r.id} className="flex items-center gap-2 border-b border-ink/5 py-2 text-sm last:border-0">
                    <span className="w-12 flex-none tabular-nums text-ink/60">{brDateTime(r.at).time}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-ink/85">
                        #{r.number} · {r.table}
                      </span>
                      <span className="block truncate text-[11px] text-ink/50">
                        {r.waiters.join(", ") || t("noWaiter")} · {movementMethodText(r)}
                        {r.couponPartner ? ` · ${t("coupon")} ${r.couponPartner}` : ""}
                      </span>
                    </span>
                    <span className="w-24 flex-none text-right font-bold tabular-nums">{money(r.total)}</span>
                  </div>
                ))}
              </Card>
            </>
          )}
          <p className="m-0 mt-3 text-[11px] leading-relaxed text-ink/45">{t("hint")}</p>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl border-2 border-ink bg-white p-3 shadow-hard">
      <div className="text-[11px] font-bold uppercase tracking-wide text-ink/55">{label}</div>
      <div className={`mt-1 font-display text-xl font-extrabold ${accent ? "text-coral" : "text-ink"}`}>{value}</div>
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border-2 border-ink bg-white p-4 shadow-hard">
      <h3 className="m-0 mb-2 font-display text-sm font-extrabold">{title}</h3>
      {children}
    </div>
  );
}

function Line({ left, right, bold }: { left: string; right: string; bold?: boolean }) {
  return (
    <div className="flex justify-between gap-3 border-b border-ink/5 py-1.5 text-sm last:border-0">
      <span className={bold ? "font-bold text-ink" : "text-ink/80"}>{left}</span>
      <span className={bold ? "font-extrabold" : "font-bold"}>{right}</span>
    </div>
  );
}
