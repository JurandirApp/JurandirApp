import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { listPanelOrders } from "@/lib/db/panel";
import { toPanelOrder } from "@/lib/panel/adapters";
import type { McpCtx } from "../context";
import { guard, text } from "../result";
import { periodArgShape, resolvePeriod } from "../period-arg";
import { summarizeSales } from "../sales-summary";
import { brl } from "./menu";

export function registerSalesTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;

  server.registerTool(
    "vendas_resumo",
    {
      title: "Resumo de vendas",
      description:
        "Faturamento, nº de pedidos pagos, ticket médio, total por forma de pagamento e itens mais vendidos de um período (mesma conta do painel). Até 31 dias por consulta.",
      inputSchema: periodArgShape,
      annotations: { readOnlyHint: true },
    },
    (args) =>
      guard(async () => {
        const p = await resolvePeriod(est, args);
        const orders = (await listPanelOrders(est, { from: p.from, to: p.to })).map(toPanelOrder);
        const s = summarizeSales(orders);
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
            "Valores pelos itens vendidos (sem taxa de serviço), como no painel.",
          ].join("\n"),
        );
      }),
  );
}
