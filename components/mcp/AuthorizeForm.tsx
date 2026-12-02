"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";
import { authorizeMcpAction } from "@/lib/actions/mcp-authorize";
import type { AuthorizeParams } from "@/lib/mcp/authorize";
import { redirectTarget } from "@/lib/mcp/redirect-target";

/** Tela "{cliente} quer acessar o seu estabelecimento" + login do bar. */
export function AuthorizeForm({ clientName, params }: { clientName: string; params: AuthorizeParams }) {
  const t = useTranslations("mcpAuth");
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const allow = async () => {
    if (!email.trim() || !pass) {
      setError(t("errors.invalidCredentials"));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const r = await authorizeMcpAction(params, email, pass);
      if (r.ok) {
        window.location.href = r.redirectTo;
        return;
      }
      setError(t(`errors.${r.error}`));
    } catch {
      setError(t("errors.generic"));
    }
    setLoading(false);
  };

  const cancel = () => {
    const u = new URL(params.redirectUri);
    u.searchParams.set("error", "access_denied");
    if (params.state) u.searchParams.set("state", params.state);
    window.location.href = u.toString();
  };

  const target = redirectTarget(params.redirectUri);
  const can = ["can1", "can2", "can3", "can4"] as const;
  const cant = ["cant1", "cant2", "cant3"] as const;

  return (
    <main className="flex min-h-screen items-start justify-center bg-page px-5 py-10 sm:items-center">
      <div className="w-full max-w-[440px] overflow-hidden rounded-28 border-2 border-ink bg-white shadow-hard-lg">
        <div className="bg-ink p-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/jurandir-logo-horizontal.svg" alt="Jurandir" className="block h-10 w-auto rounded-[10px]" />
        </div>
        <div className="p-6">
          <h1 className="m-0 font-display text-[20px] font-extrabold leading-tight">
            {t.rich("title", { client: clientName, b: (c) => <span className="text-coral-emph">{c}</span> })}
          </h1>
          <p className="mb-0 mt-2 text-[13px] text-ink/60">
            {t.rich("sentTo", { host: target.host, b: (c) => <strong className="text-ink">{c}</strong> })}
          </p>
          {!target.known && (
            <p className="mb-0 mt-3 flex items-start gap-1.5 rounded-2xl border-2 border-[#e11d48] bg-[#fff1f2] p-3 text-[13px] font-semibold leading-[1.45] text-[#9f1239]">
              <Icon name="warning" size={16} className="mt-[1px] shrink-0" />
              {t("unverified", { host: target.host })}
            </p>
          )}

          <div className="mt-4 rounded-2xl bg-dune-50 p-4 text-[13px] leading-[1.5]">
            <p className="m-0 font-bold text-ink">{t("canTitle")}</p>
            <ul className="mb-0 mt-1.5 flex list-none flex-col gap-1 p-0">
              {can.map((k) => (
                <li key={k} className="flex items-start gap-1.5 text-ink/75">
                  <Icon name="check" size={15} className="mt-[1px] text-[#059669]" />
                  {t(k)}
                </li>
              ))}
            </ul>
            <p className="mb-0 mt-3 font-bold text-ink">{t("cantTitle")}</p>
            <ul className="mb-0 mt-1.5 flex list-none flex-col gap-1 p-0">
              {cant.map((k) => (
                <li key={k} className="flex items-start gap-1.5 text-ink/75">
                  <Icon name="block" size={15} className="mt-[1px] text-[#e11d48]" />
                  {t(k)}
                </li>
              ))}
            </ul>
          </div>

          <p className="mb-0 mt-5 text-[13px] text-ink/55">{t("loginHint")}</p>
          <div className="mt-3 flex flex-col gap-3">
            <Input
              type="text"
              autoComplete="username"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError(null);
              }}
              placeholder={t("email")}
              className="rounded-full px-4 py-[13px]"
            />
            <Input
              type="password"
              autoComplete="current-password"
              value={pass}
              onChange={(e) => {
                setPass(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && allow()}
              placeholder={t("password")}
              className="rounded-full px-4 py-[13px]"
            />
            {error && (
              <p className="m-0 flex items-center gap-1.5 text-xs font-semibold text-[#e11d48]">
                <Icon name="error" size={14} />
                {error}
              </p>
            )}
            <Button
              variant="ink"
              block
              onClick={allow}
              disabled={loading}
              className={cn("rounded-full py-[15px] text-[15px]", loading && "bg-ink/50")}
            >
              {loading ? t("allowing") : t("allow")}
            </Button>
            <button
              type="button"
              onClick={cancel}
              className="bg-transparent p-0 text-center text-[13px] font-bold text-ink/55 underline underline-offset-[3px]"
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
