"use server";

import { revokeAllMcpConnections } from "@/lib/mcp/oauth";
import { randomBytes } from "crypto";
import { saveKitchenConfig } from "@/lib/db/kitchen";
import { normalizeQrTentConfig, type QrTentConfig } from "@/lib/domain/qr-tent";
import { verifyPrintToken } from "@/lib/auth/print-link";
import type { KitchenConfig } from "@/lib/domain/kitchen";
import { parseMinOrderSettings, type MinOrderSettings } from "@/lib/domain/min-order";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db/prisma";
import { getSession } from "@/lib/auth/session";
import { listTableTracking, listTableDetail } from "@/lib/db/tracking";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { deliverOrder } from "@/lib/db/orders";
import { markItemReady, buildOrderTimeline } from "@/lib/db/delivery";
import { upsertWaiter, deleteWaiter } from "@/lib/db/waiters";
import { listWaiterDeliveries } from "@/lib/db/waiter-report";
import { buildWaiterReport, type WaiterReport } from "@/lib/domain/waiter-report";
import { listPendingCalls, handleCall } from "@/lib/db/help";
import { upsertMenuItem, deleteMenuItem, bulkAdjustPrices } from "@/lib/db/menu";
import { MenuCategoryError, moveMenuItems, saveMenuTaxonomy } from "@/lib/db/menu-taxonomy";
import type { Taxonomy, TaxonomyRenames } from "@/lib/domain/menu-taxonomy";
import type { ItemChange } from "@/lib/pricing/bulk-adjust";
import { createQrSpot, createQrSpotsBatch, deleteQrSpot } from "@/lib/db/qr";
import { validateBatchLabels } from "@/lib/domain/qr-batch";
import { setWaiterModuleEnabled } from "@/lib/db/establishments";
import { needsReconcile } from "@/lib/app/split";
import { enqueueOrderReprint, enqueueTestJob } from "@/lib/db/print";
import { reconcileOrder } from "@/lib/db/payments";
import { emitFiscalForOrder } from "@/lib/db/fiscal";
import { AUDIT_MAX, listAuditPanelOrders, listPanelOrders, listPanelPrintJobs } from "@/lib/db/panel";
import { toPanelMenuItem, toPanelOrder, toPanelPrintJob } from "@/lib/panel/adapters";
import { cloudinaryConfigured, signUpload, type SignedUpload } from "@/lib/cloudinary";
import { getOAuthUrl, signState, probePixReady } from "@/lib/payments/mercadopago";
import { createPagarmeRecipient, getPagarmeKycLink, PagarmeError, pagarmeErrorSummary } from "@/lib/payments/pagarme";
import { registerEstablishmentInTuna } from "@/lib/db/tuna";
import { createSubaccount } from "@/lib/payments/asaas";
import { getConnectUrl as getPagbankConnectUrl, signConnectState, ensurePagbankMode } from "@/lib/payments/pagbank";
import { type RouteKey, type Routing } from "@/lib/payments/capabilities";
import { savePaymentRouting, type SelectableGateway } from "@/lib/db/payment-routing";
import { periodRange, type OrdersPeriod } from "@/lib/domain/period";
import {
  normalizeWeekly,
  formatWeekly,
  deriveDayStartHour,
} from "@/lib/domain/schedule";
import { Prisma } from "@prisma/client";
import type {
  Order,
  PanelPrintJob,
  PanelPrinter,
  PrinterInput,
  FiscalConfigForm,
  FiscalNotaRow,
} from "@/lib/data/panel";

// Rótulos dos dias (índice 0 = domingo) pro texto de exibição do horário.
const DIAS_PT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

// Roteamento simples: comida vs bebida. (Balcão é o toggle "pedido completo",
// não uma categoria — ver PrintersManager.)
const PRINT_CATEGORIES = ["Alimentos", "Bebidas"];
import {
  bulkPriceAdjustSchema,
  menuItemUpsertSchema,
  pagarmeRecipientSchema,
  passwordChangeSchema,
  profileSaveSchema,
  qrSpotCreateSchema,
  type BulkPriceAdjustInput,
  type MenuItemUpsertInput,
  type PagarmeRecipientForm,
  type TunaMerchantFormInput,
  type ProfileSaveInput,
  type WaiterUpsertInput,
} from "@/lib/validation";

async function requireEst() {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) throw new Error("unauthorized");
  return s;
}

const isYmd = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** Auditoria: vendas PAGAS do bar no período (dia operacional do bar). Sem
 *  datas = histórico inteiro (até AUDIT_MAX; `capped` avisa quando passou). */
export async function listAuditOrdersAction(
  from: string,
  to: string,
): Promise<{ orders: Order[]; capped: boolean }> {
  const s = await requireEst();
  const f = typeof from === "string" && isYmd(from) ? from : "";
  const t = typeof to === "string" && isYmd(to) ? to : "";
  let createdAt: { gte?: Date; lt?: Date } | undefined;
  if (f || t) {
    const est = await prisma.establishment.findUnique({
      where: { id: s.establishmentId! },
      select: { dayStartHour: true },
    });
    const h = est?.dayStartHour ?? 0;
    createdAt = {};
    if (f) createdAt.gte = periodRange({ kind: "custom", from: f, to: f }, h, Date.now()).from;
    if (t) createdAt.lt = periodRange({ kind: "custom", from: t, to: t }, h, Date.now()).to;
  }
  const rows = await listAuditPanelOrders(s.establishmentId!, createdAt);
  return { orders: rows.slice(0, AUDIT_MAX).map(toPanelOrder), capped: rows.length > AUDIT_MAX };
}

