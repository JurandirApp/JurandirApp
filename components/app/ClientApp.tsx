"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { type AppEstablishment, type PayId } from "@/lib/data/app";
import type { Taxonomy } from "@/lib/domain/menu-taxonomy";
import type { MenuItem } from "@/lib/data/panel";
import { cartTotal, fees, type CartLine, type ClientOrder } from "@/lib/app/helpers";
import { totalsWithCoupon } from "@/lib/domain/coupon";
import type { AppliedCoupon } from "./context";
import { PIX_EXPIRES_MIN } from "@/lib/domain/pricing";
import { appToEnum } from "@/lib/app/adapters";
import type { SplitPaymentBody } from "@/lib/app/split-editor";
import { saveOwnerToken } from "@/lib/app/split-owner";
import {
  kitchenClosesAt,
  kitchenNextOpenLabel,
  kitchenOpenNow,
  type KitchenConfig,
} from "@/lib/domain/kitchen";
import {
  chargeWalletAction,
  checkCouponAction,
  createOrderAction,
  createWalletOrderAction,
  getMyOrdersAction,
  payCardAction,
  payTunaCardAction,
  tunaCardStatusAction,
} from "@/lib/actions/app";
import type { OrderCreateInput } from "@/lib/validation";
import { AppContext, type AppValue, type PayMode, type Step } from "./context";
import { QrScreen } from "./screens/QrScreen";
import { MenuScreen } from "./screens/MenuScreen";
import { CheckoutScreen } from "./screens/CheckoutScreen";
import { DoneScreen } from "./screens/DoneScreen";
import { MyOrdersScreen } from "./screens/MyOrdersScreen";
import { CartDrawer } from "./CartDrawer";
import { CardPaymentModal } from "./CardPaymentModal";
import { TunaCardModal } from "./TunaCardModal";
import { ClientToast } from "./ClientToast";
import { useTunaFingerprint } from "./useTunaFingerprint";
import { PreviewBanner } from "./PreviewBanner";

import type { WalletWebConfig } from "@/lib/payments/wallet-web";
import type { WalletType } from "@/lib/payments/wallet-sdk";
import {
  WALLET_TOAST_MS,
  amountMatches,
  toCents,
  walletOutcome,
  type WalletAttempt,
} from "@/lib/app/wallet-outcome";



