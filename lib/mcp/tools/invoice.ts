import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { loadInvoiceReport, setInvoiceIssued } from "@/lib/db/invoice-report";
import { findEstOrder } from "@/lib/db/mcp-ops";
import { emitFiscalForOrder } from "@/lib/db/fiscal";
import { prisma } from "@/lib/db/prisma";
import { signReportToken } from "@/lib/auth/report-link";
import { McpUserError, type McpCtx } from "../context";
import { mcpBaseUrl } from "../oauth";
import { guard, text } from "../result";
import { brl } from "./menu";

const YMD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use AAAA-MM-DD");
const brDate = (ymd: string) => ymd.split("-").reverse().join("/");
/** Documento fiscal que ainda vale (o emissor só refaz depois de erro/rejeição). */
const isLiveDoc = (s: string) => s !== "ERROR" && s !== "REJECTED";
const DOC_LABEL: Record<string, string> = {
  PROCESSING: "em processamento",
  AUTHORIZED: "autorizada",
  CANCELED: "cancelada",
  ERROR: "com erro",
  REJECTED: "rejeitada",
};

export function registerInvoiceTools(server: McpServer, ctx: McpCtx) {
  const est = ctx.establishmentId;

  server.registerTool(
    "nf_relatorio",
    {
      title: "Relatório para nota fiscal",
      description:
        "Resumo das vendas pagas de um período (até 93 dias) para o contador emitir as notas, com links de planilha (CSV) e versão para imprimir/PDF. Links valem 30 minutos.",
      inputSchema: { de: YMD.describe("Data inicial AAAA-MM-DD"), ate: YMD.describe("Data final AAAA-MM-DD") },
      annotations: { readOnlyHint: true },
    },
    ({ de, ate }) =>
      guard(async () => {
        let report;
        try {
          report = await loadInvoiceReport(est, de, ate);
        } catch (e) {
          if (e instanceof Error && e.message === "invalid_range") {
            throw new McpUserError("Período inválido: a data inicial deve vir antes da final e o período ter no máximo 93 dias.");
          }
          throw e;
        }
        const s = report.summary;
        const t = encodeURIComponent(await signReportToken(est, ctx.connectionId, de, ate));
        const base = mcpBaseUrl();
        const period = de === ate ? brDate(de) : `${brDate(de)} a ${brDate(ate)}`;
        const noNcm = s.byProduct.filter((p) => !p.fiscal?.ncm).map((p) => p.name);
        const lines = [
          `Relatório para nota fiscal — ${period}`,
          `Pedidos pagos: ${s.orders} · Total: ${brl(s.total)} (itens ${brl(s.subtotal)}, taxa de serviço ${brl(s.serviceFee)})`,
          `Notas: ${s.issued} emitida(s), ${s.pending} pendente(s)`,
          `Por forma de pagamento: Pix ${brl(s.byMethod.PIX)} · crédito ${brl(s.byMethod.CREDIT)} · débito ${brl(s.byMethod.DEBIT)}${s.byMethod.OTHER ? ` · outros ${brl(s.byMethod.OTHER)}` : ""}`,
          "",
          "Produtos:",
          ...s.byProduct.slice(0, 30).map((p) => `- ${p.qty}x ${p.name} — ${brl(p.amount)}${p.fiscal?.ncm ? "" : " (sem NCM)"}`),
          ...(s.byProduct.length > 30 ? [`… e mais ${s.byProduct.length - 30} produto(s) na planilha.`] : []),
          ...(noNcm.length ? ["", `Atenção: ${noNcm.length} produto(s) sem NCM — o contador precisa preencher no cadastro do cardápio (pelo painel).`] : []),
          "",
          `Planilha (CSV): ${base}/api/painel/relatorio-nf?t=${t}`,
          `Imprimir / salvar PDF: ${base}/painel/relatorio-nf?t=${t}`,
          "(links válidos por 30 minutos)",
        ];
        return text(lines.join("\n"));
      }),
  );

  server.registerTool(
    "nf_marcar_emitidas",
    {
      title: "Marcar notas como emitidas",
      description: "Marca pedidos pagos (por número ou código) como \"nota emitida\" no relatório — para notas que o contador emitiu fora do Jurandir.",
      inputSchema: { pedidos: z.array(z.string().min(1)).min(1).max(200).describe("Números (#123) ou códigos dos pedidos") },
    },
    ({ pedidos }) =>
      guard(async () => {
        const found: { id: string; label: string }[] = [];
        const missing: string[] = [];
        for (const ref of pedidos) {
          const o = await findEstOrder(est, ref);
          if (o) found.push({ id: o.id, label: `#${o.number}` });
          else missing.push(ref);
        }
        if (!found.length) throw new McpUserError(`Nenhum pedido encontrado: ${missing.join(", ")}.`);
        await ctx.assertWriteBudget();
        const n = await setInvoiceIssued(est, found.map((f) => f.id), true);
        await ctx.audit("nf_marcar_emitidas", `Marcou nota emitida em ${n} pedido(s): ${found.map((f) => f.label).join(", ")}`);
        const out = [`${n} pedido(s) marcado(s) como nota emitida.`];
        if (n < found.length) out.push(`${found.length - n} não foram marcados (aguardando pagamento).`);
        if (missing.length) out.push(`Não encontrados: ${missing.join(", ")}.`);
        return text(out.join("\n"));
      }),
  );

  server.registerTool(
    "nf_emitir",
    {
      title: "Emitir nota fiscal de um pedido",
      description:
        "Emite a NFC-e de um pedido pago, pelo emissor já configurado no painel. Sem confirmar → prévia; com confirmar: true → emite. Não emite duas notas válidas para o mesmo pedido.",
      inputSchema: { pedido: z.string().min(1).describe("Número (#123) ou código do pedido"), confirmar: z.boolean().optional() },
      annotations: { destructiveHint: true },
    },
    ({ pedido, confirmar }) =>
      guard(async () => {
        const o = await findEstOrder(est, pedido);
        if (!o) throw new McpUserError("Pedido não encontrado neste estabelecimento.");
        if (o.status === "AWAITING_PAYMENT") throw new McpUserError(`O pedido #${o.number} ainda está aguardando pagamento — só dá para emitir nota de pedido pago.`);
        const cfg = await prisma.establishment.findUnique({ where: { id: est }, select: { fiscalMode: true } });
        if (!cfg || cfg.fiscalMode === "OFF") {
          throw new McpUserError("A emissão de nota fiscal está desligada. A configuração fiscal é feita só no painel do estabelecimento.");
        }
        const doc = await prisma.fiscalDocument.findUnique({ where: { orderId: o.id } });
        if (doc && isLiveDoc(doc.status)) {
          return text(
            `O pedido #${o.number} já tem nota (${DOC_LABEL[doc.status] ?? doc.status}${doc.numero ? `, nº ${doc.numero}` : ""}). Nada foi emitido de novo.${doc.danfeUrl ? `\nDANFE: ${doc.danfeUrl}` : ""}`,
          );
        }
        if (doc?.status === "ERROR") {
          // ERRO = o emissor não respondeu com clareza (pode ter autorizado mesmo assim).
          // Reemitir às cegas pode gerar nota em dobro: isso fica pro painel, que mostra o histórico.
          throw new McpUserError(
            `A última tentativa de nota do pedido #${o.number} terminou em erro sem resposta clara do emissor. Para não gerar nota em dobro, confira e reemita pelo painel do estabelecimento.`,
          );
        }
        if (!confirmar) {
          return text(`PRÉVIA — nada foi emitido. Será emitida a NFC-e do pedido #${o.number} (${o.code}), total ${brl(Number(o.total))}. Com o ok do usuário, chame de novo com confirmar: true.`);
        }
        await ctx.assertWriteBudget();
        const r = await emitFiscalForOrder(o.id, { manual: true });
        await ctx.audit("nf_emitir", `Emissão de nota do pedido #${o.number}: ${r.ok ? (r.status ?? "ok") : `falhou (${r.error ?? "erro"})`}`);
        if (!r.ok) throw new McpUserError(`O emissor recusou: ${r.error ?? "erro desconhecido"}`);
        const st = r.status ? (DOC_LABEL[r.status] ?? r.status) : "enviada";
        return text(`Nota do pedido #${o.number} ${st}. Consulte de novo em alguns instantes para ver a autorização.`);
      }),
  );
}
