"use server";

import { revokeAllMcpConnections } from "@/lib/mcp/oauth";
import { cityForSave } from "@/lib/geo/br-city";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db/prisma";
import { getSession } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import {
  establishmentUpsertSchema,
  type EstablishmentUpsertInput,
} from "@/lib/validation";
import { randomBytes } from "crypto";
import { createSubaccount } from "@/lib/payments/asaas";
import { getOAuthUrl, signState } from "@/lib/payments/mercadopago";
import { enqueueTestJob } from "@/lib/db/print";
import { cloudinaryConfigured, signUpload, type SignedUpload } from "@/lib/cloudinary";
import {
  getPagbankMode,
  setPagbankMode,
  getPagarmeMode,
  setPagarmeMode,
  setPagbankDebitEnabled,
  setTunaMode,
  setTunaCardsEnabled,
  getTunaMode,
  getTunaCardsEnabled,
} from "@/lib/db/settings";
import { bustPagbankModeCache } from "@/lib/payments/pagbank";
import { bustPagarmeModeCache, getPagarmeRecipient, PagarmeError } from "@/lib/payments/pagarme";
import { bustTunaModeCache } from "@/lib/payments/tuna";
import { rerouteUnreadyTunaBars } from "@/lib/db/tuna";
import type { PaymentEnv } from "@prisma/client";
import { periodRange } from "@/lib/domain/period";
import { listDebitPayout } from "@/lib/db/admin";

function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

async function assertAdmin() {
  const s = await getSession();
  if (s?.role !== "ADMIN") throw new Error("unauthorized");
}

export async function updateFeeAction(id: string, pct: number): Promise<void> {
  await assertAdmin();
  const clamped = Math.min(100, Math.max(0, Math.round(pct)));
  await prisma.establishment.update({
    where: { id },
    data: { platformFeePct: clamped },
  });
  revalidatePath("/admin");
}

export async function createEstablishmentAction(
  input: EstablishmentUpsertInput,
): Promise<{ ok: boolean; error?: string }> {
  await assertAdmin();
  const data = establishmentUpsertSchema.parse(input);
  if (!data.password || data.password.length < 6)
    return { ok: false, error: "passwordRequired" };
  const cityR = cityForSave(data.city, data.state);
  if (!cityR.ok) return { ok: false, error: cityR.error };
  const existing = await prisma.user.findUnique({ where: { email: data.user.toLowerCase() } });
  if (existing) return { ok: false, error: "emailTaken" };

  const est = await prisma.establishment.create({
    data: {
      slug: `${slugify(data.name)}-${Date.now().toString(36)}`,
      name: data.name,
      owner: data.owner,
      type: data.type,
      city: cityR.city,
      neighborhood: data.neighborhood || null,
      posto: data.posto || null,
      radiusM: data.radiusM ? Number(data.radiusM) : null,
      plan: data.plan,
      platformFeePct: data.platformFeePct,
      serviceFeePct: 0, // modelo comissão: sem taxa de serviço somada ao cliente
      phone: data.phone || null,
      email: data.email || null,
      website: data.website || null,
      whatsapp: data.whatsapp || null,
      instagram: data.instagram || null,
      logoImg: data.logoImg || null,
      // Mercado Pago é o gateway fixo — já nasce pronto pra cobrar de verdade.
      paymentProvider: "MERCADO_PAGO",
      paymentOnboarded: true,
      waiterModuleEnabled: data.waiterModuleEnabled ?? false,
    },
  });
  await prisma.user.create({
    data: {
      email: data.user.toLowerCase(),
      passwordHash: await hashPassword(data.password),
      name: data.name,
      role: "ESTABLISHMENT",
      establishmentId: est.id,
    },
  });
  revalidatePath("/admin");
  return { ok: true };
}

/** Assinatura para o admin enviar a logo do estabelecimento direto pro Cloudinary.
 *  Retorna null se as chaves do Cloudinary não estiverem configuradas. */