/** Re-fetch the session establishment's orders do período pedido (default: hoje).
 *  O painel usa isto no poll e ao trocar o filtro de período. */
/** Desempenho dos garçons no período (mesas atendidas, pedidos e valor entregues,
 *  por garçom e por mesa). `waiterId` filtra para um garçom só. O período respeita
 *  o "início do dia" do bar, igual à aba Pedidos. */
export async function waiterReportAction(
  period: OrdersPeriod,
  waiterId?: string | null,
): Promise<WaiterReport> {
  const s = await requireEst();
  const est = await prisma.establishment.findUnique({
    where: { id: s.establishmentId! },
    select: { dayStartHour: true },
  });
  const range = periodRange(period, est?.dayStartHour ?? 0, Date.now());
  const rows = await listWaiterDeliveries(s.establishmentId!, range);
  return buildWaiterReport(rows, waiterId);
}

/** Rastreio por mesa de um dia ("YYYY-MM-DD", fuso BR) — pedidos pagos agrupados
 *  por mesa, pro painel. */
export async function tableTrackingAction(day: string) {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) throw new Error("unauthorized");
  return listTableTracking(s.establishmentId, day);
}

/** Detalhe de UMA mesa num dia — pedidos pagos agrupados por cliente, pro painel. */
export async function tableDetailAction(day: string, label: string) {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) throw new Error("unauthorized");
  return listTableDetail(s.establishmentId, day, label);
}

/** O próprio estabelecimento liga/desliga o Módulo do Garçom (botão de entrega)
 *  nas Configurações. Só altera a flag do bar da sessão. */
export async function setWaiterModuleAction(
  enabled: boolean,
): Promise<{ ok: boolean; enabled?: boolean }> {
  const s = await requireEst();
  if (typeof enabled !== "boolean") return { ok: false };
  try {
    const on = await setWaiterModuleEnabled(s.establishmentId!, enabled);
    revalidatePath("/painel");
    return { ok: true, enabled: on };
  } catch {
    return { ok: false };
  }
}

/** Chamados de ajuda ("chamar garçom") pendentes do estabelecimento — banner do painel. */
export async function listPendingCallsAction() {
  const s = await requireEst();
  return listPendingCalls(s.establishmentId!);
}

/** Marca um chamado como atendido pelo usuário da sessão. */
export async function handleCallAction(id: string): Promise<{ ok: boolean }> {
  const s = await requireEst();
  return handleCall(id, s.sub ?? null, s.establishmentId!);
}

export async function refreshOrdersAction(period?: OrdersPeriod): Promise<Order[]> {
  const s = await requireEst();
  const est = await prisma.establishment.findUnique({
    where: { id: s.establishmentId! },
    select: { dayStartHour: true },
  });
  const p = period ?? { kind: "hoje" };
  const range = periodRange(p, est?.dayStartHour ?? 0, Date.now());
  let rows = await listPanelOrders(s.establishmentId!, range);
  // Auto-reconciliação (só na visão viva "hoje"): confirma pagamentos que já
  // caíram no Mercado Pago mas não foram marcados como pagos — cliente não
  // voltou ao app / webhook ausente ou que não cobre cartão. Idempotente; usa o
  // token do próprio estabelecimento. Teto de 25 (mais recentes) por atualização.
  if (p.kind === "hoje") {
    const awaiting = rows
      // Conta dividida não tem `payment` (só splitShares) — também reconcilia.
      .filter(needsReconcile)
      .slice(0, 25);
    if (awaiting.length) {
      await Promise.all(awaiting.map((o) => reconcileOrder(o.id).catch(() => {})));
      rows = await listPanelOrders(s.establishmentId!, range);
    }
  }
  return rows.map(toPanelOrder);
}

/** Verifica se a conta MP conectada consegue gerar QR Pix e grava o status.
 *  Chamado no connect do MP e pelo botão "Verificar Pix" no painel. */
export async function checkPixReadyAction(): Promise<{
  ready: boolean;
  reason: string;
  connected: boolean;
}> {
  const s = await requireEst();
  const est = await prisma.establishment.findUnique({ where: { id: s.establishmentId! } });
  if (!est) return { ready: false, reason: "error", connected: false };
  const res = await probePixReady(est);
  await prisma.establishment.update({
    where: { id: est.id },
    // not-connected → null (não avisa; usa a conta da plataforma).
    data: { mpPixReady: res.reason === "not-connected" ? null : res.ready },
  });
  revalidatePath("/painel");
  return { ready: res.ready, reason: res.reason, connected: Boolean(est.mpAccessToken) };
}

