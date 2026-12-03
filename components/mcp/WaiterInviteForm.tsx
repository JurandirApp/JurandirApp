"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { acceptWaiterInviteAction } from "@/lib/actions/waiter-invite";

/** Garçom convidado escolhe login e senha (a senha nunca passa pelo assistente). */
export function WaiterInviteForm({ token, name, barName }: { token: string; name: string; barName: string }) {
  const t = useTranslations("waiterInvite");
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const submit = async () => {
    if (pass !== pass2) {
      setError(t("mismatch"));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const r = await acceptWaiterInviteAction(token, user, pass);
      if (r.ok) setDone(user.trim().toLowerCase());
      else setError(t(`errors.${r.error}`));
    } catch {
      setError(t("errors.generic"));
    }
    setLoading(false);
  };

  return (
    <main className="flex min-h-screen items-start justify-center bg-page px-5 py-10 sm:items-center">
      <div className="w-full max-w-[420px] overflow-hidden rounded-28 border-2 border-ink bg-white shadow-hard-lg">
        <div className="bg-ink p-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/jurandir-logo-horizontal.svg" alt="Jurandir" className="block h-10 w-auto rounded-[10px]" />
        </div>
        <div className="p-6">
          {done ? (
            <div className="flex flex-col items-center gap-3 text-center">
              <Icon name="check_circle" size={40} className="text-[#059669]" />
              <p className="m-0 text-[15px] font-bold text-ink">{t("done", { user: done })}</p>
            </div>
          ) : (
            <>
              <h1 className="m-0 font-display text-[20px] font-extrabold leading-tight">{t("title", { name, bar: barName })}</h1>
              <p className="mb-0 mt-2 text-[13px] text-ink/60">{t("hint")}</p>
              <div className="mt-4 flex flex-col gap-3">
                <Input
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  value={user}
                  onChange={(e) => {
                    setUser(e.target.value);
                    setError(null);
                  }}
                  placeholder={t("user")}
                  className="rounded-full px-4 py-[13px]"
                />
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={pass}
                  onChange={(e) => {
                    setPass(e.target.value);
                    setError(null);
                  }}
                  placeholder={t("password")}
                  className="rounded-full px-4 py-[13px]"
                />
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={pass2}
                  onChange={(e) => {
                    setPass2(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && submit()}
                  placeholder={t("confirm")}
                  className="rounded-full px-4 py-[13px]"
                />
                {error && (
                  <p className="m-0 flex items-center gap-1.5 text-xs font-semibold text-[#e11d48]">
                    <Icon name="error" size={14} />
                    {error}
                  </p>
                )}
                <Button variant="ink" block onClick={submit} disabled={loading} className="rounded-full py-[15px] text-[15px]">
                  {loading ? t("sending") : t("submit")}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
