"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { money } from "@/lib/panel/helpers";
import { belowMinOrder, minOrderBlocks, minOrderText } from "@/lib/domain/min-order";
import { PAY_IDS, PM, isComingSoon } from "@/lib/data/app";
import { cartTotal, fees } from "@/lib/app/helpers";
import { buildSplitPayment, equalDraft, expandUnits, type SplitDraft } from "@/lib/app/split-editor";
import { SplitEditor } from "../SplitEditor";
import { useApp } from "../context";
import { WalletButtons } from "../WalletButtons";
import { SpotModal } from "../SpotModal";
import { isPickupSpot } from "@/lib/domain/pickup-spot";
import { ClosedConfirmModal, ClosedNotice } from "../ClosedNotice";
import { WALLET_TOAST_MS } from "@/lib/app/wallet-outcome";
import { totalsWithCoupon } from "@/lib/domain/coupon";
import { CouponField } from "../CouponField";

export function CheckoutScreen() {
  const {
    est, loc, spotFromQr, beach, menu, cart, addItem, decItem, removeItem, goMenu,
    note, setNote, mode, setMode, selPay, pickPay,
    paying, finish,
    wallets, walletAttempt, payWithWallet, toastMsg, preview, kitchenOpen, kitchenLabel, coupon,
  } = useApp();
  const t = useTranslations("app");
  const tPay = useTranslations("app.pay");
  // Mesa/guarda-sol: sem QR, o cliente escolhe aqui, antes de criar o pedido.
  // `payAfterSpot` = o clique em pagar abriu o seletor → segue ao escolher.
  const [spotOpen, setSpotOpen] = useState(false);
  const [payAfterSpot, setPayAfterSpot] = useState(false);

  const total = cartTotal(cart, menu);
  // Cupom de parceiro: desconto só no consumo; as taxas saem do valor com desconto.
  const { discount, net } = totalsWithCoupon(total, coupon?.pct ?? 0, 0, 0);
  const { fee, grand } = fees(net, est.platformFeePct, est.serviceFeePct);
  // Consumo mínimo (base = itens): "block" trava o pagamento; "warn" só avisa.
  const minBlocked = minOrderBlocks(est.minOrder, total);
  const minBelow = belowMinOrder(est.minOrder, total);
  const full = mode === "full";
  // Bar fechado agora: o pedido é permitido, mas o cliente confirma antes
  // ("O estabelecimento está fechado, realmente gostaria de continuar?").
  // Cozinha fechada com item da cozinha no carrinho: mesma regra (aviso +
  // confirmação, sem bloquear).
  const barClosed = !est.openNow;
  const kitchenRisk = !kitchenOpen && cart.some((c) => menu.find((x) => x.id === c.id)?.kitchen);
  const closed = barClosed || kitchenRisk;
  const [closedAck, setClosedAck] = useState(false);
  const [closedAsk, setClosedAsk] = useState<null | (() => void)>(null);
  /** Roda `fn` direto, ou primeiro pede a confirmação de bar fechado. */
  const guardClosed = (fn: () => void) => {
    if (closed && !closedAck) setClosedAsk(() => fn);
    else fn();
  };

  const lines = cart
    .map((c) => ({ c, m: menu.find((x) => x.id === c.id)! }))
    .filter((l) => l.m);
  const cartIds = cart.map((c) => c.id);
  const desserts = menu
    .filter((m) => m.cat === "Sobremesas" && !cartIds.includes(m.id))
    .slice(0, 4);

  // Conta dividida: o rascunho do editor (valores ou por item). Unidades na
  // MESMA ordem dos itens que vão pro pedido (as partes por item apontam pra elas).
  const units = expandUnits(lines.map(({ c, m }) => ({ name: m.name, qty: c.qty, unitPrice: m.price })));
  const [draftState, setDraft] = useState<SplitDraft>(() => equalDraft(grand, 2));
  // Carrinho mudou no modo por item → os donos das unidades recomeçam.
  const draft: SplitDraft =
    draftState.mode === "ITEMS" && draftState.owner.length !== units.length
      ? { ...draftState, owner: units.map(() => null) }
      : draftState;
  const built = buildSplitPayment(draft, units, grand, total);

  // Pay button state
  let payLabel: string;
  let payBg: string;
  let onPay: ((where?: string) => void) | null = null;
  if (full) {
    const can = Boolean(selPay) && !paying;
    payLabel = paying
      ? t("payProcessing")
      : t("payFull", { amount: money(grand) });
    payBg = can ? "#FF6B4A" : "#cbd5e1";
    // Todos os métodos passam pelo fluxo direto. Cartão (crédito/débito) cria o
    // pedido e redireciona pro Checkout Pro do MP — lá o cliente usa carteira,
    // Google Pay / Apple Pay e cartões salvos (login em 1 toque), com autofill
    // nativo, em vez de digitar tudo à mão no Brick transparente.
    if (can) onPay = (where) => finish(null, where);
  } else {
    // Conta dividida: o pedido nasce com um link por parte; cada pessoa paga a
    // sua pelo celular. Só libera com a divisão válida (regra do servidor).
    const can = !paying && built.ok;
    payLabel = paying ? t("paySending") : t("split.pay", { amount: money(grand) });
    payBg = can ? "#FF6B4A" : "#cbd5e1";
    if (can && built.ok) {
      const payment = built.payment;
      onPay = (where) => finish(payment, where);
    }
  }

  // Modo visualização: o botão fica desativado (o seletor de mesa continua
  // acessível pelo cabeçalho do resumo).
  if (preview) {
    payLabel = t("previewPayDisabled");
    payBg = "#cbd5e1";
    onPay = null;
  } else if (minBlocked && est.minOrder) {
    payLabel = t("minOrderPay", { amount: money(est.minOrder.amount) });
    payBg = "#cbd5e1";
    onPay = null;
  }

  return (
    <div className="animate-rise-in px-5 pb-28 pt-5">
      <button
        type="button"
        onClick={goMenu}
        className="mb-4 flex items-center gap-1 bg-transparent p-0 text-sm text-ink/60"
      >
        <Icon name="arrow_back" size={15} />
        {t("backToMenu")}
      </button>
      <h1 className="m-0 mb-4 font-display text-2xl font-extrabold uppercase tracking-[-0.02em]">
        {t("confirmOrder")}
      </h1>

      {barClosed && (
        <div className="mb-4">
          <ClosedNotice variant="checkout" />
        </div>
      )}
      {!barClosed && kitchenRisk && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-3 rounded-2xl bg-[#b91c1c] px-4 py-3 text-white"
          style={{ boxShadow: "0 6px 16px -6px rgba(185,28,28,.55)" }}
        >
          <Icon name="soup_kitchen" size={22} className="mt-px flex-shrink-0" />
          <span className="text-[13px] leading-[1.35]">
            <b className="block text-[15px] font-extrabold uppercase tracking-[.02em]">{t("kitchenClosed")}</b>
            {kitchenLabel && <b className="block font-semibold">{kitchenLabel}</b>}
            <span className="block text-white/90">{t("kitchenClosedBanner")}</span>
          </span>
        </div>
      )}

      {/* Order summary */}
      <div
        className="mb-4 rounded-2xl bg-white p-4"
        style={{ boxShadow: "0 4px 12px -6px rgba(12,67,71,.15)" }}
      >
        {spotFromQr ? (
          <p className="m-0 mb-2 flex items-center gap-1 text-xs text-[#94a3b8]">
            <Icon name="location_on" size={12} />
            {loc}
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setSpotOpen(true)}
            className="mb-2 flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold"
            style={{
              borderColor: loc ? "rgba(20,24,33,.12)" : "#FF6B4A",
              color: loc ? "#475569" : "#FF6B4A",
            }}
          >
            <Icon name="location_on" size={12} />
            {loc || (beach ? t("chooseSpotBeach") : t("chooseSpotTable"))}
            <Icon name="expand_more" size={14} className="text-ink/40" />
          </button>
        )}
        {isPickupSpot(loc) && (
          <p className="m-0 mb-2 flex items-start gap-1.5 rounded-xl bg-[#fff5f2] px-3 py-2 text-[12px] leading-snug text-ink/70">
            <Icon name="qr_code_2" size={14} className="mt-px flex-none text-coral-emph" />
            {t("pickupNote")}
          </p>
        )}
        {lines.map(({ c, m }) => (
          <div key={c.id} className="flex items-center gap-2 py-1.5 text-sm">
            <span className="min-w-0 flex-1 truncate text-ink/70">{m.name}</span>
            <div className="flex flex-shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => decItem(c.id)}
                aria-label={t("minusAria")}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-[#f1f5f9] text-ink/70"
              >
                <Icon name="remove" size={13} />
              </button>
              <span className="w-5 text-center font-medium">{c.qty}</span>
              <button
                type="button"
                onClick={() => addItem(c.id)}
                aria-label={t("plusAria")}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-coral text-white"
              >
                <Icon name="add" size={13} />
              </button>
            </div>
            <span className="w-20 flex-shrink-0 text-right font-medium">
              {money(m.price * c.qty)}
            </span>
            <button
              type="button"
              onClick={() => removeItem(c.id)}
              aria-label={t("removeAria")}
              className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-transparent text-[#94a3b8]"
            >
              <Icon name="delete" size={15} />
            </button>
          </div>
        ))}
        <div className="mt-3 border-t border-[#f1f5f9] pt-3">
          {discount > 0 && coupon && (
            <div className="mb-1.5 flex flex-col gap-1.5">
              <Row label={t("couponItems")} value={money(total)} />
              <Row
                label={t("couponLine", { partner: coupon.partner, pct: coupon.pct })}
                value={`− ${money(discount)}`}
              />
            </div>
          )}
          {fee > 0 && (
            <div className="mb-1.5 flex flex-col gap-1.5">
              {/* Subtotal = itens (+ taxa do garçom embutida, se houver). A "Taxa
                  de serviço" mostra SÓ a comissão da plataforma. */}
              <Row label={t("subtotal")} value={money(grand - fee)} />
              <Row label={t("serviceFee")} value={money(fee)} />
            </div>
          )}
          <div className="flex justify-between font-bold">
            <span>{t("totalToPay")}</span>
            <span className="text-coral-emph">{money(grand)}</span>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={goMenu}
        className="mb-4 box-border flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-coral bg-white py-3 font-semibold text-coral-emph"
      >
        <Icon name="add" size={17} />
        {t("keepAdding")}
      </button>

      {/* Cupom diário de parceiro (só quando o bar liga). */}
      {est.coupon && !preview && <CouponField />}

      {/* Dessert upsell */}
      {desserts.length > 0 && (
        <div
          className="mb-4 rounded-2xl border p-4"
          style={{
            background: "linear-gradient(135deg,#fdf2f8,#fff1f2)",
            borderColor: "#fce7f3",
          }}
        >
          <h3 className="m-0 text-sm font-bold text-[#831843]">{t("dessertTitle")}</h3>
          <p className="m-0 mb-3 mt-0.5 text-xs text-[#be185d]/70">{t("dessertSub")}</p>
          <div className="hscroll flex gap-3 overflow-x-auto pb-1">
            {desserts.map((m) => (
              <div
                key={m.id}
                className="w-32 flex-shrink-0 overflow-hidden rounded-2xl bg-white"
                style={{ boxShadow: "0 4px 12px -6px rgba(12,67,71,.15)" }}
              >
                <div
                  className="h-20 w-full bg-[#e2e8f0] bg-cover bg-center"
                  style={{ backgroundImage: `url("${m.photo}")` }}
                />
                <div className="p-2">
                  <p className="m-0 truncate text-xs font-semibold leading-[1.2]">{m.name}</p>
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-sm font-bold text-coral-emph">{money(m.price)}</span>
                    <button
                      type="button"
                      onClick={() => addItem(m.id)}
                      aria-label={t("addAria")}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-coral text-white"
                    >
                      <Icon name="add" size={14} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Note */}
      <div
        className="mb-4 rounded-2xl bg-white p-4"
        style={{ boxShadow: "0 4px 12px -6px rgba(12,67,71,.15)" }}
      >
        <label className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink/70">
          <Icon name="chat" size={15} style={{ color: "#FF6B4A" }} />
          {t("noteLabel")}{" "}
          <span className="text-xs font-normal text-[#94a3b8]">{t("optional")}</span>
        </label>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 200))}
          rows={2}
          maxLength={200}
          placeholder={t("notePh")}
          className="w-full resize-none rounded-xl border border-[#e2e8f0] px-3 py-2.5 text-sm outline-none focus:border-ink"
        />
        <p className="m-0 mt-1 text-right text-[11px] text-[#94a3b8]">{note.length}/200</p>
      </div>

      {/* Mode toggle */}
      <div className="mb-3 flex gap-1 rounded-xl bg-[#e2e8f0] p-1">
        <ModeBtn active={full} onClick={() => setMode("full")}>
          {t("payAll")}
        </ModeBtn>
        <ModeBtn active={!full} onClick={() => setMode("split")}>
          <Icon name="group" size={15} />
          {t("splitBill")}
        </ModeBtn>
      </div>

      {/* Consumo mínimo: abaixo do valor → aviso (e, no modo bloquear, explica
          por que o botão de pagar está desativado). */}
      {minBelow && est.minOrder && (
        <div
          role={minBlocked ? "alert" : "note"}
          className="mb-3 flex items-start gap-2.5 rounded-2xl px-4 py-3 text-[13px] font-semibold leading-[1.35]"
          style={minBlocked ? { background: "#fef2f2", color: "#b91c1c" } : { background: "#fff7ed", color: "#9a3412" }}
        >
          <Icon name={minBlocked ? "block" : "info"} size={20} className="mt-px flex-shrink-0" />
          <span>
            {minOrderText(est.minOrder, money)}
            <span className="mt-0.5 block font-medium opacity-80">
              {minBlocked
                ? t("minOrderBlocked", { missing: money(est.minOrder.amount - total) })
                : t("minOrderWarn", { missing: money(est.minOrder.amount - total) })}
            </span>
          </span>
        </div>
      )}

      {full ? (
        <>
          <h2 className="m-0 mb-2 text-sm font-semibold text-ink/70">{t("paymentMethod")}</h2>
          {/* Apple Pay / Google Pay (somente crédito) — só no pagamento inteiro.
              Escondidos no modo visualização. */}
          {!preview && (
          <WalletButtons
            config={wallets}
            disabled={paying || minBlocked}
            prepare={() => {
              // Bar fechado: a carteira só abre depois da confirmação (o cliente
              // toca de novo — a folha da carteira precisa do toque do usuário).
              if (closed && !closedAck) {
                setClosedAsk(() => () => toastMsg(t("closedWalletRetry")));
                return null;
              }
              // Sem lugar ainda → pede antes (o cliente toca na carteira de novo).
              if (!loc) {
                setSpotOpen(true);
                return null;
              }
              return walletAttempt();
            }}
            onToken={(attempt, walletType, token, complete) => {
              payWithWallet(attempt, walletType, token).then(complete, () => complete(false));
            }}
            onError={() => toastMsg(t("walletUnavailable"), WALLET_TOAST_MS)}
          />
          )}
          <div className="grid grid-cols-2 gap-2">
            {PAY_IDS.map((id) => {
              const soon = isComingSoon(id);
              const sel = selPay === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={soon}
                  onClick={() => pickPay(id)}
                  className="relative flex flex-col items-center gap-2 rounded-2xl border-2 p-3 disabled:cursor-not-allowed disabled:opacity-55"
                  style={{
                    borderColor: sel ? "#FF6B4A" : "#e2e8f0",
                    background: sel ? "#fff5f2" : "#fff",
                  }}
                >
                  {soon && (
                    <span className="absolute right-1.5 top-1.5 rounded-full bg-ink/75 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                      {t("comingSoon")}
                    </span>
                  )}
                  <span
                    className="flex h-9 w-9 items-center justify-center rounded-full text-white"
                    style={{ background: PM[id].color }}
                  >
                    <Icon name={PM[id].icon} size={18} />
                  </span>
                  <span className="text-center text-sm font-medium leading-[1.2]">
                    {tPay(id)}
                  </span>
                </button>
              );
            })}
          </div>

        </>
      ) : (
        <>
          <SplitEditor units={units} total={grand} subtotal={total} draft={draft} onChange={setDraft} />
          {!built.ok && built.error !== "sum" && built.error !== "itemsUnassigned" && (
            <p className="m-0 mt-2 text-xs font-semibold text-[#b91c1c]">{t(`split.err.${built.error}`)}</p>
          )}
        </>
      )}

      {/* Sticky pay button */}
      <div
        className="sticky bottom-0 -mx-5 mt-4 px-5 py-3"
        style={{ background: "linear-gradient(to top,#F8EFDA 55%,transparent)" }}
      >
        <button
          type="button"
          onClick={() => {
            if (!onPay) return;
            const pay = onPay;
            guardClosed(() => {
              if (!loc) {
                setPayAfterSpot(true);
                setSpotOpen(true);
                return;
              }
              pay();
            });
          }}
          disabled={!onPay}
          className="flex w-full items-center justify-center gap-2 rounded-xl py-3.5 text-[15px] font-semibold text-white"
          style={{ background: payBg }}
        >
          {paying && (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/50 border-t-white" />
          )}
          {payLabel}
        </button>
      </div>
      {closedAsk && (
        <ClosedConfirmModal
          kind={barClosed ? "bar" : "kitchen"}
          onCancel={() => setClosedAsk(null)}
          onConfirm={() => {
            const next = closedAsk;
            setClosedAck(true);
            setClosedAsk(null);
            next();
          }}
        />
      )}
      {spotOpen && (
        <SpotModal
          onClose={() => {
            setSpotOpen(false);
            setPayAfterSpot(false);
          }}
          onPicked={(label) => {
            if (payAfterSpot) {
              setPayAfterSpot(false);
              onPay?.(label);
            }
          }}
        />
      )}
    </div>
  );
}

function Row({ label, value }: { label: React.ReactNode; value: string }) {
  return (
    <div className="flex justify-between text-sm text-ink/60">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function ModeBtn({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium"
      style={{
        background: active ? "#fff" : "transparent",
        color: active ? "#141821" : "rgba(20,24,33,.6)",
        boxShadow: active ? "0 1px 3px rgba(0,0,0,.1)" : "none",
      }}
    >
      {children}
    </button>
  );
}