/** Salva o gateway escolhido POR MÉTODO (Pix/Crédito/Débito/Apple Pay/Google Pay
 *  + débito na carteira) — regra em lib/db/payment-routing (mesma do app).
 *  Retorna os valores efetivos. */
export async function savePaymentRoutingAction(
  routing: Partial<Routing>,
): Promise<{ ok: boolean; error?: string; routing: Record<RouteKey, SelectableGateway | ""> }> {
  const s = await requireEst();
  const eff = await savePaymentRouting(s.establishmentId!, routing);
  // Sem revalidatePath aqui de propósito: o cliente já reflete o valor efetivo
  // pelo retorno desta action. Revalidar forçaria um re-render do servidor que
  // "pisca" a seleção (volta pro valor antigo e depois pro novo).
  return { ok: true, routing: eff };
}

/** Cria o recebedor Pagar.me do estabelecimento (dados bancários + KYC) e o vincula. */
export async function createPagarmeRecipientAction(
  input: PagarmeRecipientForm,
): Promise<{ ok: boolean; error?: string; status?: string }> {
  const s = await requireEst();
  const parsed = pagarmeRecipientSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  try {
    const r = await createPagarmeRecipient(parsed.data);
    await prisma.establishment.update({
      where: { id: s.establishmentId! },
      data: { pagarmeRecipientId: r.id, pagarmeRecipientStatus: r.status },
    });
    revalidatePath("/painel");
    return { ok: true, status: r.status };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "error" };
  }
}

/** Cadastra o bar na Tuna (sub-merchant p/ split). Lógica compartilhada com o app. */
export async function registerTunaMerchantAction(
  form: TunaMerchantFormInput,
): Promise<{ ok: boolean; error?: string }> {
  const s = await requireEst();
  const r = await registerEstablishmentInTuna(s.establishmentId!, form);
  if (r.ok) revalidatePath("/painel");
  return r;
}

/** Gera o link/QR do webapp hospedado do Pagar.me pra o dono completar conta
 *  bancária + identidade (prova de vida) — esses dados não passam pela gente. */
export async function generatePagarmeKycLinkAction(): Promise<{
  ok: boolean;
  url?: string;
  base64?: string;
  error?: string;
}> {
  const s = await requireEst();
  const est = await prisma.establishment.findUnique({
    where: { id: s.establishmentId! },
    select: { pagarmeRecipientId: true },
  });
  if (!est?.pagarmeRecipientId) return { ok: false, error: "no-recipient" };
  try {
    const link = await getPagarmeKycLink(est.pagarmeRecipientId);
    // Só fica pronto quando o recebedor chega em `affiliation`.
    if (!link.url && !link.base64) return { ok: false, error: "not-ready" };
    return { ok: true, url: link.url, base64: link.base64 };
  } catch (e) {
    console.error("[pagarme kyc_link]", est.pagarmeRecipientId, e instanceof PagarmeError ? pagarmeErrorSummary(e) : e);
    // 401/403 = o Pagar.me RECUSOU a operação (restrição de IP/permissão) — não
    // é "ainda preparando". Como a Vercel tem IP dinâmico, o link tem que ser
    // gerado pelo painel do Pagar.me (Recebedores) ou pelo e-mail do recebedor.
    if (e instanceof PagarmeError && (e.status === 401 || e.status === 403)) {
      return { ok: false, error: "blocked" };
    }
    return { ok: false, error: "not-ready" };
  }
}

/** Cria a subconta Asaas do estabelecimento (self-serve, split via wallet). Usa
 *  o CPF/CNPJ informado + os dados do Perfil. Libera o Pix por Asaas na matriz. */
export async function connectAsaasAction(
  cpfCnpj: string,
): Promise<{ ok: boolean; error?: string }> {
  const s = await requireEst();
  const doc = (cpfCnpj ?? "").replace(/\D/g, "");
  if (doc.length !== 11 && doc.length !== 14) return { ok: false, error: "cpf" };
  const est = await prisma.establishment.findUnique({ where: { id: s.establishmentId! } });
  if (!est) return { ok: false, error: "error" };
  try {
    const { accountId, walletId } = await createSubaccount({ ...est, ownerCpfCnpj: doc });
    await prisma.establishment.update({
      where: { id: est.id },
      data: { ownerCpfCnpj: doc, asaasAccountId: accountId, asaasWalletId: walletId },
    });
    revalidatePath("/painel");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "error" };
  }
}

/** Status recente das comandas de impressão (para o card no painel). */
export async function refreshPrintJobsAction(): Promise<PanelPrintJob[]> {
  const s = await requireEst();
  const rows = await listPanelPrintJobs(s.establishmentId!);
  return rows.map(toPanelPrintJob);
}

/** Assinatura para o navegador enviar a foto de um item direto pra Cloudinary.
 *  Retorna null se as chaves do Cloudinary não estiverem configuradas. */
export async function signItemPhotoUploadAction(): Promise<SignedUpload | null> {
  const s = await requireEst();
  if (!cloudinaryConfigured()) return null;
  const timestamp = Math.floor(Date.now() / 1000);
  return signUpload(`jurandir/menu/${s.establishmentId}`, timestamp);
}