export async function signEstablishmentLogoUploadAction(): Promise<SignedUpload | null> {
  await assertAdmin();
  if (!cloudinaryConfigured()) return null;
  const timestamp = Math.floor(Date.now() / 1000);
  return signUpload("jurandir/logos", timestamp);
}

export async function updateEstablishmentAction(
  input: EstablishmentUpsertInput,
): Promise<{ ok: boolean; error?: string }> {
  await assertAdmin();
  const data = establishmentUpsertSchema.parse(input);
  if (!data.id) return { ok: false, error: "missingId" };
  const cityR = cityForSave(data.city, data.state);
  if (!cityR.ok) return { ok: false, error: cityR.error };
  await prisma.establishment.update({
    where: { id: data.id },
    data: {
      name: data.name,
      owner: data.owner,
      type: data.type,
      city: cityR.city,
      neighborhood: data.neighborhood || null,
      posto: data.posto || null,
      radiusM: data.radiusM ? Number(data.radiusM) : null,
      plan: data.plan,
      platformFeePct: data.platformFeePct,
      phone: data.phone || null,
      email: data.email || null,
      website: data.website || null,
      whatsapp: data.whatsapp || null,
      instagram: data.instagram || null,
      logoImg: data.logoImg || null,
      waiterModuleEnabled: data.waiterModuleEnabled ?? false,
    },
  });
  // Update the login's email; only rehash the password if a new one was provided.
  const est = await prisma.establishment.findUnique({
    where: { id: data.id },
    include: { users: { where: { role: "ESTABLISHMENT" }, take: 1 } },
  });
  const user = est?.users[0];
  if (user) {
    await prisma.user.update({
      where: { id: user.id },
      data: {
        email: data.user.toLowerCase(),
        name: data.name,
        ...(data.password && data.password.length >= 6
          ? { passwordHash: await hashPassword(data.password) }
          : {}),
      },
    });
    // Admin redefiniu a senha do bar → derruba os assistentes de IA conectados.
    if (data.password && data.password.length >= 6) await revokeAllMcpConnections(data.id);
  }
  revalidatePath("/admin");
  return { ok: true };
}

export async function deleteEstablishmentAction(id: string): Promise<void> {
  await assertAdmin();
  await prisma.establishment.delete({ where: { id } }); // cascades users/menu/orders/stats
  revalidatePath("/admin");
}

/** Vincula a um bar um recebedor criado À MÃO no painel do Pagar.me (alternativa
 *  ao formulário + prova de vida pelo nosso painel). Só ADMIN: o código decide
 *  pra quem vai o dinheiro do bar. Confere no Pagar.me antes de gravar e recusa
 *  o recebedor da plataforma e um já vinculado a outro bar. */
export async function linkPagarmeRecipientAction(
  estId: string,
  recipientId: string,
): Promise<
  | { ok: true; name: string; status: string }
  | { ok: false; error: "format" | "platform" | "in-use" | "notfound" | "not-found" | "gateway"; other?: string }
> {
  await assertAdmin();
  const id = (recipientId ?? "").trim();
  if (!/^re_[a-z0-9]{10,40}$/i.test(id)) return { ok: false, error: "format" };
  const platformIds = [
    process.env.PAGARME_PLATFORM_RECIPIENT_ID,
    process.env.PAGARME_PLATFORM_RECIPIENT_ID_TEST,
  ].map((v) => v?.trim());
  if (platformIds.includes(id)) return { ok: false, error: "platform" };

  const est = await prisma.establishment.findUnique({ where: { id: estId }, select: { id: true } });
  if (!est) return { ok: false, error: "notfound" };
  const other = await prisma.establishment.findFirst({
    where: { pagarmeRecipientId: id, id: { not: estId } },
    select: { id: true, name: true },
  });
  if (other) return { ok: false, error: "in-use", other: other.name };

  let recipient: { name: string; status: string };
  try {
    recipient = await getPagarmeRecipient(id);
  } catch (e) {
    if (e instanceof PagarmeError && e.status === 404) return { ok: false, error: "not-found" };
    return { ok: false, error: "gateway" };
  }
  await prisma.establishment.update({
    where: { id: estId },
    data: { pagarmeRecipientId: id, pagarmeRecipientStatus: recipient.status },
  });
  revalidatePath("/admin");
  return { ok: true, name: recipient.name, status: recipient.status };
}

