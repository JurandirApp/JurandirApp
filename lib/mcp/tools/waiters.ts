import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { deleteWaiter, listWaiters } from "@/lib/db/waiters";
import { createWaiterInvite, listPendingInvites } from "@/lib/db/waiter-invites";
import { brDateTime } from "@/lib/domain/invoice-report";
import { McpUserError, type McpCtx } from "../context";
import { guard, text } from "../result";
import { mcpBaseUrl } from "../oauth";

export function waiterInviteUrl(token: string): string {
  return `${mcpBaseUrl()}/convite-garcom?t=${encodeURIComponent(token)}`;
}

export function registerWaiterTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;

  server.registerTool(
    "garcons_listar",
    {
      title: "Listar garçons",
      description: "Garçons do bar (login e quantas entregas fizeram) e convites ainda não aceitos.",
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(async () => {
        const [ws, invites] = await Promise.all([listWaiters(est), listPendingInvites(est)]);
        const lines = ws.length
          ? [`${ws.length} garçom(ns):`, ...ws.map((w) => `- ${w.name} (login ${w.user}, id ${w.id}) · ${w.deliveries} entrega(s), ${w.products} produto(s)`)]
          : ["Nenhum garçom cadastrado."];
        if (invites.length) {
          lines.push("Convites aguardando o garçom:", ...invites.map((i) => `- ${i.name} · vale até ${brDateTime(i.expiresAt).time} de ${brDateTime(i.expiresAt).date}`));
        }
        return text(lines.join("\n"));
      }),
  );

  server.registerTool(
    "garcom_convidar",
    {
      title: "Convidar garçom",
      description:
        "Cria um link de convite (24 h, uso único) para um garçom novo. O dono manda o link ao garçom, que escolhe o próprio login e senha — a senha nunca passa pelo assistente. Depois o garçom entra pelo app Jurandir.",
      inputSchema: { nome: z.string().trim().min(1).max(120).describe("Nome do garçom") },
    },
    ({ nome }) =>
      guard(async () => {
        await ctx.assertWriteBudget();
        const { token } = await createWaiterInvite(est, ctx.connectionId, nome);
        await ctx.audit("garcom_convidar", `Convite de garçom para ${nome}`);
        return text(
          `Convite criado para ${nome}. Mande este link ao garçom (vale 24 h, uma vez só); ele escolhe login e senha:\n${waiterInviteUrl(token)}`,
        );
      }),
  );

  server.registerTool(
    "garcom_remover",
    {
      title: "Remover garçom",
      description: "Remove o acesso de um garçom. Sem confirmar → prévia; com confirmar: true → remove.",
      inputSchema: { id: z.string().min(1), confirmar: z.boolean().optional() },
      annotations: { destructiveHint: true },
    },
    ({ id, confirmar }) =>
      guard(async () => {
        const w = (await listWaiters(est)).find((x) => x.id === id);
        if (!w) throw new McpUserError("Garçom não encontrado neste estabelecimento.");
        if (!confirmar) {
          return text(`PRÉVIA — nada foi removido. ${w.name} (login ${w.user}) perde o acesso. Com o ok do usuário, chame de novo com confirmar: true.`);
        }
        await ctx.assertWriteBudget();
        await deleteWaiter(w.id, est);
        await ctx.audit("garcom_remover", `Removeu o garçom ${w.name} (${w.user})`);
        return text(`${w.name} removido.`);
      }),
  );
}