/** Assinatura para o navegador enviar a capa (cover) ou a logo do estabelecimento
 *  direto pra Cloudinary. Retorna null se o Cloudinary não estiver configurado. */
export async function signEstablishmentImageUploadAction(
  kind: "cover" | "logo",
): Promise<SignedUpload | null> {
  const s = await requireEst();
  if (!cloudinaryConfigured()) return null;
  const timestamp = Math.floor(Date.now() / 1000);
  const dir = kind === "logo" ? "logos" : "covers";
  return signUpload(`jurandir/${dir}/${s.establishmentId}`, timestamp);
}

/** Salva a URL (Cloudinary) da capa ou da logo no estabelecimento da sessão. */
export async function saveEstablishmentImageAction(
  kind: "cover" | "logo",
  url: string,
): Promise<{ ok: boolean }> {
  const s = await requireEst();
  if (typeof url !== "string" || !url.startsWith("https://")) return { ok: false };
  await prisma.establishment.update({
    where: { id: s.establishmentId! },
    data: kind === "logo" ? { logoImg: url } : { coverImg: url },
  });
  revalidatePath("/painel");
  return { ok: true };
}

export async function deliverOrderAction(dbOrderId: string): Promise<void> {
  const s = await requireEst();
  const o = await prisma.order.findUnique({ where: { id: dbOrderId }, select: { establishmentId: true } });
  if (!o || o.establishmentId !== s.establishmentId) throw new Error("forbidden");
  await deliverOrder(dbOrderId);
  revalidatePath("/painel");
}

/** Reimprime a comanda de um pedido (botão "Imprimir" no painel). Enfileira um
 *  job novo; o agente local o envia à impressora. */
export async function printOrderAction(dbOrderId: string): Promise<{ ok: boolean }> {
  const s = await requireEst();
  const ok = await enqueueOrderReprint(dbOrderId, s.establishmentId!);
  return { ok };
}

/** Salva o IP e liga/desliga a impressão automática do estabelecimento. */
export async function savePrinterConfigAction(
  printerIp: string,
  printEnabled: boolean,
): Promise<{ ok: boolean }> {
  const s = await requireEst();
  await prisma.establishment.update({
    where: { id: s.establishmentId! },
    data: { printerIp: printerIp.trim() || null, printEnabled },
  });
  revalidatePath("/painel");
  return { ok: true };
}

/** Enfileira uma comanda de teste numa impressora (ou na padrão/primeira).
 *  `hasToken` indica se o agente já pode puxá-la. */
export async function testPrintAction(
  printerId?: string,
): Promise<{ ok: boolean; hasToken: boolean }> {
  const s = await requireEst();
  const est = await prisma.establishment.findUnique({
    where: { id: s.establishmentId! },
    select: { printAgentToken: true },
  });
  await enqueueTestJob(s.establishmentId!, printerId);
  return { ok: true, hasToken: Boolean(est?.printAgentToken) };
}

// ---- Impressoras (CRUD) — cada estação (Bar, Cozinha…) é uma impressora ------

function cleanPrinterInput(input: PrinterInput) {
  const fullOrder = Boolean(input?.fullOrder);
  return {
    name: String(input?.name ?? "").trim().slice(0, 60),
    connection: input?.connection === "NETWORK" ? "NETWORK" : "USB",
    target: String(input?.target ?? "").trim().slice(0, 200),
    port: Number(input?.port) || 9100,
    // Balcão (pedido completo) não roteia por categoria nem é o "padrão".
    categories: fullOrder
      ? []
      : Array.isArray(input?.categories)
        ? [...new Set(input.categories.filter((c) => typeof c === "string" && c))].slice(0, 50)
        : [],
    isDefault: fullOrder ? false : Boolean(input?.isDefault),
    fullOrder,
    active: input?.active !== false,
  };
}

/** Impressoras do estabelecimento + categorias do cardápio (pro roteamento). */
export async function listPrintersAction(): Promise<{
  printers: PanelPrinter[];
  categories: string[];
}> {
  const s = await requireEst();
  const [printers, cats] = await Promise.all([
    prisma.printer.findMany({
      where: { establishmentId: s.establishmentId! },
      orderBy: { createdAt: "asc" },
    }),
    prisma.menuItem.findMany({
      where: { establishmentId: s.establishmentId!, active: true },
      select: { category: true },
      distinct: ["category"],
      orderBy: { category: "asc" },
    }),
  ]);
  return {
    printers: printers.map((p) => ({
      id: p.id,
      name: p.name,
      connection: p.connection,
      target: p.target,
      port: p.port,
      categories: p.categories,
      isDefault: p.isDefault,
      fullOrder: p.fullOrder,
      active: p.active,
    })),
    // Alimentos + Bebidas sempre aparecem; junta com o que o cardápio já usa
    // (dedup) pra nenhum item ficar sem impressora.
    categories: [...new Set([...PRINT_CATEGORIES, ...cats.map((c) => c.category)])],
  };
}

