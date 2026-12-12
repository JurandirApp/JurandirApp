"use client";

import type { SplitPaymentBody } from "@/lib/app/split-editor";
import type { Taxonomy } from "@/lib/domain/menu-taxonomy";

import { createContext, useContext } from "react";
import type { MenuItem } from "@/lib/data/panel";
import type { AppEstablishment, PayId } from "@/lib/data/app";
import type { CartLine, ClientOrder } from "@/lib/app/helpers";

import type { WalletWebConfig } from "@/lib/payments/wallet-web";
import type { WalletType } from "@/lib/payments/wallet-sdk";
import type { WalletAttempt } from "@/lib/app/wallet-outcome";

export type Step = "qr" | "menu" | "checkout" | "done" | "myorders";
export type PayMode = "full" | "split";

export interface AppValue {
  // Identity / context
  est: AppEstablishment;
  /** Config das carteiras do bar; `applePay`/`googlePay` null = carteira indisponível. */
  wallets: WalletWebConfig;
  /** Modo visualização do estabelecimento: navega, mas não paga nem cria pedido. */
  preview: boolean;
  beach: boolean;
  loc: string;
  setLoc: (v: string) => void;
  /** true quando o guarda-sol/mesa veio de um QR (?local=); false se o cliente
   *  chegou pela landing e precisa escolher onde está. */
  spotFromQr: boolean;
  /** Guarda-sóis/mesas cadastrados pelo estabelecimento (labels dos QrSpots). */
  spots: string[];
  menu: MenuItem[];
  /** Nomes dos itens mais pedidos (ordem = ranking), derivado dos pedidos reais. */
  popularNames: string[];
  /** Cozinha aberta agora? (false → itens `kitchen` indisponíveis). */
  kitchenOpen: boolean;
  /** "Cozinha abre hoje às 18:00" quando fechada. */
  kitchenLabel?: string;
  /** Minutos até a cozinha fechar (null quando não fecha em breve). */
  kitchenClosesIn: number | null;
  /** Chave pública VAPID quando o aviso por notificação do navegador está
   *  ligado no servidor (VAPID + QStash); null = desligado. */
  pushKey: string | null;

  // Navigation
  step: Step;
  goQr: () => void;
  goMenu: () => void;
  goCheckout: () => void;
  goMyOrders: () => void;

  // Cart
  cart: CartLine[];
  addItem: (id: number) => void;
  decItem: (id: number) => void;
  removeItem: (id: number) => void;
  cartOpen: boolean;
  openCart: () => void;
  closeCart: () => void;

  // Menu browsing
  /** Categorias do bar com item, na ordem do painel. */
  categories: Taxonomy;
  cat: string;
  sub: string;
  pickCat: (c: string) => void;
  pickSub: (s: string) => void;
  query: string;
  setQuery: (v: string) => void;

  // Forms
  custName: string;
  setCustName: (v: string) => void;
  note: string;
  setNote: (v: string) => void;

  // Checkout — payment mode
  mode: PayMode;
  setMode: (m: PayMode) => void;

  // Full payment
  selPay: PayId | null;
  pickPay: (id: PayId) => void;
  parc: number;
  setParc: (n: number) => void;

  // Split payment
  people: number;
  pplPlus: () => void;
  pplMinus: () => void;
  paid: (PayId | null)[];
  setShare: (idx: number, id: PayId) => void;
  undoShare: (idx: number) => void;

  // Submission
  paying: boolean;
  /** `locOverride`: lugar recém-escolhido no checkout (o estado `loc` ainda não
   *  atualizou nesta renderização). */
  /** `split`: corpo da conta dividida (editor); null = pagamento inteiro. */
  finish: (split: SplitPaymentBody | null, locOverride?: string) => void;
  /** Cartão (crédito/débito) → abre o Payment Brick (checkout transparente) em vez de redirect. */
  openCardPay: () => void;
  /** Apple/Google Pay, no clique: snapshot do pedido (crédito à vista) + valor
   *  pra folha da carteira. null = carrinho vazio. */
  walletAttempt: () => WalletAttempt | null;
  /** Apple/Google Pay, com o token: cria um pedido novo a partir do snapshot e
   *  cobra. Resolve true se a folha deve fechar com sucesso; nunca rejeita. */
  payWithWallet: (attempt: WalletAttempt, walletType: WalletType, token: string) => Promise<boolean>;

  /** Cupom de parceiro aplicado (null = sem cupom). */
  coupon: AppliedCoupon | null;
  /** Confere o código no servidor; true = aplicado. */
  applyCoupon: (code: string) => Promise<boolean>;
  clearCoupon: () => void;

  // Post-order
  myOrders: ClientOrder[];
  lastOrder: ClientOrder | null;
  exp: number | null;
  toggleExp: (id: number) => void;
  /** Abre a tela de um pedido (ex.: retomar o Pix aguardando, ver o QR). */
  openOrder: (order: ClientOrder) => void;

  // Toast
  toast: string | null;
  /** Mostra um aviso; `ms` = duração (padrão 2400 ms). */
  toastMsg: (t: string, ms?: number) => void;
}

export const AppContext = createContext<AppValue | null>(null);

export function useApp(): AppValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within <ClientApp>");
  return ctx;
}

/** Cupom diário de parceiro aplicado no checkout. */
export type AppliedCoupon = { code: string; pct: number; partner: string };
