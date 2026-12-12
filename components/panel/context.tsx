"use client";

import { createContext, useContext } from "react";
import type { MenuItem, Order, PanelPrintJob, ProfileForm, Qr, Waiter } from "@/lib/data/panel";
import type { MonthlyStatLite } from "@/lib/admin/scale";
import type { OrdersPeriod } from "@/lib/domain/period";
import type { WeekSchedule } from "@/lib/domain/schedule";
import type { PagarmeRecipientForm, TunaMerchantFormInput } from "@/lib/validation";
import type { Taxonomy } from "@/lib/domain/menu-taxonomy";
import type { RouteKey, Routing } from "@/lib/payments/capabilities";
import type { orderTimelineAction } from "@/lib/actions/panel";

/** Um evento de rastreio do pedido (Módulo do Garçom) — o shape exato que
 *  `orderTimelineAction` devolve (Prisma `OrderEvent` + nome do garçom). */
export type OrderTimelineEvent = Awaited<ReturnType<typeof orderTimelineAction>>[number];

export type TabId =
  | "pedidos"
  | "cardapio"
  | "garcons"
  | "rastreio"
  | "qrcodes"
  | "kpis"
  | "auditoria"
  | "movimento"
  | "notas"
  | "ia"
  | "perfil"
  | "config";

export type AuditFilters = { from: string; to: string; mesa: string; method: string };
export type PwForm = { cur: string; nova: string; conf: string };
export type PrinterForm = { conn: string; ip: string; port: string; model: string };
export type Toggles = { auto: boolean; wa: boolean; em: boolean };

/** Situação do bar na Tuna (ver `getEstablishmentTunaStatus`). Status valem só
 *  pro ambiente atual (homolog × produção); `null` = sem cadastro neste ambiente. */
export type PanelTuna = {
  /** A Tuna aparece pra este bar (produção, ou bar de teste em homolog). */
  visible: boolean;
  /** Há cadastro feito no ambiente ATUAL. */
  registered: boolean;
  pixReady: boolean;
  cardReady: boolean;
  /** `analysis` | `active` | `rejected` | `blocked` | `error` | null. */
  pixStatus: string | null;
  cardStatus: string | null;
  /** Há cadastro só no OUTRO ambiente → o painel oferece "Cadastrar de novo". */
  otherEnv: boolean;
};

export interface PanelValue {
  beach: boolean;
  restName: string;
  /** Slug do estabelecimento logado — usado nas URLs dos QR codes. */
  slug: string;
  now: number;
  orders: Order[];
  /** Pedidos para os KPIs — buscados no período próprio dos KPIs (hoje/7d/30d/
   *  tudo), independentes de `orders` (que segue a aba Pedidos). */
  kpiOrders: Order[];
  menu: MenuItem[];
  qrs: Qr[];
  stats: MonthlyStatLite[];
  tab: TabId;
  setTab: (t: TabId) => void;
  toast: (msg: string) => void;

  // Pedidos
  orderFilter: string;
  setOrderFilter: (f: string) => void;
  /** Período exibido (Hoje/Ontem/7 dias/custom), buscado no servidor. */
  ordersPeriod: OrdersPeriod;
  setOrdersPeriod: (p: OrdersPeriod) => void;
  /** Hora (0-23, Brasília) em que o dia operacional começa — derivada do horário. */
  dayStartHour: number;
  /** O dono já preencheu o horário? Senão, mostra o aviso nos Pedidos. */
  dayStartSet: boolean;
  deliverOrder: (id: number) => void;
  printOrder: (id: number) => void;
  /** Bar marca N unidades de um item (por `orderItemId`) como prontas. */
  markItemReady: (orderItemId: string, qty: number) => void;
  /** Busca a timeline (`orderTimelineAction`) do pedido (por `dbId`) e abre o
   *  `TimelineModal` com o resultado. */
  openTimeline: (orderDbId: string) => void;

  // Cardápio
  menuCat: string;
  setMenuCat: (c: string) => void;
  openEditor: (item: MenuItem | null) => void;
  /** Categorias/subcategorias do bar, na ordem do cardápio. */
  taxonomy: Taxonomy;
  /** Abre "Organizar categorias". */
  openCategories: () => void;
  /** Move vários itens pra uma categoria/subcategoria. true = deu certo. */
  moveItems: (ids: string[], category: string, subcategory: string) => Promise<boolean>;
  askDeleteItem: (item: MenuItem) => void;
  csvModel: () => void;
  csvImport: () => void;
  /** Abre o modal de ajuste de preço em massa. */
  openBulkAdjust: () => void;

  // Garçons (Módulo do Garçom)
  /** O Módulo do Garçom está habilitado para este estabelecimento? (admin ou o próprio bar).
   *  Quando false, some a aba Garçons, o "marcar pronto" e o rastreio. */
  waiterModule: boolean;
  /** O próprio estabelecimento liga/desliga o Módulo do Garçom (Configurações). */
  setWaiterModule: (v: boolean) => void;
  waiters: Waiter[];
  openWaiterEditor: (w: Waiter | null) => void;
  askDeleteWaiter: (w: Waiter) => void;