export async function createPrinterAction(input: PrinterInput): Promise<{ ok: boolean }> {
  const s = await requireEst();
  const data = cleanPrinterInput(input);
  if (!data.name || !data.target) return { ok: false };
  const created = await prisma.printer.create({
    data: { ...data, establishmentId: s.establishmentId! },
  });
  // Só uma padrão por estabelecimento.
  if (data.isDefault) {
    await prisma.printer.updateMany({
      where: { establishmentId: s.establishmentId!, id: { not: created.id } },
      data: { isDefault: false },
    });
  }
  revalidatePath("/painel");
  return { ok: true };
}

export async function updatePrinterAction(
  id: string,
  input: PrinterInput,
): Promise<{ ok: boolean }> {
  const s = await requireEst();
  const existing = await prisma.printer.findFirst({
    where: { id, establishmentId: s.establishmentId! },
    select: { id: true },
  });
  if (!existing) return { ok: false };
  const data = cleanPrinterInput(input);
  if (!data.name || !data.target) return { ok: false };
  await prisma.printer.update({ where: { id }, data });
  if (data.isDefault) {
    await prisma.printer.updateMany({
      where: { establishmentId: s.establishmentId!, id: { not: id } },
      data: { isDefault: false },
    });
  }
  revalidatePath("/painel");
  return { ok: true };
}

export async function deletePrinterAction(id: string): Promise<{ ok: boolean }> {
  const s = await requireEst();
  const existing = await prisma.printer.findFirst({
    where: { id, establishmentId: s.establishmentId! },
    select: { id: true },
  });
  if (!existing) return { ok: false };
  await prisma.printer.delete({ where: { id } });
  revalidatePath("/painel");
  return { ok: true };
}

/** Gera (ou regenera) o token do agente de impressão. Devolvido uma única vez
 *  para exibir ao dono — depois fica só no servidor. */
export async function generatePrintTokenAction(): Promise<{ ok: boolean; token: string }> {
  const s = await requireEst();
  const token = "jpa_" + randomBytes(24).toString("hex");
  await prisma.establishment.update({
    where: { id: s.establishmentId! },
    data: { printAgentToken: token },
  });
  revalidatePath("/painel");
  return { ok: true, token };
}

/** URL de OAuth pro estabelecimento conectar o Mercado Pago DELE (marketplace).
 *  Depois de conectar, os pagamentos caem na conta dele e a plataforma retém a
 *  comissão via application_fee. O retorno volta pro /painel (state assinado). */
export async function getMpConnectUrlForMeAction(): Promise<{ ok: boolean; url?: string }> {
  const s = await requireEst();
  return { ok: true, url: getOAuthUrl(signState(s.establishmentId!, "painel")) };
}

/** URL do Connect pro estabelecimento autorizar a conta PagBank DELE (split). */
export async function getPagbankConnectUrlAction(): Promise<{ ok: boolean; url?: string }> {
  const s = await requireEst();
  await ensurePagbankMode(); // Connect do sandbox vs. produção depende do modo
  return { ok: true, url: getPagbankConnectUrl(signConnectState(s.establishmentId!)) };
}

/** Desvincula a conta PagBank (as cobranças PagBank voltam pra conta da plataforma). */
export async function disconnectPagbankAction(): Promise<{ ok: boolean }> {
  const s = await requireEst();
  await prisma.establishment.update({
    where: { id: s.establishmentId! },
    data: { pagbankAccountId: null },
  });
  revalidatePath("/painel");
  return { ok: true };
}

/** Desconecta a conta Mercado Pago do estabelecimento (volta ao modo conta-única). */
export async function disconnectMpAction(): Promise<{ ok: boolean }> {
  const s = await requireEst();
  await prisma.establishment.update({
    where: { id: s.establishmentId! },
    data: { mpAccessToken: null, mpRefreshToken: null, mpUserId: null, mpPublicKey: null },
  });
  revalidatePath("/painel");
  return { ok: true };
}

export async function upsertMenuItemAction(
  input: Omit<MenuItemUpsertInput, "establishmentId">,
): Promise<{ ok: boolean; error?: string; item?: import("@/lib/data/panel").MenuItem }> {
  const s = await requireEst();
  // If editing, verify the item belongs to the session establishment.
  if (input.id) {
    const item = await prisma.menuItem.findUnique({ where: { id: input.id }, select: { establishmentId: true } });
    if (!item || item.establishmentId !== s.establishmentId) return { ok: false, error: "forbidden" };
  }
  const parsed = menuItemUpsertSchema.safeParse({ ...input, establishmentId: s.establishmentId });
  if (!parsed.success) return { ok: false, error: "invalid" };
  let row;
  try {
    row = await upsertMenuItem(parsed.data);
  } catch (e) {
    if (e instanceof MenuCategoryError) return { ok: false, error: e.code };
    throw e;
  }
  if (!row) return { ok: false, error: "forbidden" };
  revalidatePath("/painel");
  return { ok: true, item: toPanelMenuItem(row) };
}

/** Organizar categorias (painel → Cardápio): salva a lista ordenada do bar e
 *  aplica as renomeações nos itens, cozinha e impressoras. Recusa remover
 *  categoria/subcategoria que ainda tem item (`categoryInUse` + quais). */
