import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { listPanelOrders } from "@/lib/db/panel";
import { listSalesOrders } from "@/lib/db/mcp-ops";
import { reconcileOrder } from "@/lib/db/payments";
import { needsReconcile } from "@/lib/app/split";
import type { McpCtx } from "../context";
import { guard, text } from "../result";
import { periodArgShape, resolvePeriod } from "../period-arg";
import { summarizeSales } from "../sales-summary";
import { brl } from "./menu";

/** Igual ao painel na visão "hoje": confere no gateway os pedidos ainda
 *  aguardando (webhook perdido) antes de contar. Teto de 25, falha ignorada. */
export async function reconcileTodayAwaiting(est: string, range: { from: Date; to: Date }): Promise<void> {
  const awaiting = (await listPanelOrders(est, range, "AWAITING_PAYMENT", 50)).filter(needsReconcile).slice(0, 25);
  await Promise.allSettled(awaiting.map(async (o) => reconcileOrder(o.id)));
}

export function registerSalesTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;

  server.registerTool(
    "vendas_resumo",
    {
      title: "Resumo de vendas",
      description:
        "Faturamento, nº de pedidos pagos, ticket médio, total por forma de pagamento e itens mais vendidos de um período (mesma regra do painel). Até 31 dias por consulta.",
      inputSchema: periodArgShape,
      annotations: { readOnlyHint: true },
    },
    (args) =>
      guard(async () => {
        const p = await resolvePeriod(est, args);
        const range = { from: p.from, to: p.to };
        if ((args.periodo ?? "hoje") === "hoje") await reconcileTodayAwaiting(est, range);
        const s = summarizeSales(await listSalesOrders(est, range));
        const pay = (
          [
            ["Pix", s.byPay.pix],
            ["Crédito", s.byPay.credito],
            ["Débito", s.byPay.debito],
            ["USDC", s.byPay.usdc],
          ] as const
        )
          .filter(([, v]) => v > 0)
          .map(([k, v]) => `${k} ${brl(v)}`)
          .join(" · ");
        return text(
          [
            `Vendas — ${p.label}`,
            `Faturamento: ${brl(s.revenue)} em ${s.count} pedido(s) pago(s) · ticket médio ${brl(s.avgTicket)}`,
            ...(pay ? [`Por pagamento: ${pay}`] : []),
            ...(s.top.length ? ["Mais vendidos:", ...s.top.map((t, i) => `${i + 1}. ${t.name} — ${t.qty} un · ${brl(t.revenue)}`)] : []),
            ...(s.awaiting ? [`(${s.awaiting} pedido(s) aguardando pagamento não entram na conta)`] : []),
            "Valores pelos itens vendidos (sem taxa de serviço), mesma regra do painel.",
          ].join("\n"),
        );
      }),
  );
}
