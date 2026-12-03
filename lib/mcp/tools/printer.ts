import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { configurePrinter, countActivePrinters, findEstOrder, findEstPrinter, printStats, setAutoPrint, type PrinterPatch } from "@/lib/db/mcp-ops";
import { enqueueOrderReprint, enqueueTestJob } from "@/lib/db/print";
import { brDateTime } from "@/lib/domain/invoice-report";
import { CATS } from "@/lib/data/panel";
import { McpUserError, type McpCtx } from "../context";
import { guard, text } from "../result";
import { periodArgShape, resolvePeriod } from "../period-arg";

/** Comanda pendente há mais que isso = agente de impressão provavelmente parado. */
export const STUCK_PENDING_MS = 2 * 60_000;
const CATEGORY_NAMES = Object.keys(CATS);

const when = (d: Date) => {
  const { date, time } = brDateTime(d);
  return `${date} ${time}`;
};

async function assertHasPrinter(est: string): Promise<void> {
  if ((await countActivePrinters(est)) === 0) {
    throw new McpUserError("Nenhuma impressora ativa — cadastre ou ative uma no painel (aba Impressora). Nada foi enviado.");
  }
}

export function registerPrinterTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;

  server.registerTool(
    "impressora_status",
    {
      title: "Impressora: situação e impressões",
      description:
        "Quantas comandas foram impressas, quais falharam (e por quê), se há comanda parada na fila (agente desligado), as impressoras e o que cada uma imprime.",
      inputSchema: periodArgShape,
      annotations: { readOnlyHint: true },
    },
    (args) =>
      guard(async () => {
        const p = await resolvePeriod(est, args);
        const s = await printStats(est, { from: p.from, to: p.to });
        const stuck = s.oldestPendingAt && Date.now() - s.oldestPendingAt.getTime() > STUCK_PENDING_MS;
        const lines = [
          `Impressão — ${p.label}: ${s.counts.PRINTED} impressa(s) · ${s.counts.FAILED} falha(s) · ${s.counts.PENDING} na fila`,
          `Impressão automática: ${s.autoPrint ? "ligada" : "desligada"} · agente de impressão ${s.agentConfigured ? "pareado" : "NÃO pareado (parear no painel)"}`,
          s.lastPrintedAt ? `Última impressão: ${when(s.lastPrintedAt)}` : "Nenhuma impressão registrada ainda.",
        ];
        if (stuck) {
          lines.push(
            `⚠ Há comanda parada na fila desde ${when(s.oldestPendingAt!)} — o agente de impressão parece desligado/offline (computador ou programa do Jurandir).`,
          );
        }
        if (s.failures.length) {
          lines.push("Falhas recentes:");
          for (const f of s.failures) {
            const what = f.kind === "TEST" ? "teste" : f.orderNumber ? `pedido #${f.orderNumber}` : f.kind.toLowerCase();
            lines.push(`- ${when(f.at)} · ${what}${f.printer ? ` · ${f.printer}` : ""} · ${f.error ?? "sem detalhe"}`);
          }
        }
        if (s.printers.length) {
          lines.push("Impressoras:");
          for (const pr of s.printers) {
            const route = pr.fullOrder ? "pedido completo (balcão)" : pr.categories.length ? pr.categories.join(", ") : "sem categoria";
            lines.push(
              `- ${pr.name} (id ${pr.id}) · ${pr.connection === "NETWORK" ? "rede" : "USB"} · ${route}${pr.isDefault ? " · padrão" : ""}${pr.active ? "" : " · DESATIVADA"}`,
            );
          }
        } else {
          lines.push("Nenhuma impressora cadastrada (cadastre no painel, aba Impressora).");
        }
        return text(lines.join("\n"));
      }),
  );

  server.registerTool(
    "impressora_reimprimir",
    {
      title: "Reimprimir pedido",
      description: "Manda a comanda de um pedido de novo para a(s) impressora(s).",
      inputSchema: { pedido: z.string().min(1).max(40).describe("Número (ex.: 123) ou código do pedido") },
    },
    ({ pedido }) =>
      guard(async () => {
        const o = await findEstOrder(est, pedido);
        if (!o) throw new McpUserError(`Pedido "${pedido}" não encontrado neste estabelecimento.`);
        if (o.status === "AWAITING_PAYMENT") {
          throw new McpUserError(`O pedido #${o.number} ainda está aguardando pagamento; a comanda só sai depois de pago.`);
        }
        await assertHasPrinter(est);
        await ctx.assertWriteBudget();
        if (!(await enqueueOrderReprint(o.id, est))) throw new McpUserError("Não deu para reimprimir esse pedido.");
        await ctx.audit("impressora_reimprimir", `Reimpressão do pedido #${o.number}`);
        return text(`Comanda do pedido #${o.number} enviada para a fila de impressão.`);
      }),
  );

  server.registerTool(
    "impressora_teste",
    {
      title: "Impressão de teste",
      description: "Imprime uma comanda de teste (na impressora informada ou na padrão).",
      inputSchema: { impressoraId: z.string().min(1).optional().describe("id da impressora (de impressora_status)") },
    },
    ({ impressoraId }) =>
      guard(async () => {
        let name = "padrão";
        if (impressoraId) {
          const pr = await findEstPrinter(est, impressoraId);
          if (!pr) throw new McpUserError("Impressora não encontrada neste estabelecimento.");
          name = pr.name;
        }
        await assertHasPrinter(est);
        await ctx.assertWriteBudget();
        await enqueueTestJob(est, impressoraId);
        await ctx.audit("impressora_teste", `Impressão de teste (${name})`);
        return text(`Comanda de teste enviada (${name}). Se não sair em 1 minuto, veja impressora_status.`);
      }),
  );

  server.registerTool(
    "impressora_configurar",
    {
      title: "Configurar o que a impressora imprime",
      description: `Define as categorias que vão para a impressora (${CATEGORY_NAMES.join(", ")}), se ela imprime o pedido completo (balcão), se é a padrão (recebe o que não tem impressora) e se está ativa. Endereço/IP e pareamento só pelo painel.`,
      inputSchema: {
        impressoraId: z.string().min(1),
        categorias: z.array(z.string()).max(20).optional(),
        pedidoCompleto: z.boolean().optional(),
        padrao: z.boolean().optional(),
        ativa: z.boolean().optional(),
      },
    },
    ({ impressoraId, categorias, pedidoCompleto, padrao, ativa }) =>
      guard(async () => {
        const bad = (categorias ?? []).filter((c) => !CATEGORY_NAMES.includes(c));
        if (bad.length) throw new McpUserError(`Categoria inválida: ${bad.join(", ")}. Use: ${CATEGORY_NAMES.join(", ")}.`);
        const patch: PrinterPatch = {};
        if (categorias !== undefined) patch.categories = categorias;
        if (pedidoCompleto !== undefined) patch.fullOrder = pedidoCompleto;
        if (padrao !== undefined) patch.isDefault = padrao;
        if (ativa !== undefined) patch.active = ativa;
        if (!Object.keys(patch).length) throw new McpUserError("Nada para alterar.");
        await ctx.assertWriteBudget();
        if (!(await configurePrinter(est, impressoraId, patch))) {
          throw new McpUserError("Impressora não encontrada neste estabelecimento.");
        }
        await ctx.audit("impressora_configurar", `Impressora ${impressoraId}: ${JSON.stringify(patch)}`);
        return text("Configuração da impressora salva.");
      }),
  );

  server.registerTool(
    "impressao_automatica",
    {
      title: "Ligar/desligar impressão automática",
      description: "Liga ou desliga a impressão automática das comandas quando o pedido é pago.",
      inputSchema: { ligada: z.boolean() },
    },
    ({ ligada }) =>
      guard(async () => {
        await ctx.assertWriteBudget();
        await setAutoPrint(est, ligada);
        await ctx.audit("impressao_automatica", ligada ? "Impressão automática ligada" : "Impressão automática desligada");
        return text(`Impressão automática ${ligada ? "ligada" : "desligada"}.`);
      }),
  );
}