export async function saveMenuTaxonomyAction(
  taxonomy: unknown,
  renames: TaxonomyRenames,
): Promise<{ ok: boolean; error?: string; pairs?: string[]; taxonomy?: Taxonomy }> {
  const s = await requireEst();
  const safe: TaxonomyRenames = {
    categories: Array.isArray(renames?.categories) ? renames.categories.slice(0, 100) : [],
    subcategories: Array.isArray(renames?.subcategories) ? renames.subcategories.slice(0, 400) : [],
  };
  try {
    const saved = await saveMenuTaxonomy(s.establishmentId!, taxonomy, safe);
    revalidatePath("/painel");
    return { ok: true, taxonomy: saved };
  } catch (e) {
    if (e instanceof MenuCategoryError) return { ok: false, error: e.code, pairs: e.pairs };
    throw e;
  }
}

/** Mover em lote (painel → Cardápio): aplica categoria/subcategoria a vários itens. */
export async function moveMenuItemsAction(
  itemIds: string[],
  category: string,
  subcategory: string,
): Promise<{ ok: boolean; error?: string; moved?: number }> {
  const s = await requireEst();
  if (!Array.isArray(itemIds) || itemIds.length === 0 || itemIds.length > 1000) return { ok: false, error: "invalid" };
  try {
    const moved = await moveMenuItems(s.establishmentId!, itemIds.map(String), String(category), String(subcategory));
    revalidatePath("/painel");
    return { ok: true, moved };
  } catch (e) {
    if (e instanceof MenuCategoryError) return { ok: false, error: e.code };
    throw e;
  }
}

export async function deleteMenuItemAction(dbId: string): Promise<void> {
  const s = await requireEst();
  await deleteMenuItem(dbId, s.establishmentId!); // deleteMany scoped by establishmentId
  revalidatePath("/painel");
}

/** Ajuste de preço em massa. Com `dryRun` devolve só o preview (não grava);
 *  sem ele, aplica e revalida o painel. `establishmentId` vem SEMPRE da sessão. */
export async function bulkAdjustPricesAction(
  input: BulkPriceAdjustInput,
): Promise<{ ok: boolean; error?: string; changes?: ItemChange[]; applied?: boolean }> {
  const s = await requireEst();
  const parsed = bulkPriceAdjustSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const res = await bulkAdjustPrices(s.establishmentId!, parsed.data);
  if (res.applied) revalidatePath("/painel");
  return { ok: true, changes: res.changes, applied: res.applied };
}

export async function addQrSpotAction(
  label: string,
): Promise<{ ok: boolean; qr?: { id: string; label: string } }> {
  const s = await requireEst();
  const parsed = qrSpotCreateSchema.safeParse({ establishmentId: s.establishmentId, label });
  if (!parsed.success) return { ok: false };
  const exists = await prisma.qrSpot.findFirst({
    where: { establishmentId: s.establishmentId!, label: parsed.data.label },
  });
  if (exists) return { ok: false };
  const spot = await createQrSpot(s.establishmentId!, parsed.data.label);
  revalidatePath("/painel");
  return { ok: true, qr: { id: spot.id, label: spot.label } };
}

/** Cadastro de mesas/guarda-sóis em lote (máx. 200). O bar vem SEMPRE da
 *  sessão; repetidos/já cadastrados são pulados e contados em `skipped`.
 *  Devolve todos os pontos do bar pra lista do painel. */
export async function addQrSpotsBatchAction(labels: string[]): Promise<{
  ok: boolean;
  error?: string;
  created?: number;
  skipped?: number;
  qrs?: { id: string; label: string }[];
}> {
  const s = await requireEst();
  const valid = validateBatchLabels(labels);
  if (!valid) return { ok: false, error: "invalid" };
  const r = await createQrSpotsBatch(s.establishmentId!, valid);
  if (r.created > 0) revalidatePath("/painel");
  return {
    ok: true,
    created: r.created,
    skipped: r.skipped,
    qrs: r.spots.map((q) => ({ id: q.id, label: q.label })),
  };
}

export async function deleteQrSpotAction(dbId: string): Promise<void> {
  const s = await requireEst();
  await deleteQrSpot(dbId, s.establishmentId!); // scoped by establishmentId
  revalidatePath("/painel");
}

export async function saveProfileAction(
  input: ProfileSaveInput,
): Promise<{ ok: boolean; error?: string; dayStartHour?: number; dayStartSet?: boolean }> {
  const s = await requireEst();
  const parsed = profileSaveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const d = parsed.data;
  // weeklyHours é a fonte única; os derivados (texto, fronteira do dia) saem dele.
  const weekly = normalizeWeekly(d.weekly ?? []);
  const hoursStr = formatWeekly(weekly, { labels: DIAS_PT, and: "e", allClosed: "Fechado" });
  const dayStartHour = deriveDayStartHour(weekly);
  await prisma.establishment.update({
    where: { id: s.establishmentId! },
    data: {
      name: d.name,
      tagline: d.tagline || null,
      description: d.desc || null,
      address: d.address || null,
      weeklyHours: weekly as unknown as Prisma.InputJsonValue,
      hours: hoursStr || null,
      dayStartHour,
      dayStartSet: true,
      serviceFeePct: d.serviceFee,
      radiusM: (() => { const n = Number(d.radius); return d.radius && Number.isFinite(n) ? Math.round(n) : null; })(),
      phone: d.phone || null,
      email: d.email || null,
      website: d.website || null,
      whatsapp: d.whatsapp || null,
      instagram: d.instagram || null,
    },
  });
  revalidatePath("/painel");
  return { ok: true, dayStartHour, dayStartSet: true };
}

