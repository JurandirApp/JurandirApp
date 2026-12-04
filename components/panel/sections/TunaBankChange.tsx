"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { changeTunaBankAction, getTunaBankAction } from "@/lib/actions/panel";
import { F, MiniDd, onlyDigits } from "./PaymentFormKit";

// Troca da conta de recebimento da Tuna no MESMO cadastro (merchant): mostra a
// conta atual mascarada e abre o formulário (conta nova + Pix opcional + senha).

type Bank = Awaited<ReturnType<typeof getTunaBankAction>>;
type PixKeyType = "1" | "2" | "3" | "4" | "5" | "6";

export function TunaBankChange({ toast }: { toast: (msg: string) => void }) {
  const t = useTranslations("panel.config");
  const [bank, setBank] = useState<Bank | undefined>(undefined);
  const [open, setOpen] = useState(false);

  const load = () =>
    getTunaBankAction()
      .then(setBank)
      .catch(() => setBank(null));
  useEffect(() => {
    let alive = true;
    getTunaBankAction()
      .then((b) => alive && setBank(b))
      .catch(() => alive && setBank(null));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="mt-3 border-t border-ink/10 pt-3">
      <p className="m-0 mb-1 text-[11px] font-bold uppercase tracking-wide text-ink/40">{t("tunaBankCurrent")}</p>
      {bank === undefined && <p className="m-0 text-xs text-ink/45">…</p>}
      {bank === null && <p className="m-0 text-xs text-ink/45">{t("tunaBankUnavailable")}</p>}
      {bank && (
        <p className="m-0 text-xs font-semibold text-ink/75">
          {t("pgBank")} {bank.bankCode} · {t("pgBranch")} {bank.agency} · {t("pgAccount")} {bank.account} (
          {bank.accountType === "S" ? t("pgSavings") : t("pgChecking")})
          {bank.pixKey && (
            <span className="block font-medium text-ink/55">
              Pix: {t(`tunaPixType${bank.pixKeyType}`)} {bank.pixKey}
            </span>
          )}
        </p>
      )}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2 flex items-center gap-1.5 rounded-lg bg-ink/[0.06] px-3 py-2 text-xs font-bold text-ink/75"
      >
        <Icon name="account_balance" size={15} />
        {t("tunaBankChange")}
      </button>
      {open && (
        <BankModal
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            toast(t("tunaBankSent"));
            void load();
          }}
        />
      )}
    </div>
  );
}

function BankModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useTranslations("panel.config");
  const [bankCode, setBankCode] = useState("");
  const [accountType, setAccountType] = useState<"C" | "S">("C");
  const [agency, setAgency] = useState("");
  const [account, setAccount] = useState("");
  const [digit, setDigit] = useState("");
  const [changePix, setChangePix] = useState(false);
  const [pixKeyType, setPixKeyType] = useState<PixKeyType>("2");
  const [pixKey, setPixKey] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  // Resposta perdida: a troca pode ter chegado na Tuna — não reenviar daqui.
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const ready =
    bankCode.length >= 3 && agency && account && digit && password && (!changePix || pixKey.trim());

  const submit = async () => {
    if (!ready || saving || sent) return;
    setSaving(true);
    setErr(null);
    try {
      const r = await changeTunaBankAction({
        bank: { bankCode, agency, account: `${account}-${digit}`, accountType },
        pix: changePix ? { pixKeyType, pixKey: pixKey.trim() } : undefined,
        password,
      });
      if (r.ok) return onDone();
      if (r.error === "tryLater") setSent(true);
      setErr(
        r.error === "wrongPassword"
          ? t("tunaBankWrongPassword")
          : r.error === "invalid"
            ? t("tunaInvalid")
            : r.error === "notRegistered"
              ? t("tunaBankUnavailable")
              : r.error === "tryLater"
                ? t("tunaTryLater")
                : r.error && r.error !== "error" && r.error !== "tunaRejected"
                  ? r.error
                  : t("tunaError"),
      );
    } catch {
      setErr(t("tunaError"));
    } finally {
      setSaving(false);
    }
  };

  const sectionTitle = "m-0 mt-1 text-[11px] font-bold uppercase tracking-wide text-ink/40";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/60 md:items-center md:p-4"
      onClick={() => !saving && onClose()}
    >
      <div
        className="max-h-[92vh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl bg-white p-5 md:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between">
          <h2 className="m-0 font-display text-lg font-extrabold uppercase tracking-[-0.01em]">{t("tunaBankChange")}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("pgCancel")}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-transparent text-ink/50"
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-[11px] leading-snug text-[#92400e]">
          <Icon name="info" size={14} className="mt-px flex-none" />
          <span className="min-w-0 flex-1">{t("tunaBankHint")}</span>
        </div>

        <div className="flex flex-col gap-2.5">
          <p className={sectionTitle}>{t("pgBankTitle")}</p>
          <div className="grid grid-cols-2 gap-2">
            <F req label={t("pgBank")}>
              <Input
                value={bankCode}
                onChange={(e) => setBankCode(onlyDigits(e.target.value).slice(0, 3))}
                inputMode="numeric"
                placeholder="Ex: 341"
              />
            </F>
            <F label={t("pgAccountType")}>
              <MiniDd
                value={accountType}
                onChange={(v) => setAccountType(v as "C" | "S")}
                options={[
                  { value: "C", label: t("pgChecking") },
                  { value: "S", label: t("pgSavings") },
                ]}
              />
            </F>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <F req label={t("pgBranch")}>
              <Input value={agency} onChange={(e) => setAgency(onlyDigits(e.target.value))} inputMode="numeric" placeholder="0001" />
            </F>
            <F req label={t("pgAccount")}>
              <Input value={account} onChange={(e) => setAccount(onlyDigits(e.target.value))} inputMode="numeric" placeholder="12345" />
            </F>
            <F req label={t("pgAccountDigit")}>
              <Input
                value={digit}
                onChange={(e) => setDigit(e.target.value.replace(/[^\dxX]/g, "").slice(0, 1))}
                placeholder="6"
              />
            </F>
          </div>

          <label className="mt-1 flex items-center gap-2 text-[12px] font-medium text-ink/70">
            <input
              type="checkbox"
              checked={changePix}
              onChange={(e) => setChangePix(e.target.checked)}
              className="h-4 w-4 flex-none accent-ink"
            />
            {t("tunaBankAlsoPix")}
          </label>
          {changePix && (
            <div className="grid grid-cols-2 gap-2">
              <F label={t("tunaPixKeyType")}>
                <MiniDd
                  value={pixKeyType}
                  onChange={(v) => setPixKeyType(v as PixKeyType)}
                  options={(["1", "2", "3", "4", "5", "6"] as const).map((v) => ({ value: v, label: t(`tunaPixType${v}`) }))}
                />
              </F>
              <F req label={t("tunaPixKey")}>
                <Input value={pixKey} onChange={(e) => setPixKey(e.target.value)} />
              </F>
            </div>
          )}

          <p className={sectionTitle}>{t("tunaBankConfirmTitle")}</p>
          <F req label={t("tunaBankPassword")}>
            <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </F>

          {err && <p className="m-0 text-xs font-medium text-[#e11d48]">{err}</p>}
          <div className="mt-1 flex gap-2">
            <button
              type="button"
              onClick={submit}
              disabled={!ready || saving || sent}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-ink px-3.5 py-2.5 text-sm font-bold text-sand disabled:opacity-50"
            >
              <Icon name={saving ? "hourglass_empty" : "check"} size={15} />
              {saving ? t("pgSaving") : t("tunaBankSubmit")}
            </button>
            <button type="button" onClick={onClose} className="rounded-xl bg-ink/[0.06] px-4 py-2.5 text-sm font-bold text-ink/60">
              {sent ? t("tunaClose") : t("pgCancel")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
