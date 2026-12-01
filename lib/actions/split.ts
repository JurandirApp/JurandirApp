"use server";

// Conta dividida no site: ações públicas (sem sessão) da página da parte e do
// acompanhamento de quem abriu. As mesmas regras das rotas /api/public/split/*.

import { headers } from "next/headers";
import { z } from "zod";
import {
  editSplitShares,
  openShareCardSession,
  payShareByCode,
  refreshShareView,
  shareChargeStatus,
  type SharePayInput,
  type SharePayResult,
  type ShareSessionResult,
  type ShareView,
} from "@/lib/db/split";
import { clientInfoFromHeaders } from "@/lib/payments/tuna-fingerprint";
import { parseTunaCardExtras } from "@/lib/payments/tuna-card-input";
import { isValidCpf, onlyDigits } from "@/lib/app/card-form";
import type { SplitPlanError } from "@/lib/domain/split-plan";

const validCode = (code: unknown): string | null => {
  const c = typeof code === "string" ? code.trim().toUpperCase() : "";
  return /^[A-Z2-9]{6}$/.test(c) ? c : null;
};

/** Página da parte: dados públicos (reconcilia a cobrança aberta antes). */
export async function getShareAction(code: string): Promise<ShareView | null> {
  const c = validCode(code);
  if (!c) return null;
  try {
    return await refreshShareView(c);
  } catch {
    return null;
  }
}

/** Cartão da parte: sessão de tokenização da Tuna (o cartão vai direto do
 *  navegador pra Tuna). */
export async function shareCardSessionAction(code: string, method: "credit" | "debit"): Promise<ShareSessionResult | { ok: false; error: "unavailable" }> {
  const c = validCode(code);
  if (!c || (method !== "credit" && method !== "debit")) return { ok: false, error: "notFound" };
  try {
    return await openShareCardSession(c, method);
  } catch (e) {
    console.error("[split/session] falha:", e instanceof Error ? e.name : "erro");
    return { ok: false, error: "unavailable" };
  }
}

export type SharePayActionInput =
  | { method: "pix" }
  | { method: "credit" | "debit"; cardToken: string; cpf: string; tuna: unknown };

/** Paga a parte pelo site. Cartão exige CPF válido (antifraude da Tuna) e a
 *  sessão aberta por `shareCardSessionAction`. Nunca loga cartão/token/CPF. */
export async function payShareAction(code: string, input: SharePayActionInput): Promise<SharePayResult & { uncertain?: boolean }> {
  const c = validCode(code);
  if (!c) return { status: "failed", error: "notFound" };
  let payInput: SharePayInput;
  if (input?.method === "pix") {
    payInput = { method: "pix" };
  } else if (input?.method === "credit" || input?.method === "debit") {
    const doc = typeof input.cpf === "string" ? onlyDigits(input.cpf) : "";
    const tuna = parseTunaCardExtras(input.tuna);
    if (typeof input.cardToken !== "string" || !input.cardToken || !isValidCpf(doc) || !tuna) return { status: "failed" };
    let client;
    try {
      client = clientInfoFromHeaders(await headers(), "WEBSITE");
    } catch {
      client = undefined;
    }
    payInput = {
      method: input.method,
      cardToken: input.cardToken,
      customerDocument: doc,
      tuna,
      ...(client ? { client } : {}),
    };
  } else {
    return { status: "failed" };
  }
  try {
    return await payShareByCode(c, payInput);
  } catch {
    // Pode ter cobrado → incerto, nunca "recusado" (a página acompanha).
    return { status: "pending", uncertain: true };
  }
}

/** Desfecho da cobrança da parte (depois do 3DS). Só consulta. */
export async function shareCardStatusAction(code: string): Promise<{ status: "paid" | "pending" | "failed" }> {
  const c = validCode(code);
  if (!c) return { status: "pending" };
  try {
    return { status: await shareChargeStatus(c) };
  } catch {
    return { status: "pending" };
  }
}

const editSchema = z
  .array(
    z.object({
      label: z.string().trim().max(30).optional(),
      amount: z.number().positive().optional(),
      items: z.array(z.object({ itemIndex: z.number().int().min(0), units: z.number().int().positive() })).max(100).optional(),
    }),
  )
  .min(2)
  .max(8);

/** Quem abriu muda os valores/itens (só com o token dele, antes de qualquer pagamento). */
export async function editSplitAction(
  orderId: string,
  ownerToken: string,
  shares: unknown,
): Promise<{ ok: true } | { ok: false; error: "invalid" | "forbidden" | "started" | SplitPlanError }> {
  const parsed = editSchema.safeParse(shares);
  if (typeof orderId !== "string" || !orderId || typeof ownerToken !== "string" || !ownerToken || ownerToken.length > 200 || !parsed.success) {
    return { ok: false, error: "invalid" };
  }
  try {
    return await editSplitShares(orderId, ownerToken, parsed.data);
  } catch {
    return { ok: false, error: "invalid" };
  }
}