export async function changePasswordAction(
  current: string,
  next: string,
): Promise<{ ok: boolean; error?: string }> {
  const s = await requireEst();
  const parsed = passwordChangeSchema.safeParse({ current, next });
  if (!parsed.success) return { ok: false, error: "pwTooShort" };
  const user = await prisma.user.findUnique({ where: { id: s.sub } });
  if (!user || !(await verifyPassword(parsed.data.current, user.passwordHash))) {
    return { ok: false, error: "pwWrongCurrent" };
  }
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(parsed.data.next) } });
  // Senha nova derruba os assistentes de IA conectados (MCP).
  await revokeAllMcpConnections(s.establishmentId!);
  return { ok: true };
}

// ---- Módulo do Garçom (painel): marcar pronto, garçons (CRUD), timeline -----

/** Bar marca N unidades de um item como prontas (fila de "prontos" do garçom). */
export async function markItemReadyAction(orderItemId: string, qty: number): Promise<{ ok: boolean }> {
  const s = await requireEst();
  const r = await markItemReady(s.establishmentId!, orderItemId, qty);
  if (r.ok) revalidatePath("/painel");
  return { ok: r.ok };
}

/** Cria ou atualiza um garçom do estabelecimento da sessão. */
export async function upsertWaiterAction(
  input: Omit<WaiterUpsertInput, never>,
): Promise<{ ok: boolean; waiter?: { id: string; name: string; user: string } }> {
  const s = await requireEst();
  const w = await upsertWaiter(s.establishmentId!, input);
  if (!w) return { ok: false };
  revalidatePath("/painel");
  return { ok: true, waiter: w };
}

/** Remove um garçom, scoped por establishmentId. */
export async function deleteWaiterAction(id: string): Promise<void> {
  const s = await requireEst();
  await deleteWaiter(id, s.establishmentId!);
  revalidatePath("/painel");
}

/** Timeline de um pedido (realizado/pago/produção + pronto/retirado/entregue),
 *  mais antigo primeiro. Sintetiza os eventos de ciclo do Order/Payment (spec §9). */
export async function orderTimelineAction(orderId: string) {
  const s = await requireEst();
  return buildOrderTimeline(orderId, s.establishmentId!);
}

/** Horário da cozinha + categorias "da cozinha" (painel → Configurações).
 *  Normaliza no servidor; vazio = cozinha sempre aberta. */
export async function saveKitchenConfigAction(
  hours: unknown,
  categories: unknown,
): Promise<{ ok: boolean; config?: KitchenConfig; error?: string }> {
  const s = await requireEst();
  if (!Array.isArray(hours) || !Array.isArray(categories)) return { ok: false, error: "invalid" };
  const config = await saveKitchenConfig(s.establishmentId!, hours, categories);
  revalidatePath("/painel");
  return { ok: true, config };
}

/** Consumo mínimo por pedido (painel → Configurações): ligado/desligado, valor,
 *  modo (só avisar | bloquear) e texto do aviso. Normaliza no servidor. */
export async function saveMinOrderAction(
  raw: unknown,
): Promise<{ ok: boolean; settings?: MinOrderSettings }> {
  const s = await requireEst();
  const v = parseMinOrderSettings(raw);
  if (!v) return { ok: false };
  await prisma.establishment.update({
    where: { id: s.establishmentId! },
    data: {
      minOrderEnabled: v.enabled,
      minOrderAmount: v.amount,
      minOrderMode: v.mode,
      minOrderMessage: v.message,
    },
  });
  revalidatePath("/painel");
  return { ok: true, settings: v };
}

/** Personalização do display de mesa (QR) — painel → QR Codes → display.
 *  Normaliza no servidor (campos conhecidos, limites); vazio = padrão. */
export async function saveQrTentConfigAction(
  raw: unknown,
  printToken?: string,
): Promise<{ ok: boolean; config?: QrTentConfig }> {
  // Do app: link temporário de impressão; do painel: sessão do estabelecimento.
  const estId = printToken ? await verifyPrintToken(printToken) : (await requireEst()).establishmentId;
  if (!estId) return { ok: false };
  const config = normalizeQrTentConfig(raw);
  try {
    await prisma.establishment.update({
      where: { id: estId },
      data: { qrTent: config },
    });
    return { ok: true, config };
  } catch {
    return { ok: false };
  }
}

// ---- Nota fiscal (NFC-e) ------------------------------------------------

const onlyDigits = (x: string) => (x ?? "").replace(/\D/g, "");

/** Carrega a config fiscal + as últimas notas (pedidos pagos e o estado da nota
 *  de cada um). Segredos não voltam — só as flags hasFocusToken/hasCsc. */