/** Cria a subconta Asaas do estabelecimento e marca pagamentos como ativos. */
export async function connectAsaasAction(
  estId: string,
): Promise<{ ok: boolean; error?: string }> {
  await assertAdmin();
  const est = await prisma.establishment.findUnique({ where: { id: estId } });
  if (!est) return { ok: false, error: "notfound" };
  if (!est.ownerCpfCnpj) return { ok: false, error: "cpf" };
  try {
    const { accountId, walletId } = await createSubaccount(est);
    await prisma.establishment.update({
      where: { id: estId },
      data: {
        paymentProvider: "ASAAS",
        asaasAccountId: accountId,
        asaasWalletId: walletId,
        paymentOnboarded: true,
      },
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch {
    return { ok: false, error: "gateway" };
  }
}

/** Devolve a URL de autorização OAuth do Mercado Pago (marketplace connect). */
export async function getMpConnectUrlAction(
  estId: string,
): Promise<{ ok: boolean; url?: string }> {
  await assertAdmin();
  const est = await prisma.establishment.findUnique({
    where: { id: estId },
    select: { id: true },
  });
  if (!est) return { ok: false };
  return { ok: true, url: getOAuthUrl(signState(est.id)) };
}

export async function setPrinterConfigAction(
  estId: string,
  printerIp: string,
  printEnabled: boolean,
): Promise<{ ok: boolean }> {
  await assertAdmin();
  await prisma.establishment.update({
    where: { id: estId },
    data: { printerIp: printerIp.trim() || null, printEnabled },
  });
  revalidatePath("/admin");
  return { ok: true };
}

export async function regeneratePrintTokenAction(
  estId: string,
): Promise<{ ok: boolean; token?: string }> {
  await assertAdmin();
  const token = "jpa_" + randomBytes(24).toString("hex");
  await prisma.establishment.update({ where: { id: estId }, data: { printAgentToken: token } });
  revalidatePath("/admin");
  return { ok: true, token };
}

export async function testPrintAction(estId: string): Promise<{ ok: boolean; error?: string }> {
  await assertAdmin();
  const est = await prisma.establishment.findUnique({
    where: { id: estId },
    select: { printAgentToken: true },
  });
  if (!est?.printAgentToken) return { ok: false, error: "noToken" };
  await enqueueTestJob(estId);
  return { ok: true };
}

// ---- Ambiente teste/produção por gateway (GLOBAL da plataforma) ------------
// Os tokens/chaves ficam no .env/Vercel (produção = nome sem sufixo, teste =
// `_TEST`); aqui o admin só escolhe qual usar. Separado por gateway: virar o
// PagBank pra teste NÃO pode arrastar a Pagar.me (que está no ar) junto.

const safeEnv = (mode: PaymentEnv): PaymentEnv => (mode === "PRODUCTION" ? "PRODUCTION" : "TEST");

export async function getPagbankModeAction(): Promise<PaymentEnv> {
  await assertAdmin();
  return getPagbankMode();
}

export async function setPagbankModeAction(
  mode: PaymentEnv,
): Promise<{ ok: boolean; mode: PaymentEnv }> {
  await assertAdmin();
  const safe = safeEnv(mode);
  await setPagbankMode(safe);
  bustPagbankModeCache(); // o provider relê o modo na próxima cobrança
  revalidatePath("/admin");
  return { ok: true, mode: safe };
}

/** Chave GLOBAL do débito PagBank (3DS). Desligada até o app novo estar nas lojas. */
export async function setPagbankDebitEnabledAction(
  on: boolean,
): Promise<{ ok: boolean; enabled: boolean }> {
  await assertAdmin();
  const enabled = on === true;
  await setPagbankDebitEnabled(enabled);
  revalidatePath("/admin");
  return { ok: true, enabled };
}

export async function getPagarmeModeAction(): Promise<PaymentEnv> {
  await assertAdmin();
  return getPagarmeMode();
}

export async function setPagarmeModeAction(
  mode: PaymentEnv,
): Promise<{ ok: boolean; mode: PaymentEnv }> {
  await assertAdmin();
  const safe = safeEnv(mode);
  await setPagarmeMode(safe);
  bustPagarmeModeCache();
  revalidatePath("/admin");
  return { ok: true, mode: safe };
}

/** Devolve pro gateway padrão os métodos na Tuna de bares que não ficam prontos
 *  com o estado novo. Falha aqui não desfaz a troca já gravada (a guarda da
 *  cobrança recusa o bar não pronto de qualquer jeito): loga e devolve
 *  undefined. `null` = lê o valor atual do BANCO (nunca o cache do provider). */
async function rerouteTunaSafely(
  mode: PaymentEnv | null,
  cardsEnabled: boolean | null,
): Promise<number | undefined> {
  try {
    return await rerouteUnreadyTunaBars(
      mode ?? (await getTunaMode()),
      cardsEnabled ?? (await getTunaCardsEnabled()),
    );
  } catch (e) {
    console.error("[tuna/reroute] falha", e instanceof Error ? e.name : "erro");
    return undefined;
  }
}

export async function setTunaModeAction(
  mode: PaymentEnv,
): Promise<{ ok: boolean; mode: PaymentEnv; rerouted?: number }> {
  await assertAdmin();
  const safe = safeEnv(mode);
  await setTunaMode(safe);
  bustTunaModeCache(); // o provider relê o modo na próxima cobrança
  // Cadastro do bar é por ambiente: quem não está pronto no modo novo sai da Tuna.
  const rerouted = await rerouteTunaSafely(safe, null);
  revalidatePath("/admin");
  return { ok: true, mode: safe, ...(rerouted !== undefined ? { rerouted } : {}) };
}

/** Chave GLOBAL dos cartões e carteiras pela Tuna (crédito, débito, Apple Pay,
 *  Google Pay). Desligada até o app e o site com a tokenização da Tuna estarem
 *  publicados; desligada, a Tuna só serve Pix — e os bares com cartão/carteira
 *  na Tuna voltam pro gateway padrão nesses métodos. */
export async function setTunaCardsEnabledAction(
  on: boolean,
): Promise<{ ok: boolean; enabled: boolean; rerouted?: number }> {
  await assertAdmin();
  const enabled = on === true;
  await setTunaCardsEnabled(enabled);
  const rerouted = await rerouteTunaSafely(null, enabled); // modo lido do banco
  revalidatePath("/admin");
  return { ok: true, enabled, ...(rerouted !== undefined ? { rerouted } : {}) };
}

export type DebitPayoutPeriod = "hoje" | "7d" | "30d" | "tudo";

/** Relatório read-only: débito Pagar.me pago a repassar (Pix) por bar. */
export async function listDebitPayoutAction(period: DebitPayoutPeriod) {
  await assertAdmin();
  const DAY = 24 * 60 * 60 * 1000;
  const now = Date.now();
  let from: Date;
  let to: Date;
  if (period === "tudo") {
    from = new Date(0);
    to = new Date(now + DAY);
  } else if (period === "hoje") {
    ({ from, to } = periodRange({ kind: "hoje" }, 0, now));
  } else {
    const r = periodRange({ kind: "d7" }, 0, now);
    to = r.to;
    from = period === "7d" ? r.from : new Date(r.from.getTime() - 23 * DAY);
  }
  return listDebitPayout(from, to);
}
