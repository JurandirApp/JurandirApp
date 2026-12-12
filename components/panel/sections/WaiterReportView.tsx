"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Dropdown } from "@/components/ui/Dropdown";
import { Icon } from "@/components/ui/Icon";
import { waiterReportAction } from "@/lib/actions/panel";
import type { OrdersPeriod } from "@/lib/domain/period";
import { periodToQuery } from "@/lib/domain/report-period";
import type { WaiterReport } from "@/lib/domain/waiter-report";
import { money } from "@/lib/panel/helpers";
import { usePanel } from "../context";
import { PeriodFilter } from "../PeriodFilter";

const ALL = "all";

/** Desempenho dos garçons: totais do período + por garçom + por mesa, com
 *  filtro de período e de garçom. */
export function WaiterReportView() {
  const { waiters, toast } = usePanel();
  const t = useTranslations("panel.garcons");
  const [period, setPeriod] = useState<OrdersPeriod>({ kind: "hoje" });
  const [waiterId, setWaiterId] = useState(ALL);
  const [report, setReport] = useState<WaiterReport | null>(null);
  // Carregando = a última resposta é de outro filtro (sem setState no efeito).
  const key = JSON.stringify([period, waiterId]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const loading = loadedKey !== key;

  const toastRef = useRef(toast);
  const tRef = useRef(t);
  useEffect(() => {
    toastRef.current = toast;
    tRef.current = t;
  });

  useEffect(() => {
    let alive = true;
    const k = JSON.stringify([period, waiterId]);
    waiterReportAction(period, waiterId === ALL ? null : waiterId)
      .then((r) => {
        if (!alive) return;
        setReport(r);
        setLoadedKey(k);
      })
      .catch(() => {
        if (!alive) return;
        toastRef.current(tRef.current("reportError"));
        setLoadedKey(k);
      });
    return () => {
      alive = false;
    };
  }, [period, waiterId]);

  const options = [
    { value: ALL, label: t("allWaiters"), icon: "groups" },
    ...waiters.map((w) => ({ value: w.id, label: w.name, icon: "person" })),
  ];
  const selected = options.find((o) => o.value === waiterId) ?? options[0];
  const all = waiterId === ALL;
  const qs = periodToQuery(period) + (all ? "" : `&garcom=${encodeURIComponent(waiterId)}`);
  const hasData = Boolean(report && report.totals.orders > 0);

  return (
    <div>
      <PeriodFilter value={period} onChange={setPeriod} />

      <Dropdown
        options={options}
        value={waiterId}
        onChange={setWaiterId}
        className="mb-4 inline-block"
        renderTrigger={({ open, toggle, id }) => (
          <button
            type="button"
            id={id}
            onClick={toggle}
            className="flex items-center gap-1.5 rounded-full border-2 border-ink/10 bg-white px-3 py-1.5 text-sm font-medium text-ink/80"
          >
            <Icon name={selected.icon} size={16} className="text-ink/50" />
            {selected.label}
            <Icon name={open ? "expand_less" : "expand_more"} size={16} className="text-ink/40" />
          </button>
        )}
      />

      <div className={loading ? "opacity-50 transition-opacity" : "transition-opacity"} aria-busy={loading}>
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat icon="table_restaurant" label={t("statTables")} value={String(report?.totals.tables ?? 0)} />
          <Stat icon="room_service" label={t("statOrders")} value={String(report?.totals.orders ?? 0)} />
          <Stat icon="payments" label={t("statValue")} value={money(report?.totals.value ?? 0)} />
          <Stat icon="volunteer_activism" label={t("statFee")} value={money(report?.totals.serviceFee ?? 0)} />
        </div>

        {hasData && (
          <div className="mb-4 flex flex-wrap gap-2">
            <a
              href={`/api/painel/garcons?${qs}`}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-ink/10 bg-white px-3 py-2 text-sm font-semibold text-ink/80 no-underline"
            >
              <Icon name="download" size={16} />
              {t("download")}
            </a>
            <a
              href={`/painel/garcons?${qs}`}
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-ink/10 bg-white px-3 py-2 text-sm font-semibold text-ink/80 no-underline"
            >
              <Icon name="print" size={16} />
              {t("printPdf")}
            </a>
          </div>
        )}

        {report && report.totals.orders === 0 ? (
          <div className="rounded-xl border-2 border-dashed border-ink/15 p-6 text-center text-sm text-ink/50">
            {t("reportEmpty")}
          </div>
        ) : (
          report && (
            <>
              {all && (
                <Block title={t("byWaiter")}>
                  <Row head cells={[t("colWaiter"), t("colTables"), t("colOrders"), t("colValue"), t("colFee")]} />
                  {report.byWaiter.map((w) => (
                    <Row
                      key={w.id}
                      onClick={() => setWaiterId(w.id)}
                      cells={[w.name, String(w.tables), String(w.orders), money(w.value), money(w.serviceFee)]}
                    />
                  ))}
                  <Row
                    total
                    cells={[
                      t("totalRow"),
                      String(report.totals.tables),
                      String(report.totals.orders),
                      money(report.totals.value),
                      money(report.totals.serviceFee),
                    ]}
                  />
                </Block>
              )}
              <Block title={t("byTable")}>
                <Row head cells={[t("colTable"), t("colOrders"), t("colValue")]} />
                {report.byTable.map((tb) => (
                  <Row
                    key={tb.label}
                    cells={[tb.label, String(tb.orders), money(tb.value)]}
                    sub={all ? tb.waiters.join(", ") : undefined}
                  />
                ))}
              </Block>
            </>
          )
        )}
        <p className="m-0 mt-3 text-[11px] leading-relaxed text-ink/45">{t("reportHint")}</p>
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white p-3" style={{ boxShadow: "0 4px 12px -6px rgba(12,67,71,.15)" }}>
      <p className="m-0 mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-ink/45">
        <Icon name={icon} size={14} />
        {label}
      </p>
      <p className="m-0 font-display text-lg font-extrabold text-ink">{value}</p>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-4 rounded-2xl bg-white p-3" style={{ boxShadow: "0 4px 12px -6px rgba(12,67,71,.15)" }}>
      <h3 className="m-0 mb-2 text-sm font-semibold text-ink/70">{title}</h3>
      <div className="flex flex-col">{children}</div>
    </div>
  );
}

/** Linha da tabela: 1ª coluna larga, demais numéricas à direita. */
function Row({
  cells,
  head = false,
  total = false,
  sub,
  onClick,
}: {
  cells: string[];
  head?: boolean;
  total?: boolean;
  sub?: string;
  onClick?: () => void;
}) {
  const [first, ...rest] = cells;
  const cls = head
    ? "text-[11px] font-semibold uppercase tracking-wide text-ink/40"
    : total
      ? "border-t-2 border-ink/15 text-sm font-extrabold text-ink"
      : "text-sm text-ink/80";
  const content = (
    <>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate">{first}</span>
        {sub && <span className="block truncate text-[11px] text-ink/45">{sub}</span>}
      </span>
      {rest.map((c, i) => (
        <span key={i} className="w-20 flex-none text-right tabular-nums">
          {c}
        </span>
      ))}
    </>
  );
  const base = `flex items-center gap-2 border-b border-ink/5 py-2 last:border-b-0 ${cls}`;
  return onClick ? (
    <button type="button" onClick={onClick} className={`${base} w-full bg-transparent hover:bg-ink/[0.03]`}>
      {content}
    </button>
  ) : (
    <div className={base}>{content}</div>
  );
}