  // QR
  qrLabel: string;
  setQrLabel: (v: string) => void;
  addQr: () => void;
  /** Cadastro em lote: grava os rótulos e troca a lista pelos pontos do bar.
   *  null = falhou (o toast já avisou). */
  addQrBatch: (labels: string[]) => Promise<{ created: number; skipped: number } | null>;
  openZoom: (q: Qr) => void;
  askDeleteQr: (q: Qr) => void;

  // KPIs
  period: string;
  setPeriod: (p: string) => void;
  openPay: string | null;
  setOpenPay: (p: string | null) => void;
  itemCat: string;
  setItemCat: (c: string) => void;

  // Auditoria
  aud: AuditFilters;
  setAud: (k: keyof AuditFilters, v: string) => void;
  clearAud: () => void;
  audPage: number;
  setAudPage: (n: number) => void;

  // Perfil
  profile: ProfileForm;
  setProfile: (k: keyof ProfileForm, v: string) => void;
  /** Horário de funcionamento semanal (7 dias, até 2 turnos, índice 0 = domingo). */
  weekly: WeekSchedule;
  setWeekly: (w: WeekSchedule) => void;
  profSaved: boolean;
  saveProfile: () => void;
  /** Capa e logo atuais (Cloudinary) — refletem no preview do cardápio. */
  coverImg: string | null;
  logoImg: string | null;
  /** Qual imagem está subindo agora (para o estado de carregando nos botões). */
  uploadingImg: "cover" | "logo" | null;
  uploadImage: (kind: "cover" | "logo", file: File) => void;

  // Config
  pw: PwForm;
  setPw: (k: keyof PwForm, v: string) => void;
  savePw: () => void;
  pwMsg: { ok: boolean; t: string } | null;
  toggles: Toggles;
  flipToggle: (k: keyof Toggles) => void;
  printer: PrinterForm;
  setPrinter: (k: keyof PrinterForm, v: string) => void;
  savePrinter: () => void;
  testPrint: () => void;
  prMsg: string | null;
  printEnabled: boolean;
  setPrintEnabled: (v: boolean) => void;
  hasPrintToken: boolean;
  printToken: string | null;
  generatePrintToken: () => void;
  // Pagamentos — Mercado Pago (marketplace connect)
  mpConnected: boolean;
  /** A conta MP conectada consegue gerar QR Pix? (null = não verificado). */
  mpPixReady: boolean | null;
  /** Roda a verificação de Pix (cobrança-teste) e atualiza o status. */
  checkPix: () => Promise<{ ready: boolean; reason: string; connected: boolean }>;
  mpResult: "ok" | "error" | null;
  connectMp: () => void;
  disconnectMp: () => void;
  // Pagamentos — roteamento por método (Pix/Crédito/Débito/Apple Pay/Google Pay) × gateways
  /** Gateway de cada método: "MERCADO_PAGO" | "PAGARME" | "ASAAS"… */
  routing: Routing;
  setGateway: (method: RouteKey, value: string) => void;
  /** Conta PagBank do bar vinculada via Connect (ativa o split no PagBank). */
  pagbankConnected: boolean;
  /** Chave global do admin: sem ela, PagBank não é selecionável no débito. */
  pagbankDebitEnabled: boolean;
  pagbankResult: "ok" | "error" | null;
  connectPagbank: () => void;
  disconnectPagbank: () => void;
  /** O recebedor Pagar.me já foi cadastrado? (libera o Pagar.me). */
  pagarmeReady: boolean;
  pagarmeStatus: string | null;
  createPagarmeRecipient: (
    form: PagarmeRecipientForm,
  ) => Promise<{ ok: boolean; error?: string }>;
  /** Gera o link/QR do webapp do Pagar.me (dono completa conta + identidade lá). */
  generatePagarmeKycLink: () => Promise<{
    ok: boolean;
    url?: string;
    base64?: string;
    error?: string;
  }>;
  /** A subconta Asaas já foi criada? (libera o Pix por Asaas na matriz). */
  asaasReady: boolean;
  /** Cria a subconta Asaas com o CPF/CNPJ informado (split self-serve). */
  connectAsaas: (cpfCnpj: string) => Promise<{ ok: boolean; error?: string }>;
  /** Cadastro do bar na Tuna + prontidão por método (Pix / cartão e carteiras). */
  tuna: PanelTuna;
  /** Envia o cadastro do bar à Tuna (Merchant/Register) e atualiza `tuna`. */
  registerTuna: (form: TunaMerchantFormInput) => Promise<{ ok: boolean; error?: string }>;
  printJobs: PanelPrintJob[];
  refreshPrintJobs: () => void;
}

export const PanelContext = createContext<PanelValue | null>(null);

export function usePanel(): PanelValue {
  const ctx = useContext(PanelContext);
  if (!ctx) throw new Error("usePanel must be used within <PanelApp>");
  return ctx;
}

// [tab id, Material Symbols icon]. Labels are translated via `panel.sidebar.nav.<id>`.
export const TABS: [TabId, string][] = [
  ["pedidos", "space_dashboard"],
  ["cardapio", "restaurant"],
  ["garcons", "badge"],
  ["rastreio", "table_restaurant"],
  ["qrcodes", "qr_code_2"],
  ["kpis", "trending_up"],
  ["auditoria", "receipt_long"],
  ["movimento", "point_of_sale"],
  ["notas", "request_quote"],
  ["ia", "smart_toy"],
  ["perfil", "storefront"],
  ["config", "settings"],
];
