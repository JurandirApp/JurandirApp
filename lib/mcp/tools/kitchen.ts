import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getKitchenConfig, saveKitchenConfig } from "@/lib/db/kitchen";
import { kitchenConfigured, kitchenNextOpen, kitchenOpenNow } from "@/lib/domain/kitchen";
import { CATS } from "@/lib/data/panel";
import { McpUserError, type McpCtx } from "../context";
import { guard, text } from "../result";
import { parseWeekArg, weekArgSchema, weekText } from "../week-arg";

const CATEGORY_NAMES = Object.keys(CATS);
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

export function registerKitchenTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;

  server.registerTool(
    "cozinha_status",
    {
      title: "Cozinha: aberta agora e horário",
      description:
        "Se a cozinha está aberta agora, o horário dela e quais categorias do cardápio são da cozinha (fora do horário esses itens não podem ser pedidos). Sem configuração = sempre aberta.",
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(async () => {
        const r = await getKitchenConfig(est);
        if (!r) throw new McpUserError("Estabelecimento não encontrado.");
        const cfg = r.config;
        if (!kitchenConfigured(cfg)) {
          return text("Cozinha sem horário configurado: fica sempre aberta. Para limitar, use cozinha_configurar (horário + categorias da cozinha).");
        }
        const now = new Date();
        const open = kitchenOpenNow(cfg, now);
        const next = open ? null : kitchenNextOpen(cfg, now);
        return text(
          [
            open ? "Cozinha ABERTA agora." : `Cozinha FECHADA agora${next ? ` — abre ${next.dayOffset === 0 ? "hoje" : next.dayOffset === 1 ? "amanhã" : DIAS[next.weekday]} às ${next.time}` : ""}.`,
            `Horário: ${weekText(cfg.hours)}`,
            `Categorias da cozinha: ${cfg.categories.join(", ")}`,
          ].join("\n"),
        );
      }),
  );

  server.registerTool(
    "cozinha_configurar",
    {
      title: "Configurar horário da cozinha",
      description: `Define o horário da cozinha (semana inteira; dia omitido = fechado) e/ou as categorias que são da cozinha (${CATEGORY_NAMES.join(", ")}). Não existe "fechar agora": para fechar mais cedo, ajuste o horário do dia. ATENÇÃO: semana sem nenhum horário (ou sem categorias) = cozinha SEMPRE ABERTA — não dá para fechar a semana toda por aqui; para fechar um dia, omita só aquele dia.`,
      inputSchema: {
        horario: weekArgSchema.optional(),
        categorias: z.array(z.string()).max(20).optional(),
      },
    },
    ({ horario, categorias }) =>
      guard(async () => {
        if (!horario && !categorias) throw new McpUserError("Informe horario e/ou categorias.");
        const bad = (categorias ?? []).filter((c) => !CATEGORY_NAMES.includes(c));
        if (bad.length) throw new McpUserError(`Categoria inválida: ${bad.join(", ")}. Use: ${CATEGORY_NAMES.join(", ")}.`);
        const hours = horario ? parseWeekArg(horario) : undefined;
        const cur = await getKitchenConfig(est);
        if (!cur) throw new McpUserError("Estabelecimento não encontrado.");
        await ctx.assertWriteBudget();
        const saved = await saveKitchenConfig(est, hours ?? cur.config.hours, categorias ?? cur.config.categories);
        await ctx.audit("cozinha_configurar", `Cozinha: ${weekText(saved.hours)} · ${saved.categories.join(", ") || "sem categorias"}`);
        if (kitchenConfigured(saved)) {
          return text(`Cozinha salva. Horário: ${weekText(saved.hours)} · categorias: ${saved.categories.join(", ")}.`);
        }
        return text(
          saved.categories.length
            ? "Salvo, mas a semana ficou SEM nenhum horário: assim a cozinha fica SEMPRE ABERTA (não dá para fechar a semana toda por aqui). Para fechar só alguns dias, informe os dias abertos."
            : "Salvo. Sem categorias da cozinha, ela fica SEMPRE ABERTA (não dá para fechar sem dizer quais categorias são da cozinha).",
        );
      }),
  );
}