export async function getFiscalDataAction(): Promise<{
  config: FiscalConfigForm;
  rows: FiscalNotaRow[];
}> {
  const s = await requireEst();
  const est = await prisma.establishment.findUnique({
    where: { id: s.establishmentId! },
    select: {
      fiscalMode: true,
      fiscalEnv: true,
      cnpj: true,
      ie: true,
      regimeTributario: true,
      nfceSerie: true,
      fiscalStreet: true,
      fiscalNumber: true,
      fiscalDistrict: true,
      fiscalCity: true,
      fiscalUf: true,
      fiscalZip: true,
      fiscalCscId: true,
      focusToken: true,
      fiscalCsc: true,
    },
  });
  const orders = await prisma.order.findMany({
    where: {
      establishmentId: s.establishmentId!,
      status: { in: ["IN_PRODUCTION", "DELIVERED"] },
    },
    orderBy: { createdAt: "desc" },
    take: 40,
    select: {
      id: true,
      code: true,
      total: true,
      createdAt: true,
      fiscalDocument: {
        select: { status: true, numero: true, chave: true, danfeUrl: true, rejeicao: true },
      },
    },
  });

  const config: FiscalConfigForm = {
    fiscalMode: est?.fiscalMode ?? "OFF",
    fiscalEnv: est?.fiscalEnv ?? "HOMOLOGACAO",
    cnpj: est?.cnpj ?? "",
    ie: est?.ie ?? "",
    regimeTributario: est?.regimeTributario ?? "",
    nfceSerie: est?.nfceSerie != null ? String(est.nfceSerie) : "",
    fiscalStreet: est?.fiscalStreet ?? "",
    fiscalNumber: est?.fiscalNumber ?? "",
    fiscalDistrict: est?.fiscalDistrict ?? "",
    fiscalCity: est?.fiscalCity ?? "",
    fiscalUf: est?.fiscalUf ?? "",
    fiscalZip: est?.fiscalZip ?? "",
    fiscalCscId: est?.fiscalCscId ?? "",
    focusToken: "",
    fiscalCsc: "",
    hasFocusToken: Boolean(est?.focusToken),
    hasCsc: Boolean(est?.fiscalCsc),
  };

  const rows: FiscalNotaRow[] = orders.map((o) => ({
    orderId: o.id,
    orderCode: o.code,
    total: Number(o.total),
    createdAt: o.createdAt.toISOString(),
    status: o.fiscalDocument?.status ?? null,
    numero: o.fiscalDocument?.numero ?? null,
    chave: o.fiscalDocument?.chave ?? null,
    danfeUrl: o.fiscalDocument?.danfeUrl ?? null,
    rejeicao: o.fiscalDocument?.rejeicao ?? null,
  }));

  return { config, rows };
}

/** Salva a config fiscal. Segredos só são gravados quando vêm preenchidos
 *  (vazio = mantém o atual). */
export async function saveFiscalConfigAction(
  input: FiscalConfigForm,
): Promise<{ ok: boolean; error?: string }> {
  const s = await requireEst();
  const mode = (["AUTO_ON_PRINT", "MANUAL", "OFF"] as const).includes(
    input.fiscalMode as "AUTO_ON_PRINT" | "MANUAL" | "OFF",
  )
    ? input.fiscalMode
    : "OFF";
  const env = input.fiscalEnv === "PRODUCAO" ? "PRODUCAO" : "HOMOLOGACAO";
  const serie = input.nfceSerie.trim()
    ? Math.max(1, parseInt(input.nfceSerie, 10) || 1)
    : null;

  const data: Prisma.EstablishmentUpdateInput = {
    fiscalMode: mode,
    fiscalEnv: env,
    cnpj: onlyDigits(input.cnpj) || null,
    ie: input.ie.trim() || null,
    regimeTributario: input.regimeTributario.trim() || null,
    nfceSerie: serie,
    fiscalStreet: input.fiscalStreet.trim() || null,
    fiscalNumber: input.fiscalNumber.trim() || null,
    fiscalDistrict: input.fiscalDistrict.trim() || null,
    fiscalCity: input.fiscalCity.trim() || null,
    fiscalUf: input.fiscalUf.trim().toUpperCase().slice(0, 2) || null,
    fiscalZip: onlyDigits(input.fiscalZip) || null,
    fiscalCscId: input.fiscalCscId.trim() || null,
  };
  if (input.focusToken.trim()) data.focusToken = input.focusToken.trim();
  if (input.fiscalCsc.trim()) data.fiscalCsc = input.fiscalCsc.trim();

  await prisma.establishment.update({ where: { id: s.establishmentId! }, data });
  revalidatePath("/painel");
  return { ok: true };
}

/** Emite (ou reemite) a nota de um pedido manualmente. Escopo garantido: o
 *  pedido precisa ser do estabelecimento da sessão. */
export async function emitFiscalManualAction(
  orderId: string,
): Promise<{ ok: boolean; status?: string; error?: string }> {
  const s = await requireEst();
  const order = await prisma.order.findFirst({
    where: { id: orderId, establishmentId: s.establishmentId! },
    select: { id: true },
  });
  if (!order) return { ok: false, error: "forbidden" };
  const r = await emitFiscalForOrder(orderId, { manual: true });
  revalidatePath("/painel");
  return r;
}
