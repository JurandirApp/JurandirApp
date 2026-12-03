import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Prisma } from "@prisma/client";
import { getEstProfile, patchEstProfile, type EstProfilePatch } from "@/lib/db/mcp-ops";
import { deriveDayStartHour, normalizeWeekly } from "@/lib/domain/schedule";
import { McpUserError, type McpCtx } from "../context";
import { guard, text } from "../result";
import { photoLinkUrl, signPhotoLinkToken } from "../photo-link";
import { panelHoursText, parseWeekArg, weekArgSchema, weekText } from "../week-arg";

/** Campo da ferramenta → coluna. Vazio = limpa (exceto nome). */
const FIELDS = {
  slogan: ["tagline", 120],
  descricao: ["description", 600],
  endereco: ["address", 200],
  telefone: ["phone", 30],
  email: ["email", 120],
  site: ["website", 200],
  whatsapp: ["whatsapp", 30],
  instagram: ["instagram", 60],
} as const;

export function registerProfileTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;

  server.registerTool(
    "perfil_ver",
    {
      title: "Ver perfil do bar",
      description: "Nome, slogan, descrição, endereço, horário de funcionamento, contatos e se tem logo/capa.",
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(async () => {
        const p = await getEstProfile(est);
        if (!p) throw new McpUserError("Estabelecimento não encontrado.");
        const line = (k: string, v: string | null) => `${k}: ${v || "—"}`;
        return text(
          [
            line("Nome", p.name),
            line("Slogan", p.tagline),
            line("Descrição", p.description),
            line("Endereço", p.address),
            `Horário: ${weekText(normalizeWeekly(p.weeklyHours))}`,
            line("Telefone", p.phone),
            line("E-mail", p.email),
            line("Site", p.website),
            line("WhatsApp", p.whatsapp),
            line("Instagram", p.instagram),
            `Logo: ${p.logoImg ? "sim" : "não"} · Capa: ${p.coverImg ? "sim" : "não"} (troque pelo perfil_link_imagens)`,
          ].join("\n"),
        );
      }),
  );

  server.registerTool(
    "perfil_editar",
    {
      title: "Editar perfil do bar",
      description:
        "Altera só os campos informados: nome, slogan, descrição, endereço, horário de funcionamento (semana inteira; dia omitido = fechado), telefone, e-mail, site, WhatsApp, Instagram. Texto vazio limpa o campo. Logo e capa: perfil_link_imagens.",
      inputSchema: {
        nome: z.string().max(80).optional(),
        slogan: z.string().max(120).optional(),
        descricao: z.string().max(600).optional(),
        endereco: z.string().max(200).optional(),
        horario: weekArgSchema.optional(),
        telefone: z.string().max(30).optional(),
        email: z.string().max(120).optional(),
        site: z.string().max(200).optional(),
        whatsapp: z.string().max(30).optional(),
        instagram: z.string().max(60).optional(),
      },
    },
    (args) =>
      guard(async () => {
        const data: EstProfilePatch = {};
        if (args.nome !== undefined) {
          if (!args.nome.trim()) throw new McpUserError("O nome do estabelecimento não pode ficar vazio.");
          data.name = args.nome.trim();
        }
        for (const [k, [col]] of Object.entries(FIELDS)) {
          const v = args[k as keyof typeof FIELDS];
          if (v !== undefined) (data as Record<string, string | null>)[col] = v.trim() || null;
        }
        if (args.horario) {
          const week = parseWeekArg(args.horario);
          data.weeklyHours = week as unknown as Prisma.InputJsonValue;
          data.hours = panelHoursText(week) || null;
          data.dayStartHour = deriveDayStartHour(week);
          data.dayStartSet = true;
        }
        if (!Object.keys(data).length) throw new McpUserError("Nada para alterar.");
        await ctx.assertWriteBudget();
        await patchEstProfile(est, data);
        const changed = Object.keys(args).filter((k) => args[k as keyof typeof args] !== undefined);
        await ctx.audit("perfil_editar", `Perfil: ${changed.join(", ")}`);
        return text(
          `Perfil atualizado (${changed.join(", ")}).${args.horario ? ` Horário salvo: ${weekText(parseWeekArg(args.horario))}.` : ""}`,
        );
      }),
  );

  server.registerTool(
    "perfil_link_imagens",
    {
      title: "Link para trocar logo e capa",
      description: "Gera o link de envio (24 h) onde o dono escolhe a logo e a capa do bar (e também fotos dos itens) pelo celular.",
    },
    () =>
      guard(async () => {
        const url = photoLinkUrl(await signPhotoLinkToken(est, ctx.connectionId));
        return text(`Mande este link ao usuário (vale 24 h). No topo da página tem "Logo e capa do bar":\n${url}`);
      }),
  );
}
