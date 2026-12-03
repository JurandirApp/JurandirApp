import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { prisma } from "@/lib/db/prisma";
import { handleCall, listPendingCalls } from "@/lib/db/help";
import { McpUserError, type McpCtx } from "../context";
import { guard, text } from "../result";

const REASON: Record<string, string> = { PAYMENT: "pagamento/conta", GENERAL: "atendimento" };

export function registerCallTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;

  server.registerTool(
    "chamados_pendentes",
    {
      title: "Chamados de garçom pendentes",
      description: "Mesas que chamaram o garçom e ainda não foram atendidas (mais antigas primeiro).",
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(async () => {
        const calls = await listPendingCalls(est);
        if (!calls.length) return text("Nenhum chamado pendente.");
        const now = Date.now();
        return text(
          [
            `${calls.length} chamado(s) pendente(s):`,
            ...calls.map((c) => `- ${c.locationLabel} · ${REASON[c.reason] ?? c.reason} · há ${Math.max(0, Math.round((now - c.createdAt.getTime()) / 60_000))} min (id ${c.id})`),
          ].join("\n"),
        );
      }),
  );

  server.registerTool(
    "chamado_atendido",
    {
      title: "Marcar chamado atendido",
      description: "Marca um chamado de garçom como atendido (some do painel).",
      inputSchema: { id: z.string().min(1).describe("id do chamado (de chamados_pendentes)") },
    },
    ({ id }) =>
      guard(async () => {
        const c = await prisma.helpRequest.findFirst({
          where: { id, establishmentId: est, status: "PENDING" },
          select: { id: true, locationLabel: true },
        });
        if (!c) throw new McpUserError("Chamado não encontrado (ou já atendido).");
        await ctx.assertWriteBudget();
        await handleCall(c.id, null, est);
        await ctx.audit("chamado_atendido", `Chamado da ${c.locationLabel} atendido`);
        return text(`Chamado da ${c.locationLabel} marcado como atendido.`);
      }),
  );
}