/** Erros de divisão que o servidor devolve (`split_<regra>`). */
const SPLIT_ERRORS = new Set([
  "split_sum",
  "split_min",
  "split_count",
  "split_itemsUnassigned",
  "split_itemsOver",
  "split_itemsMissing",
]);
export function ClientApp({
  est,
  menu,
  categories = [],
  beach,
  loc: loc0,
  spotFromQr = false,
  spots = [],
  popularNames = [],
  paidReturn = false,
  wallets,
  kitchen = null,
  preview = false,
  pushKey = null,
}: {
  est: AppEstablishment;
  menu: MenuItem[];
  beach: boolean;
  loc: string;
  /** Categorias do bar com item, na ordem do painel (vem do servidor). */
  categories?: Taxonomy;
  spotFromQr?: boolean;
  spots?: string[];
  popularNames?: string[];
  paidReturn?: boolean;
  wallets: WalletWebConfig;
  /** Config da cozinha (horário + categorias). null/vazia = sempre aberta. */
  kitchen?: KitchenConfig | null;
  /** Modo visualização do estabelecimento (?preview=1 validado no servidor):
   *  navega como o cliente, mas nenhuma ação de pagamento/pedido roda. */
  preview?: boolean;
  /** Chave pública VAPID (aviso da cozinha por notificação); null = desligado. */
  pushKey?: string | null;
}) {
  const t = useTranslations("app");
  const locale = useLocale();
  // No modo visualização as chaves do localStorage são outras: o teste do
  // estabelecimento não mistura carrinho/pedidos com os de cliente no navegador.
  const ns = preview ? "jur_preview" : "jur";
  const storageKey = `${ns}_orders_${est.slug}`;
  const cartKey = `${ns}_cart_${est.slug}`;
  const pendingKey = `${ns}_pending_${est.slug}`;
  // Lembra qual pedido está aguardando pagamento nesta aba → um F5/fechar-reabrir
  // volta direto pra tela do Pix (com o QR), em vez de perder tudo.
  const viewKey = `${ns}_view_${est.slug}`;

  // Marca do modo visualização pro servidor: só com ela (e a sessão do painel
  // deste bar) as actions de pedido recusam com `previewMode`. Fora do modo
  // visualização a marca é apagada — o dono logado no painel ainda consegue
  // testar um pagamento real no próprio bar pelo site.
  useEffect(() => {
    try {
      document.cookie = preview
        ? `jur_preview=${encodeURIComponent(est.id)}; path=/; max-age=7200; samesite=lax`
        : "jur_preview=; path=/; max-age=0; samesite=lax";
    } catch {
      /* sem cookie: o bloqueio na tela continua valendo */
    }
  }, [preview, est.id]);

  // Voltando do Checkout Pro (?paid=1) → já abre em "Meus pedidos". Vem do
  // servidor (prop) para não quebrar a hidratação.
  // Pela landing (sem ?local=) o cliente cai direto no CARDÁPIO; a mesa/guarda-sol
  // é perguntada no checkout, antes de criar o pedido (igual ao app). Pelo QR, a
  // tela de boas-vindas com o lugar fixo continua.
  const [step, setStep] = useState<Step>(
    paidReturn ? "myorders" : spotFromQr ? "qr" : "menu",
  );
  const [cart, setCart] = useState<CartLine[]>([]);
  // Abre na primeira categoria/sub que TEM item — um cardápio novo pode não ter
  // combos, então não faz sentido abrir numa aba vazia.
  // `categories` já vem só com o que tem item, na ordem do bar.
  const firstCat = categories[0]?.name ?? "";
  const [cat, setCat] = useState(firstCat);
  const [sub, setSub] = useState(() => categories[0]?.subs[0] ?? "");
  const [cartOpen, setCartOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [custName, setCustName] = useState("");
  const [note, setNote] = useState("");
  // Cupom de parceiro aplicado no checkout (conferido no servidor).
  const [coupon, setCoupon] = useState<AppliedCoupon | null>(null);
  // Guarda-sol/mesa: se veio de um QR (?local=), usa o valor da URL. Se chegou
  // pela landing, começa vazio — o cliente escolhe no checkout, antes de pedir.
  const [loc, setLoc] = useState(spotFromQr ? loc0 : "");

  const [mode, setMode] = useState<PayMode>("full");
  const [selPay, setSelPay] = useState<PayId | null>(null);
  const [parc, setParc] = useState(1);

  const [people, setPeople] = useState(2);
  const [paid, setPaid] = useState<(PayId | null)[]>([null, null]);

  const [paying, setPaying] = useState(false);
  const [myOrders, setMyOrders] = useState<ClientOrder[]>([]);
  const [lastOrder, setLastOrder] = useState<ClientOrder | null>(null);
  const [cardPay, setCardPay] = useState<{
    input: OrderCreateInput;
    amount: number;
  } | null>(null);
  // Cartão via Tuna: snapshot do pedido (criado só no envio do formulário).
  const [tunaPay, setTunaPay] = useState<{
    input: OrderCreateInput;
    amount: number;
    method: "credito" | "debito";
  } | null>(null);
  const [exp, setExp] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // Cozinha: começa com o valor do servidor (hidratação estável) e é recalculada
  // no cliente a cada minuto (relógio de Brasília) — a página pode ficar aberta
  // por horas. O servidor revalida na criação do pedido (erro kitchenClosed).
  const [kitchenOpen, setKitchenOpen] = useState(est.kitchenOpenNow ?? true);
  const [kitchenLabel, setKitchenLabel] = useState(est.kitchenNextOpenLabel);
  // Minutos até a cozinha fechar (null = não fecha em breve / sem config).
  const [kitchenClosesIn, setKitchenClosesIn] = useState<number | null>(null);
  useEffect(() => {
    if (!kitchen) return;
    const tick = () => {
      const now = new Date();
      setKitchenOpen(kitchenOpenNow(kitchen, now));
      setKitchenLabel(kitchenNextOpenLabel(kitchen, now, locale));
      const closes = kitchenClosesAt(kitchen, now);
      setKitchenClosesIn(closes ? Math.max(1, Math.ceil((closes.getTime() - now.getTime()) / 60_000)) : null);
    };
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [kitchen, locale]);

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Single-flight das carteiras: nunca duas cobranças de carteira ao mesmo tempo.
  const walletLock = useRef(false);

  // Device Fingerprint (antifraude da Tuna): começa assim que o checkout abre
  // num bar com crédito/débito/carteira na Tuna — o tags.js precisa de 5–10 s
  // rodando antes da cobrança. Ref pra as callbacks memoizadas lerem o atual.
  const tunaFpActive =
    !preview &&
    step === "checkout" &&
    (est.gateways.credit === "TUNA" ||
      est.gateways.debit === "TUNA" ||
      est.gateways.googlePay === "TUNA" ||
      est.gateways.applePay === "TUNA");
  const deviceSessionId = useTunaFingerprint(tunaFpActive);
  const fpRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    fpRef.current = deviceSessionId;
  }, [deviceSessionId]);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  // Troca de idioma recarrega a página no outro locale: volta pra tela em que o
  // cliente estava (cardápio / meus pedidos). O carrinho já fica no localStorage.
  useEffect(() => {
    let saved: string | null = null;
    try {
      const k = `jur_locale_step_${est.slug}`;
      saved = sessionStorage.getItem(k);
      sessionStorage.removeItem(k);
    } catch {
      /* sessionStorage indisponível */
    }
    if (saved !== "menu" && saved !== "myorders") return;
    const target: Step = saved;
    // Fora do corpo do efeito (sessionStorage só existe no cliente, após hidratar).
    const id = setTimeout(() => setStep(target), 0);
    return () => clearTimeout(id);
  }, [est.slug]);

  // Load "my orders" (ids persisted in this browser) from the DB on mount. Se
  // havia um pedido aguardando pagamento (Pix) salvo nesta aba, resume a tela do
  // QR depois do fetch — assim um F5 ou fechar/reabrir não perde o QR nem o pedido.
  useEffect(() => {
    let ids: string[] = [];
    try {
      ids = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    } catch {
      ids = [];
    }
    let resumeId: string | null = null;
    try {
      resumeId =
        (JSON.parse(localStorage.getItem(viewKey) ?? "null") as ClientOrder | null)?.dbId ??
        null;
    } catch {
      resumeId = null;
    }
    if (!ids.length) return;
    getMyOrdersAction(ids)
      .then((orders) => {
        setMyOrders(orders);
        // Confirma/atualiza o pedido resumido com a verdade do servidor (pode ter
        // sido pago/expirado enquanto o app estava fechado). A tela do Pix já
        // apareceu instantânea pelo cache; aqui só corrige o status.
        if (resumeId && !paidReturn) {
          const o = orders.find((x) => x.dbId === resumeId);
          if (o) {
            setLastOrder(o);
            if (o.status === "aguardando" && !o.expired) setStep("done");
          }
          if (!o || o.status !== "aguardando" || o.expired) {
            try {
              localStorage.removeItem(viewKey);
            } catch {
              /* ignore */
            }
          }
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [est.slug]);

  // Mostra a tela do Pix IMEDIATAMENTE a partir do pedido salvo (com o QR) — sem
  // esperar a rede. O fetch acima só confirma/atualiza o status depois. Guarda
  // contra Pix já vencido (fora da janela) — nesse caso deixa o fetch decidir.
  useEffect(() => {
    if (paidReturn) return;
    try {
      const saved = JSON.parse(
        localStorage.getItem(viewKey) ?? "null",
      ) as ClientOrder | null;
      const withinWindow =
        !!saved?.ts && Date.now() - saved.ts < (PIX_EXPIRES_MIN + 1) * 60_000;
      if (saved?.dbId && saved.status === "aguardando" && !saved.expired && withinWindow) {
        queueMicrotask(() => {
          setLastOrder(saved);
          setStep("done");
        });
      }
    } catch {
      /* localStorage unavailable */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [est.slug]);

  // Restaura o carrinho salvo — sobrevive ao redirect do pagamento, refresh ou
  // fechar/reabrir a aba. (via microtask p/ não quebrar a hidratação nem cair na
  // regra de setState-síncrono-no-efeito.)
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(cartKey) ?? "[]");
      if (Array.isArray(saved) && saved.length) queueMicrotask(() => setCart(saved));
    } catch {
      /* localStorage unavailable */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [est.slug]);

  // Persiste o carrinho a cada mudança (remove a chave quando esvazia).
  useEffect(() => {
    try {
      if (cart.length) localStorage.setItem(cartKey, JSON.stringify(cart));
      else localStorage.removeItem(cartKey);
    } catch {
      /* localStorage unavailable */
    }
  }, [cart, cartKey]);

  // Enquanto o pedido exibido aguarda pagamento (Pix), lembra dele → o reload
  // resume a tela do QR. Some assim que ele é pago/entregue/expira.
  useEffect(() => {
    if (!lastOrder?.dbId) return;
    try {
      if (lastOrder.status === "aguardando" && !lastOrder.expired) {
        // Guarda o pedido INTEIRO (com o payload/QR do Pix) → no reload a tela
        // aparece na hora, sem esperar a rede.
        localStorage.setItem(viewKey, JSON.stringify(lastOrder));
      } else {
        localStorage.removeItem(viewKey);
      }
    } catch {
      /* localStorage unavailable */
    }
  }, [lastOrder, viewKey]);

  // Retorno do Checkout Pro (?paid=1): limpa a URL e força uma reconciliação
  // imediata para o pedido aparecer já pago / em produção. A troca de tela já
  // veio do estado inicial (paidReturn), então aqui não há setState síncrono.
  useEffect(() => {
    if (!paidReturn) return;
    window.history.replaceState({}, "", window.location.pathname);
    try {
      const ids: string[] = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      const pending = localStorage.getItem(pendingKey);
      if (ids.length)
        getMyOrdersAction(ids)
          .then((orders) => {
            setMyOrders(orders);
            // Pagamento confirmado (pedido saiu de "aguardando") → limpa o
            // carrinho. Se falhou/segue aguardando, mantém os itens selecionados.
            const done = orders.find(
              (o) => o.dbId === pending && o.status !== "aguardando",
            );
            if (done) {
              setCart([]);
              try {
                localStorage.removeItem(pendingKey);
              } catch {
                /* ignore */
              }
            }
          })
          .catch(() => {});
    } catch {
      /* localStorage unavailable */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [est.slug]);

  // Keep a live ref of myOrders so the 5s poller can decide when to stop.
  const myOrdersRef = useRef<ClientOrder[]>([]);
  useEffect(() => {
    myOrdersRef.current = myOrders;
  }, [myOrders]);

  // Poll the DB every 5s so the customer watches the order advance
  // (aguardando → producao → entregue) and split shares getting paid — live,
  // without reloading. Stops hitting the DB once every known order is
  // delivered; a freshly placed order re-opens it (it lands here not-delivered).
  useEffect(() => {
    const poll = async () => {
      let ids: string[] = [];
      try {
        ids = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      } catch {
        ids = [];
      }
      if (!ids.length) return;
      const known = myOrdersRef.current;
      const allDone =
        known.length >= ids.length &&
        known.every((o) => o.status === "entregue" || o.expired);
      if (allDone) return;
      try {
        const fresh = await getMyOrdersAction(ids);
        setMyOrders(fresh);
        // Mantém a tela final (lastOrder) viva: se o pedido exibido nela avançou
        // (ex.: Pix confirmado no gateway), reflete o novo status na hora — senão
        // a tela "Aguardando pagamento" nunca sairia do lugar depois de pagar.
        setLastOrder((prev) =>
          prev?.dbId ? (fresh.find((o) => o.dbId === prev.dbId) ?? prev) : prev,
        );
      } catch {
        /* transient — the next tick retries */
      }
    };
    const id = setInterval(poll, 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [est.slug]);

  // Guarda o id do pedido neste navegador ("Meus pedidos" + polling).
  const rememberOrder = (dbId: string) => {
    try {
      const ids: string[] = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (!ids.includes(dbId)) localStorage.setItem(storageKey, JSON.stringify([dbId, ...ids]));
    } catch {
      // localStorage unavailable — order is still created server-side.
    }
  };

  // Quem já pediu neste bar recebe o aviso "cozinha finalizando" ao cruzar 30 e
  // 10 min (uma vez cada, enquanto a página estiver aberta).
  const kitchenWarned = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (kitchenClosesIn == null || myOrders.length === 0) return;
    const mark = [10, 30].find((m) => kitchenClosesIn <= m && !kitchenWarned.current.has(m));
    if (mark == null) return;
    // Cruzou o de 10 → não repete o de 30 depois.
    for (const m of [10, 30]) if (m >= mark) kitchenWarned.current.add(m);
    setToast(t("kitchenClosingSoon", { min: kitchenClosesIn }));
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }, [kitchenClosesIn, myOrders.length, t]);

  const value = useMemo<AppValue>(() => {
    const toastMsg = (msg: string, ms = 2400) => {
      setToast(msg);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(null), ms);
    };


    // Cozinha fechada: NÃO bloqueia mais — o aviso fica no cardápio/carrinho e
    // o checkout pede confirmação antes de pagar.

    // Modo visualização: nenhuma ação de pagamento/pedido roda (o servidor
    // também recusa com `previewMode`).
    const previewBlocked = () => {
      if (preview) toastMsg(t("previewPayDisabled"), 3200);
      return preview;
    };

    // Consumo com o desconto do cupom (o que entra na conta das taxas).
    const netOf = (s: number) => totalsWithCoupon(s, coupon?.pct ?? 0, 0, 0).net;

    const finish = (split: SplitPaymentBody | null, locOverride?: string) => {
      if (previewBlocked()) return;
      const where = locOverride || loc;
      if (!where) return; // o checkout pede o lugar antes de chegar aqui
      const items = cart.flatMap((c) => {
        const m = menu.find((x) => x.id === c.id);
        return m ? [{ menuItemId: m.dbId, name: m.name, qty: c.qty, unitPrice: m.price }] : [];
      });
      // Cartão com gateway Tuna → formulário próprio (TunaCardModal); o pedido
      // só é criado quando o cliente envia o cartão.
      const tunaMethod =
        !split &&
        ((selPay === "credito" && est.gateways.credit === "TUNA") ||
          (selPay === "debito" && est.gateways.debit === "TUNA"))
          ? selPay
          : null;
      if (tunaMethod) {
        if (!items.length) return;
        const { grand } = fees(netOf(cartTotal(cart, menu)), est.platformFeePct, est.serviceFeePct);
        setTunaPay({
          method: tunaMethod,
          amount: grand,
          input: {
            establishmentId: est.id,
            locationLabel: where,
            posto: beach ? est.posto : undefined,
            customerName: custName.trim() || undefined,
            note: note.trim() || undefined,
            couponCode: coupon?.code,
            items,
            // Tuna cobra à vista (1 parcela) no site.
            payment: { kind: "full", method: appToEnum(tunaMethod), installments: 1 },
          },
        });
        return;
      }
      // Conta dividida = um link por parte (cada pessoa paga a sua pelo
      // celular); ninguém paga no checkout.
      const payment = split
        ? split
        : {
            kind: "full" as const,
            method: appToEnum(selPay!),
            installments: selPay === "credito" ? parc : 1,
          };
      setPaying(true);
      (async () => {
        const r = await createOrderAction({
          establishmentId: est.id,
          locationLabel: where,
          posto: beach ? est.posto : undefined,
          customerName: custName.trim() || undefined,
          note: note.trim() || undefined,
          couponCode: coupon?.code,
          items,
          payment,
        });
        setPaying(false);
        if (!r.ok || !r.order) {
          toastMsg(
            r.error === "closed"
              ? t("closedError")
              : r.error === "kitchenClosed"
                ? t("kitchenClosedOrder")
                : r.error === "previewMode"
                  ? t("previewPayDisabled")
                  : r.error === "itemUnavailable"
                    ? t("itemUnavailable")
                  : r.error === "minOrder"
                    ? t("minOrderRejected")
                  : r.error === "coupon"
                    ? t("couponRejected")
                  : r.error && SPLIT_ERRORS.has(r.error)
                    ? t(`split.err.${r.error.slice("split_".length)}`)
                    : t("orderError"),
          );
          return;
        }
        const order = r.order;
        // Quem abriu a conta dividida guarda o token (editar os valores depois).
        if (r.splitOwnerToken && order.dbId) saveOwnerToken(order.dbId, r.splitOwnerToken);
        try {
          const ids: string[] = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
          if (order.dbId && !ids.includes(order.dbId)) {
            localStorage.setItem(storageKey, JSON.stringify([order.dbId, ...ids]));
          }
        } catch {
          // localStorage unavailable — order is still created server-side.
        }
        // Cartão via Mercado Pago → redireciona pro Checkout Pro. O carrinho fica
        // salvo (localStorage) e guardamos o id do pedido pendente; ao voltar
        // (?paid=1) o carrinho só é limpo se o pagamento foi confirmado — se
        // falhar, os itens continuam lá. Não vai pra tela "done" (sai da página).
        if (r.checkoutUrl) {
          try {
            if (order.dbId) localStorage.setItem(pendingKey, order.dbId);
          } catch {
            /* localStorage unavailable */
          }
          window.location.href = r.checkoutUrl;
          return;
        }
        setMyOrders((prev) => [order, ...prev]);
        setLastOrder(order);
        setCart([]);
        setSelPay(null);
        setParc(1);
        setMode("full");
        setPeople(2);
        setPaid([null, null]);
        setNote("");
        setCoupon(null);
        setStep("done");
      })();
    };

    const openCardPay = () => {
      if (previewBlocked()) return;
      const items = cart.flatMap((c) => {
        const m = menu.find((x) => x.id === c.id);
        return m ? [{ menuItemId: m.dbId, name: m.name, qty: c.qty, unitPrice: m.price }] : [];
      });
      const input: OrderCreateInput = {
        establishmentId: est.id,
        locationLabel: loc,
        posto: beach ? est.posto : undefined,
        customerName: custName.trim() || undefined,
        note: note.trim() || undefined,
        couponCode: coupon?.code,
        items,
        payment: { kind: "full", method: appToEnum(selPay!), installments: 1 },
      };
      const { grand } = fees(netOf(cartTotal(cart, menu)), est.platformFeePct, est.serviceFeePct);
      setCardPay({ input, amount: grand });
    };

    // Apple/Google Pay, passo 1 (no clique): snapshot do pedido + valor. O mesmo
    // snapshot vai pra folha da carteira e pro servidor — o carrinho pode mudar
    // com a folha aberta e o valor autorizado tem que ser o do pedido.
    const walletAttempt = (): WalletAttempt | null => {
      if (previewBlocked()) return null;
      const items = cart.flatMap((c) => {
        const m = menu.find((x) => x.id === c.id);
        return m ? [{ menuItemId: m.dbId, name: m.name, qty: c.qty, unitPrice: m.price }] : [];
      });
      if (!items.length) return null;
      const subtotal = items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
      return {
        input: {
          establishmentId: est.id,
          locationLabel: loc,
          posto: beach ? est.posto : undefined,
          customerName: custName.trim() || undefined,
          note: note.trim() || undefined,
          couponCode: coupon?.code,
          items,
          payment: { kind: "full", method: "CREDIT", installments: 1 },
        },
        amount: fees(netOf(subtotal), est.platformFeePct, est.serviceFeePct).grand,
      };
    };

    // Passo 2 (com o token): cada tentativa cria um pedido NOVO (crédito à
    // vista) e cobra. Resolve true quando a folha da Apple deve fechar com
    // sucesso (aprovado, pendente ou desfecho incerto); nunca rejeita. Nunca loga o token.
    const payWithWallet = async (
      attempt: WalletAttempt,
      walletType: WalletType,
      token: string,
    ): Promise<boolean> => {
      if (preview || walletLock.current) return false;
      walletLock.current = true;
      const showOrder = (order: ClientOrder) =>
        setMyOrders((prev) => [order, ...prev.filter((o) => o.dbId !== order.dbId)]);
      // Desfecho incerto (pode ter cobrado): NUNCA "recusado" — mostra o pedido
      // em "Meus pedidos" e o polling confirma (evita o cliente pagar 2x).
      const toMyOrders = (order: ClientOrder) => {
        showOrder(order);
        setStep("myorders");
      };
      let created: ClientOrder | null = null;
      setPaying(true);
      try {
        const r = await createWalletOrderAction(attempt.input);
        const dbId = r.order?.dbId;
        if (!r.ok || !r.order || !dbId) {
          toastMsg(
            r.error === "closed"
              ? t("closedError")
              : r.error === "kitchenClosed"
                ? t("kitchenClosedOrder")
                : t("walletUnavailable"),
            WALLET_TOAST_MS,
          );
          return false;
        }
        // Valor autorizado na folha ≠ total do pedido → não cobra.
        if (!amountMatches(r.order.grand, toCents(attempt.amount))) {
          toastMsg(t("walletUnavailable"), WALLET_TOAST_MS);
          return false;
        }
        created = r.order;
        try {
          const ids: string[] = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
          if (!ids.includes(dbId)) {
            localStorage.setItem(storageKey, JSON.stringify([dbId, ...ids]));
          }
        } catch {
          // localStorage unavailable — order is still created server-side.
        }
        let c: Awaited<ReturnType<typeof chargeWalletAction>> | "exception";
        try {
          c = await chargeWalletAction(dbId, walletType, token, fpRef.current);
        } catch {
          c = "exception";
        }
        const outcome = walletOutcome(c);
        if (outcome === "declined") {
          // Recusa real: fica no checkout; a próxima tentativa cria outro pedido.
          toastMsg(t("walletDeclined"), WALLET_TOAST_MS);
          return false;
        }
        if (outcome === "unknown") {
          toMyOrders(created);
          return true;
        }
        const order = c !== "exception" && c.order ? c.order : created;
        showOrder(order);
        setLastOrder(order);
        if (outcome === "paid") {
          setCart([]);
          setSelPay(null);
          setParc(1);
          setMode("full");
          setPeople(2);
          setPaid([null, null]);
          setNote("");
          setCoupon(null);
        }
        // pending → "Aguardando pagamento"; o polling confirma.
        setStep("done");
        return true;
      } catch {
        if (created) {
          toMyOrders(created);
          return true;
        }
        toastMsg(t("walletUnavailable"), WALLET_TOAST_MS);
        return false;
      } finally {
        setPaying(false);
        walletLock.current = false;
      }
    };

    return {
      est,
      wallets,
      preview,
      beach,
      loc,
      setLoc,
      spotFromQr,
      spots,
      popularNames,
      menu,
      kitchenOpen,
      pushKey,
      kitchenLabel,
      kitchenClosesIn,

      step,
      goQr: () => setStep("qr"),
      goMenu: () => {
        setStep("menu");
        setCartOpen(false);
      },
      goCheckout: () => {
        setStep("checkout");
        setCartOpen(false);
      },
      goMyOrders: () => setStep("myorders"),

      cart,
      addItem: (id) => {
        // Cozinha fechada: só avisa (o item entra no carrinho mesmo assim).
        if (!kitchenOpen && menu.find((x) => x.id === id)?.kitchen) {
          toastMsg(t("kitchenClosedOrder"), 3600);
        }
        setCart((s) => {
          const ex = s.find((c) => c.id === id);
          return ex
            ? s.map((c) => (c.id === id ? { ...c, qty: c.qty + 1 } : c))
            : [...s, { id, qty: 1 }];
        });
      },
      decItem: (id) =>
        setCart((s) =>
          s.flatMap((c) =>
            c.id === id ? (c.qty > 1 ? [{ ...c, qty: c.qty - 1 }] : []) : [c],
          ),
        ),
      removeItem: (id) =>
        setCart((s) => {
          const next = s.filter((c) => c.id !== id);
          if (next.length === 0 && step === "checkout") setStep("menu");
          return next;
        }),
      cartOpen,
      openCart: () => setCartOpen(true),
      closeCart: () => setCartOpen(false),

      categories,
      cat,
      sub,
      pickCat: (c) => {
        setCat(c);
        setSub(categories.find((x) => x.name === c)?.subs[0] ?? "");
      },
      pickSub: setSub,
      query,
      setQuery,

      custName,
      setCustName,
      note,
      setNote,

      mode,
      setMode,

      selPay,
      pickPay: (id) => {
        setSelPay(id);
        if (id !== "credito") setParc(1);
      },
      parc,
      setParc,

      people,
      // `paid.length` mirrors `people`; both stay in [2, 8]. Changing the head
      // count resets everyone's payment (matches the prototype).
      pplPlus: () => {
        setPeople((p) => (p >= 8 ? p : p + 1));
        setPaid((arr) => (arr.length >= 8 ? arr : Array(arr.length + 1).fill(null)));
      },
      pplMinus: () => {
        setPeople((p) => (p <= 2 ? p : p - 1));
        setPaid((arr) => (arr.length <= 2 ? arr : Array(arr.length - 1).fill(null)));
      },
      paid,
      setShare: (idx, id) =>
        setPaid((s) => s.map((x, i) => (i === idx ? id : x))),
      undoShare: (idx) =>
        setPaid((s) => s.map((x, i) => (i === idx ? null : x))),

      paying,
      finish,
      openCardPay,
      walletAttempt,
      payWithWallet,

      myOrders,
      lastOrder,
      exp,
      toggleExp: (id) => setExp((e) => (e === id ? null : id)),
      openOrder: (order) => {
        setLastOrder(order);
        setStep("done");
      },

      toast,
      toastMsg,

      coupon,
      applyCoupon: async (code) => {
        const r = await checkCouponAction(est.id, code).catch(() => ({ ok: false as const }));
        if (r.ok) setCoupon({ code: r.code, pct: r.pct, partner: r.partner });
        return r.ok;
      },
      clearCoupon: () => setCoupon(null),
    };
  }, [
    est, wallets, beach, loc, spotFromQr, spots, popularNames, menu, categories, step, cart, cartOpen, cat, sub, query, custName, note,
    mode, selPay, parc, people, paid, paying, myOrders, lastOrder, exp, toast,
    storageKey, pendingKey, t, kitchenOpen, coupon, kitchenLabel, kitchenClosesIn, preview, pushKey,
  ]);

  return (
    <AppContext.Provider value={value}>
      {preview && <PreviewBanner />}
      <div className="flex min-h-screen justify-center bg-page">
        {/* Celular: coluna de 448px. Desktop (lg+): o cardápio abre em largura
            confortável (grade + carrinho lateral); as demais telas (formulários)
            ficam numa coluna central um pouco mais larga. */}
        <div
          className={`relative w-full max-w-[448px] bg-page ${
            step === "menu" ? "lg:max-w-[1280px] lg:px-8" : "lg:max-w-[560px] lg:pt-6"
          }`}
        >
          {step === "qr" && <QrScreen />}
          {step === "menu" && <MenuScreen />}
          {step === "checkout" && <CheckoutScreen />}
          {step === "done" && lastOrder && <DoneScreen />}
          {step === "myorders" && <MyOrdersScreen />}
          {cartOpen && <CartDrawer />}
          {paying && (
            <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 px-6">
              <div className="flex animate-rise-in flex-col items-center gap-3 rounded-2xl bg-white px-8 py-6 shadow-modal">
                <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-ink/15 border-t-coral" />
                <p className="m-0 text-sm font-semibold text-ink/70">
                  {t("payProcessing")}
                </p>
              </div>
            </div>
          )}
          {cardPay && (
            <CardPaymentModal
              amount={cardPay.amount}
              onPay={(brick) => payCardAction(cardPay.input, brick)}
              onApproved={(order) => {
                setMyOrders((prev) => [order, ...prev]);
                setLastOrder(order);
                try {
                  const ids: string[] = JSON.parse(
                    localStorage.getItem(storageKey) ?? "[]",
                  );
                  if (order.dbId && !ids.includes(order.dbId)) {
                    localStorage.setItem(storageKey, JSON.stringify([order.dbId, ...ids]));
                  }
                } catch {
                  /* localStorage unavailable */
                }
                setCart([]);
                setSelPay(null);
                setParc(1);
                setMode("full");
                setPeople(2);
                setPaid([null, null]);
                setNote("");
                setCoupon(null);
                setCardPay(null);
                setStep("done");
              }}
              onClose={() => setCardPay(null)}
            />
          )}
          {tunaPay && (
            <TunaCardModal<ClientOrder>
              amount={tunaPay.amount}
              method={tunaPay.method}
              createOrder={async () => {
                const r = await createOrderAction(tunaPay.input);
                if (!r.ok || !r.order?.dbId) return null;
                const order = r.order;
                rememberOrder(order.dbId!);
                // Gateway mudou pra um checkout hospedado (ex.: admin trocou a
                // rota): segue o fluxo antigo, sai da página.
                if (r.checkoutUrl) {
                  try {
                    localStorage.setItem(pendingKey, order.dbId!);
                  } catch {
                    /* localStorage unavailable */
                  }
                  window.location.href = r.checkoutUrl;
                  return { redirected: true };
                }
                setMyOrders((prev) => [order, ...prev.filter((o) => o.dbId !== order.dbId)]);
                return { order };
              }}
              charge={(orderId, cardToken, cpf, tuna) =>
                payTunaCardAction(
                  orderId,
                  cardToken,
                  tunaPay.method === "debito" ? "debit" : "credit",
                  cpf,
                  tuna,
                  fpRef.current,
                )
              }
              checkStatus={(orderId) => tunaCardStatusAction(orderId)}
              onApproved={(order) => {
                setMyOrders((prev) => [order, ...prev.filter((o) => o.dbId !== order.dbId)]);
                setLastOrder(order);
                setCart([]);
                setSelPay(null);
                setParc(1);
                setMode("full");
                setPeople(2);
                setPaid([null, null]);
                setNote("");
                setCoupon(null);
                setTunaPay(null);
                setStep("done");
              }}
              onUncertain={(order) => {
                // Pendente/incerto: pode ter cobrado → nunca "recusado"; o
                // polling de "Meus pedidos" confirma.
                setMyOrders((prev) => [order, ...prev.filter((o) => o.dbId !== order.dbId)]);
                setTunaPay(null);
                setStep("myorders");
              }}
              onClose={() => setTunaPay(null)}
            />
          )}
          <ClientToast />
        </div>
      </div>
    </AppContext.Provider>
  );
}
