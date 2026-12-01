"use server";

import { getSession } from "@/lib/auth/session";
import { loadInvoiceReport, setInvoiceIssued } from "@/lib/db/invoice-report";
import type { InvoiceReport } from "@/lib/domain/invoice-report";

async function requireEst(): Promise<string> {
  const s = await getSession();
  if (s?.role !== "ESTABLISHMENT" || !s.establishmentId) throw new Error("unauthorized");
  return s.establishmentId;
}

/** Relatório para nota fiscal do bar logado ("YYYY-MM-DD", inclusive). */
export async function invoiceReportAction(
  from: string,
  to: string,
): Promise<{ ok: true; report: InvoiceReport } | { ok: false; error: string }> {
  const estId = await requireEst();
  try {
    return { ok: true, report: await loadInvoiceReport(estId, from, to) };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message === "invalid_range" ? "invalid_range" : "failed" };
  }
}

/** Marca/desmarca "nota emitida" nos pedidos (só os do bar logado). */
export async function markInvoiceIssuedAction(
  orderIds: string[],
  issued: boolean,
): Promise<{ ok: boolean; count: number }> {
  const estId = await requireEst();
  if (!Array.isArray(orderIds) || typeof issued !== "boolean") return { ok: false, count: 0 };
  try {
    return { ok: true, count: await setInvoiceIssued(estId, orderIds, issued) };
  } catch {
    return { ok: false, count: 0 };
  }
}
