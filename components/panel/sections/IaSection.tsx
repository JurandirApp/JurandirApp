"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { brDateTime } from "@/lib/domain/invoice-report";
import {
  listMcpConnectionsAction,
  revokeMcpConnectionAction,
  type McpPanelData,
} from "@/lib/actions/mcp-connections";
import { ConfirmDialog } from "../modals/ConfirmDialog";


function when(ms: number): string {
  const { date, time } = brDateTime(new Date(ms));
  return `${date} ${time}`;
}

/** Aba "Conexões com IA": como conectar, conexões ativas (desconectar) e histórico. */
export function IaSection() {
  const t = useTranslations("panelIa");
  const [data, setData] = useState<McpPanelData | null>(null);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<McpPanelData["connections"][number] | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await listMcpConnectionsAction());
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    listMcpConnectionsAction()
      .then((d) => alive && setData(d))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, []);

  // Mesmo endereço que o OAuth anuncia (APP_BASE_URL) — vem do servidor.
  const connectorUrl = data?.connectorUrl ?? "";

  const copy = async () => {
    if (!connectorUrl) return;
    try {
      await navigator.clipboard.writeText(connectorUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* sem clipboard: o usuário copia na mão */
    }
  };

  const active = data?.connections.filter((c) => !c.revokedAt) ?? [];
  const revoked = data?.connections.filter((c) => c.revokedAt) ?? [];

  return (
    <div className="flex max-w-[760px] flex-col gap-5">
      <section className="rounded-2xl border-2 border-ink bg-white p-5 shadow-hard">
        <h2 className="m-0 flex items-center gap-2 font-display text-[18px] font-extrabold">
          <Icon name="smart_toy" size={22} className="text-coral" />
          {t("howTitle")}
        </h2>
        <p className="mb-0 mt-2 text-[14px] leading-[1.55] text-ink/70">{t("howIntro")}</p>
        <div className="mt-3 flex items-center gap-2">
          <code className="flex-1 truncate rounded-xl border-2 border-ink/15 bg-dune-50 px-3 py-2 text-[13px] font-semibold">
            {connectorUrl || "…"}
          </code>
          <button
            type="button"
            onClick={copy}
            disabled={!connectorUrl}
            className="flex items-center gap-1.5 rounded-xl bg-ink px-3.5 py-2 text-[13px] font-bold text-sand"
          >
            <Icon name={copied ? "check" : "content_copy"} size={16} />
            {copied ? t("copied") : t("copy")}
          </button>
        </div>
        {(
          [
            { title: t("claudeTitle"), steps: [t("step1"), t("step2"), t("step3")], note: null },
            { title: t("chatgptTitle"), steps: [t("gpt1"), t("gpt2"), t("gpt3")], note: t("gptNote") },
            { title: t("geminiTitle"), steps: [t("gem1"), t("gem2"), t("gem3")], note: t("gemNote") },
          ] as const
        ).map((a) => (
          <div key={a.title} className="mt-4">
            <h3 className="m-0 text-[14px] font-extrabold">{a.title}</h3>
            <ol className="mb-0 mt-1 flex flex-col gap-1 pl-5 text-[13px] leading-[1.5] text-ink/70">
              {a.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            {a.note && <p className="mb-0 mt-1 text-[12px] text-ink/50">{a.note}</p>}
          </div>
        ))}
        <p className="mb-0 mt-4 text-[13px] font-semibold text-ink/70">{t("doneStep")}</p>
        <p className="mb-0 mt-3 text-[12px] text-ink/50">{t("safety")}</p>
      </section>

      <section className="rounded-2xl border-2 border-ink/10 bg-white p-5">
        <h3 className="m-0 text-[15px] font-extrabold">{t("connectionsTitle")}</h3>
        {error && <p className="mb-0 mt-2 text-[13px] font-semibold text-[#e11d48]">{t("loadError")}</p>}
        {!data && !error && <p className="mb-0 mt-2 text-[13px] text-ink/50">{t("loading")}</p>}
        {data && active.length === 0 && <p className="mb-0 mt-2 text-[13px] text-ink/50">{t("none")}</p>}
        <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
          {active.map((c) => (
            <li key={c.id} className="flex items-center gap-3 rounded-xl bg-dune-50 px-3 py-2.5">
              <Icon name="link" size={18} className="text-[#059669]" />
              <div className="min-w-0 flex-1">
                <p className="m-0 text-[14px] font-bold">{c.clientName}</p>
                <p className="m-0 text-[12px] text-ink/55">
                  {t("connectedAt", { when: when(c.createdAt) })}
                  {c.lastUsedAt ? ` · ${t("lastUsed", { when: when(c.lastUsedAt) })}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRevoking(c)}
                className="rounded-full border-2 border-[#e11d48] px-3 py-1.5 text-[12px] font-bold text-[#e11d48]"
              >
                {t("disconnect")}
              </button>
            </li>
          ))}
          {revoked.map((c) => (
            <li key={c.id} className="flex items-center gap-3 rounded-xl px-3 py-2 opacity-60">
              <Icon name="link_off" size={18} />
              <p className="m-0 text-[13px]">
                {c.clientName} · {t("disconnectedAt", { when: when(c.revokedAt!) })}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border-2 border-ink/10 bg-white p-5">
        <h3 className="m-0 text-[15px] font-extrabold">{t("historyTitle")}</h3>
        {data && data.audit.length === 0 && <p className="mb-0 mt-2 text-[13px] text-ink/50">{t("historyEmpty")}</p>}
        {data && data.audit.length > 0 && (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-ink/45">
                  <th className="py-1.5 pr-3 font-bold">{t("colWhen")}</th>
                  <th className="py-1.5 pr-3 font-bold">{t("colWho")}</th>
                  <th className="py-1.5 font-bold">{t("colWhat")}</th>
                </tr>
              </thead>
              <tbody>
                {data.audit.map((a, i) => (
                  <tr key={i} className="border-t border-ink/10 align-top">
                    <td className="whitespace-nowrap py-2 pr-3 text-ink/60">{when(a.createdAt)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 font-semibold">{a.clientName}</td>
                    <td className="py-2 text-ink/80">{a.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {revoking && (
        <ConfirmDialog
          icon="link_off"
          title={t("confirmTitle")}
          body={t("confirmBody", { client: revoking.clientName })}
          confirmLabel={t("disconnect")}
          onCancel={() => setRevoking(null)}
          onConfirm={async () => {
            const id = revoking.id;
            setRevoking(null);
            await revokeMcpConnectionAction(id).catch(() => null);
            await load();
          }}
        />
      )}
    </div>
  );
}
