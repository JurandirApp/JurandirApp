import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { listPanelOrders } from "@/lib/db/panel";
import { deliverEstOrder, findEstOrder } from "@/lib/db/mcp-ops";
import { markItemReady } from "@/lib/db/delivery";
import { toPanelOrder } from "@/lib/panel/adapters";
import { brDateTime } from "@/lib/domain/invoice-report";
import type { Order } from "@/lib/data/panel";
import { McpUserError, type McpCtx } from "../context";
import { guard, text } from "../result";
import { periodArgShape, resolvePeriod } from "../period-arg";
import { brl } from "./menu";

const ST_LABEL: Record<Order["st"], string> = {
  aguardando: "aguardando pagamento",
  producao: "em produção",
  entregue: "entregue",
};
const PAY_LABEL: Record<Order["pay"], string> = { credito: "crédito", debito: "débito", pix: "Pix", usdc: "USDC" };

const when = (ts: number) => {
  const { date, time } = brDateTime(new Date(ts));
  return `${date} ${time}`;
};
const itemsTotal = (o: Order) => o.items.reduce((s, i) => s + i[0] * i[2], 0);

/** Estado de entrega do item ("1 pronto, 1 entregue"); vazio se nada mudou. */
function itemState(o: Order, idx: number): string {
  const s = o.itemStates?.[idx];
  if (!s) return "";
  const parts = [s.ready && `${s.ready} pronto`, s.out && `${s.out} saindo`, s.delivered && `${s.delivered} entregue`].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

function summaryLine(o: Order): string {
  const items = o.items.map(([q, n], i) => `${q}x ${n}${itemState(o, i)}`).join("; ");
  return `- #${o.id} (${o.code}) · ${o.loc} · ${when(o.ts)} · ${ST_LABEL[o.st]} · ${brl(itemsTotal(o))} — ${items}`;
}

async function mustFind(est: string, ref: string) {
  const row = await findEstOrder(est, ref);
  if (!row) throw new McpUserError(`Pedido "${ref}" não encontrado neste estabelecimento.`);
  return row;
}

const MAX_LIST = 100;

export function registerOrderTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;
  const pedidoArg = z.string().min(1).max(40).describe("Número do pedido (ex.: 123 ou #123) ou o código");

  server.registerTool(
    "pedidos_em_andamento",
    {
      title: "Pedidos em andamento",
      description: "Pedidos pagos que ainda estão em produção (não entregues), com mesa, itens e o que já está pronto.",
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(async () => {
        const rows = (await listPanelOrders(est, undefined, "IN_PRODUCTION")).map(toPanelOrder);
        if (!rows.length) return text("Nenhum pedido em andamento agora.");
        return text([`${rows.length} pedido(s) em andamento:`, ...rows.map(summaryLine)].join("\n"));
      }),
  );

  server.registerTool(
    "pedidos_listar",
    {
      title: "Listar pedidos",
      description: "Pedidos de um período (hoje, ontem, 7 dias ou datas), opcionalmente por status. Até 31 dias.",
      inputSchema: {
        ...periodArgShape,
        status: z.enum(["aguardando", "producao", "entregue"]).optional().describe("Filtra por status"),
      },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      guard(async () => {
        const p = await resolvePeriod(est, args);
        let rows = (await listPanelOrders(est, { from: p.from, to: p.to })).map(toPanelOrder);
        if (args.status) rows = rows.filter((o) => o.st === args.status);
        if (!rows.length) return text(`Nenhum pedido em ${p.label}.`);
        const shown = rows.slice(0, MAX_LIST);
        const more = rows.length > MAX_LIST ? [`… e mais ${rows.length - MAX_LIST}. Use um período menor ou filtre o status.`] : [];
        return text([`${rows.length} pedido(s) em ${p.label}:`, ...shown.map(summaryLine), ...more].join("\n"));
      }),
  );

  server.registerTool(
    "pedido_detalhe",
    {
      title: "Detalhe do pedido",
      description: "Itens (com id para marcar pronto), adicionais, estado de entrega, observação, mesa, forma de pagamento e garçom.",
      inputSchema: { pedido: pedidoArg },
      annotations: { readOnlyHint: true },
    },
    ({ pedido }) =>
      guard(async () => {
        const o = toPanelOrder(await mustFind(est, pedido));
        const lines = o.items.map(([q, n, p], i) => {
          const opts = o.itemOpts?.[i]?.length ? ` [${o.itemOpts[i].join(", ")}]` : "";
          const id = o.itemStates?.[i]?.id ?? "";
          return `- ${q}x ${n}${opts} · ${brl(p)} cada${itemState(o, i)} · id ${id}`;
        });
        return text(
          [
            `Pedido #${o.id} (${o.code}) · ${o.loc}${o.cust ? ` · ${o.cust}` : ""}`,
            `${when(o.ts)} · ${ST_LABEL[o.st]} · ${PAY_LABEL[o.pay]}${o.splits ? ` · conta dividida (${o.splits.paid}/${o.splits.people} pagos)` : ""}`,
            ...lines,
            `Total dos itens: ${brl(itemsTotal(o))}${o.total !== undefined ? ` · total pago: ${brl(o.total)}` : ""}`,
            ...(o.note ? [`Observação: ${o.note}`] : []),
            ...(o.waiterName ? [`Garçom: ${o.waiterName}`] : []),
          ].join("\n"),
        );
      }),
  );

  server.registerTool(
    "pedido_marcar_entregue",
    {
      title: "Marcar pedido entregue",
      description: "Conclui um pedido pago (em produção) como entregue. Pedido aguardando pagamento não pode ser concluído.",
      inputSchema: { pedido: pedidoArg },
    },
    ({ pedido }) =>
      guard(async () => {
        const row = await mustFind(est, pedido);
        if (row.status === "AWAITING_PAYMENT") {
          throw new McpUserError(`O pedido #${row.number} ainda está aguardando pagamento; só dá para entregar depois de pago.`);
        }
        if (row.status === "DELIVERED") return text(`O pedido #${row.number} já estava entregue.`);
        await ctx.assertWriteBudget();
        if (!(await deliverEstOrder(est, row.id))) {
          throw new McpUserError(`Não deu para marcar o pedido #${row.number} como entregue (mudou de status). Consulte de novo.`);
        }
        await ctx.audit("pedido_marcar_entregue", `Pedido #${row.number} (${row.locationLabel}) marcado como entregue`);
        return text(`Pedido #${row.number} marcado como entregue.`);
      }),
  );

  server.registerTool(
    "pedido_item_pronto",
    {
      title: "Marcar item pronto",
      description:
        "Marca unidades de um item do pedido como prontas (vão para a fila do garçom). Requer o Módulo do Garçom ligado. Pegue o id do item em pedido_detalhe.",
      inputSchema: {
        pedido: pedidoArg,
        itemId: z.string().min(1).describe("id do item (de pedido_detalhe)"),
        quantidade: z.number().int().min(1).max(99).default(1),
      },
    },
    ({ pedido, itemId, quantidade }) =>
      guard(async () => {
        const row = await mustFind(est, pedido);
        const item = row.items.find((i) => i.id === itemId);
        if (!item) throw new McpUserError(`Esse item não é do pedido #${row.number}. Veja os ids em pedido_detalhe.`);
        await ctx.assertWriteBudget();
        const r = await markItemReady(est, itemId, quantidade);
        if (!r.ok) {
          throw new McpUserError(
            "Não deu para marcar: o módulo do garçom precisa estar ligado, o pedido pago e em produção, e a quantidade não pode passar do que está em preparo.",
          );
        }
        await ctx.audit("pedido_item_pronto", `Pedido #${row.number}: ${quantidade}x ${item.name} pronto`);
        return text(`${quantidade}x ${item.name} do pedido #${row.number} marcado como pronto.`);
      }),
  );
}
