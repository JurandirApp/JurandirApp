"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { money, ymd } from "@/lib/panel/helpers";
import { invoiceReportAction, markInvoiceIssuedAction } from "@/lib/actions/invoice-report";
import { brDateTime, methodText, type InvoiceReport, type MethodKey } from "@/lib/domain/invoice-report";
import { usePanel } from "../context";
import { FiscalSection } from "./FiscalSection";

type Preset = "hoje" | "ontem" | "d7" | "custom";
const DAY = 24 * 60 * 60 * 1000;

function presetRange(p: Preset, now: number): { from: string; to: string } {
  if (p === "ontem") return { from: ymd(now - DAY), to: ymd(now - DAY) };
  if (p === "d7") return { from: ymd(now - 6 * DAY), to: ymd(now) };
  return { from: ymd(now), to: ymd(now) };
}

/** Aba "Nota fiscal": relatório (fase sem custo) + emissão automática (NFC-e). */
export function NotaFiscalSection() {
  const t = useTranslations("panel.invoice");
  const [view, setView] = useState<"report" | "auto">("report");
  return (
    <div>
      <div className="mb-4 inline-flex rounded-xl border-2 border-ink bg-white p-1 shadow-hard">
        {(["report", "auto"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-bold ${
              view === v ? "bg-ink text-sand" : "bg-transparent text-ink/70"
            }`}
          >
            {v === "report" ? t("viewReport") : t("viewAuto")}
          </button>
        ))}
      </div>
      {view === "report" ? <ReportView /> : <FiscalSection />}
    </div>
  );
}

/**
 * Relatório para nota fiscal (fase sem custo): o bar escolhe o período, baixa
 * a planilha (pra importar no sistema dele) ou o PDF (pro contador), emite as
 * notas fora do Jurandir e marca aqui os pedidos que já tiveram nota.
 */
function ReportView() {
  const { toast, now } = usePanel();
  const t = useTranslations("panel.invoice");
  const [preset, setPreset] = useState<Preset>("hoje");
  const [range, setRange] = useState(() => presetRange("hoje", now));
  const [report, setReport] = useState<InvoiceReport | null>(null);
  // Recarrega quando o período muda ou depois de marcar notas (tick).
  const [tick, setTick] = useState(0);
  const key = `${range.from}|${range.to}|${tick}`;
  const [loadedKey, setLoadedKey] = useState("");
  const loading = loadedKey !== key;
  const [onlyPending, setOnlyPending] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    invoiceReportAction(range.from, range.to)
      .then((r) => {
        if (!alive) return;
        if (r.ok) {
          setReport(r.report);
          setSel(new Set());
        } else toast(r.error === "invalid_range" ? t("errRange") : t("errLoad"));
      })
      .catch(() => alive && toast(t("errLoad")))
      .finally(() => alive && setLoadedKey(key));
    return () => {
      alive = false;
    };
  }, [key, range.from, range.to, t, toast]);

  const choose = (p: Preset) => {
    setPreset(p);
    if (p !== "custom") setRange(presetRange(p, now));
  };

  const rows = useMemo(
    () => (report ? [...report.rows].reverse().filter((r) => !onlyPending || !r.issued) : []),
    [report, onlyPending],
  );

  const mark = async (ids: string[], issued: boolean) => {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const r = await markInvoiceIssuedAction(ids, issued);
      if (!r.ok) {
        toast(t("errMark"));
        return;
      }
      toast(issued ? t("marked", { n: r.count }) : t("unmarked", { n: r.count }));
      setTick((x) => x + 1);
    } finally {
      setBusy(false);
    }
  };

  const qs = `de=${range.from}&ate=${range.to}`;
  const s = report?.summary;
  const selectable = rows.filter((r) => r.issuedBy !== "auto");
  const allSelected = selectable.length > 0 && selectable.every((r) => sel.has(r.id));
  const methodLabel = (m: MethodKey) => t(`method.${m}`);

  return (
    <div>
      <div className="mb-4 rounded-2xl bg-ink p-4 text-sand">
        <h2 className="m-0 flex items-center gap-1.5 font-display text-base font-extrabold">
          <Icon name="request_quote" size={16} className="text-sun" />
          {t("title")}
        </h2>
        <p className="m-0 mt-1 text-xs text-sand/70">{t("description")}</p>
      </div>

      {/* Período + downloads */}
      <div className="mb-4 rounded-2xl border-2 border-ink bg-white p-4 shadow-hard">
        <div className="flex flex-wrap gap-2">
          {(["hoje", "ontem", "d7", "custom"] as Preset[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => choose(p)}
              className={`rounded-full border-2 px-3.5 py-1.5 text-xs font-bold ${
                preset === p ? "border-ink bg-ink text-sand" : "border-ink/15 bg-white text-ink/70"
              }`}
            >
              {t(`preset.${p}`)}
            </button>
          ))}
        </div>
        {preset === "custom" && (
          <div className="mt-3 grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))" }}>
            <DateField label={t("from")} value={range.from} onChange={(v) => v && setRange((r) => ({ ...r, from: v }))} />
            <DateField label={t("to")} value={range.to} onChange={(v) => v && setRange((r) => ({ ...r, to: v }))} />
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <a
            href={`/api/painel/relatorio-nf?${qs}`}
            className="flex items-center gap-1.5 rounded-xl bg-coral px-4 py-2.5 text-sm font-semibold text-white no-underline"
          >
            <Icon name="table_view" size={16} />
            {t("downloadSheet")}
          </a>
          <a
            href={`/painel/relatorio-nf?${qs}`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 rounded-xl border-2 border-ink bg-white px-4 py-2 text-sm font-semibold text-ink no-underline"
          >
            <Icon name="picture_as_pdf" size={16} />
            {t("downloadPdf")}
          </a>
        </div>
        <p className="m-0 mt-2 text-[11px] text-ink/50">{t("sheetHint")}</p>
      </div>

      {loading && !report ? (
        <div className="rounded-2xl border-2 border-ink bg-white p-10 text-center text-sm text-ink/50 shadow-hard">
          {t("loading")}
        </div>
      ) : !s || s.orders === 0 ? (
        <div className="rounded-2xl border-2 border-ink bg-white p-10 text-center text-sm text-ink/50 shadow-hard">
          {t("empty")}
        </div>
      ) : (
        <>
          {/* Resumo */}
          <div className="mb-4 grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))" }}>
            <Stat label={t("statOrders")} value={String(s.orders)} />
            <Stat label={t("statItems")} value={money(s.subtotal)} />
            <Stat label={t("statTotal")} value={money(s.total)} />
            <Stat label={t("statPending")} value={String(s.pending)} accent={s.pending > 0} />
          </div>

          <div className="mb-4 grid gap-3 md:grid-cols-2">
            <Card title={t("byMethod")}>
              {(Object.keys(s.byMethod) as MethodKey[])
                .filter((k) => s.byMethod[k] > 0)
                .map((k) => (
                  <Line key={k} left={methodLabel(k)} right={money(s.byMethod[k])} />
                ))}
              <p className="m-0 mt-2 text-[11px] text-ink/45">{t("walletNote")}</p>
            </Card>
            <Card title={t("byProduct")}>
              <div className="max-h-[220px] overflow-y-auto">
                {s.byProduct.map((p) => (
                  <Line key={p.name} left={`${p.qty}× ${p.name}`} right={money(p.amount)} />
                ))}
              </div>
            </Card>
          </div>

          {/* Pedido por pedido */}
          <div className="overflow-hidden rounded-2xl border-2 border-ink bg-white shadow-hard">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink/10 p-3">
              <label className="flex items-center gap-2 text-xs font-bold text-ink/70">
                <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} />
                {t("onlyPending")}
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy || sel.size === 0}
                  onClick={() => void mark([...sel], true)}
                  className="rounded-lg bg-ink px-3 py-1.5 text-xs font-bold text-sand disabled:opacity-40"
                >
                  {t("markSelected", { n: sel.size })}
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="bg-ink text-left text-[11px] uppercase tracking-wide text-sand/80">
                    <th className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={t("selectAll")}
                        checked={allSelected}
                        onChange={(e) =>
                          setSel(e.target.checked ? new Set(rows.filter((r) => r.issuedBy !== "auto").map((r) => r.id)) : new Set())
                        }
                      />
                    </th>
                    <th className="px-3 py-2">{t("colWhen")}</th>
                    <th className="px-3 py-2">{t("colOrder")}</th>
                    <th className="px-3 py-2">{t("colItems")}</th>
                    <th className="px-3 py-2">{t("colPayment")}</th>
                    <th className="px-3 py-2 text-right">{t("colTotal")}</th>
                    <th className="px-3 py-2">{t("colInvoice")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const { date, time } = brDateTime(new Date(r.at));
                    return (
                      <tr key={r.id} className="border-t border-ink/10 align-top">
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            aria-label={t("selectOrder", { n: r.number })}
                            disabled={r.issuedBy === "auto"}
                            checked={sel.has(r.id)}
                            onChange={(e) =>
                              setSel((prev) => {
                                const n = new Set(prev);
                                if (e.target.checked) n.add(r.id);
                                else n.delete(r.id);
                                return n;
                              })
                            }
                          />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-ink/70">
                          {date}
                          <br />
                          {time}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <div className="font-bold">#{r.number}</div>
                          <div className="text-xs text-ink/55">{r.table}</div>
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          {r.items.map((i, k) => (
                            <div key={k}>
                              {i.qty}× {i.name}
                            </div>
                          ))}
                        </td>
                        <td className="px-3 py-2.5 text-xs">{methodText(r)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold">{money(r.total)}</td>
                        <td className="px-3 py-2.5">
                          {r.issuedBy === "auto" ? (
                            <span className="whitespace-nowrap rounded-full bg-[#D1FAE5] px-2.5 py-1 text-[11px] font-bold text-[#065F46]">
                              {t("issuedAuto")}
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void mark([r.id], !r.issued)}
                              className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ${
                                r.issued ? "bg-[#D1FAE5] text-[#065F46]" : "bg-sun/30 text-ink"
                              }`}
                            >
                              {r.issued ? t("issued") : t("pending")}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <p className="m-0 mt-3 text-[11px] text-ink/50">{t("disclaimer")}</p>
        </>
      )}
    </div>
  );
}

function DateField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-[11px] font-bold uppercase tracking-wide text-ink/60">
      {label}
      <input
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border-2 border-ink/15 bg-white px-3 py-2 text-sm normal-case outline-none focus:border-ink"
      />
    </label>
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

function Line({ left, right }: { left: string; right: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-ink/5 py-1.5 text-sm last:border-0">
      <span className="text-ink/80">{left}</span>
      <span className="font-bold">{right}</span>
    </div>
  );
}
