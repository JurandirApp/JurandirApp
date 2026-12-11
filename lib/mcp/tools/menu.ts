import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  bulkAdjustPrices,
  deleteMenuItems,
  listMenu,
  patchMenuItem,
  setItemOptionGroups,
  setItemsActive,
  upsertMenuItem,
  type MenuItemPatch,
  type OptionGroupInput,
} from "@/lib/db/menu";
import { getMenuTaxonomy } from "@/lib/db/menu-taxonomy";
import { taxKey, type Taxonomy } from "@/lib/domain/menu-taxonomy";
import { McpUserError, type McpCtx } from "../context";
import { guard, text } from "../result";
import { photoLinkUrl, signPhotoLinkToken } from "../photo-link";

export const brl = (v: number) =>
  `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "Categoria: sub1, sub2 | …" — a lista do bar, pra o assistente saber as opções. */
const categoryHelp = (tax: Taxonomy) => tax.map((c) => `${c.name}: ${c.subs.join(", ")}`).join(" | ");

/** Valida categoria/subcategoria contra a lista DO BAR (ignora maiúsculas e
 *  acentos) e devolve a grafia oficial. Sem subcategoria, usa a primeira. */
function resolveCategory(tax: Taxonomy, categoria: string, subcategoria?: string): [string, string] {
  const c = tax.find((x) => taxKey(x.name) === taxKey(categoria));
  if (!c) throw new McpUserError(`Categoria "${categoria}" não existe. Use uma destas: ${tax.map((x) => x.name).join(", ")}.`);
  if (!subcategoria) return [c.name, c.subs[0]];
  const s = c.subs.find((x) => taxKey(x) === taxKey(subcategoria));
  if (!s) throw new McpUserError(`Subcategoria "${subcategoria}" não existe em ${c.name}. Opções: ${c.subs.join(", ")}.`);
  return [c.name, s];
}

const groupSchema = z.object({
  grupo: z.string().min(1).describe("Nome do grupo, ex.: Tamanho, Adicionais"),
  obrigatorio: z.boolean().optional(),
  min: z.number().int().min(0).optional(),
  max: z.number().int().min(1).optional().describe("Quantas opções o cliente pode escolher (padrão 1)"),
  opcoes: z.array(z.object({ nome: z.string().min(1), preco: z.number().min(0).optional() })).max(50),
});

function toGroups(grupos: z.infer<typeof groupSchema>[]): OptionGroupInput[] {
  return grupos.map((g) => {
    const required = g.obrigatorio ?? false;
    return {
      name: g.grupo,
      required,
      minSelect: g.min ?? (required ? 1 : 0),
      maxSelect: g.max ?? 1,
      options: g.opcoes.map((o) => ({ name: o.nome, priceDelta: o.preco ?? 0, active: true })),
    };
  });
}

const ROUNDING = { exato: "exact", final90: "end90", final99: "end99", inteiro: "whole" } as const;

export function registerMenuTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;

  server.registerTool(
    "cardapio_listar",
    {
      title: "Listar cardápio",
      description:
        "Lista os itens do cardápio do estabelecimento (id, nome, preço, categoria, disponível, se tem foto, adicionais). Use os ids para editar/apagar.",
      inputSchema: {
        categoria: z.string().optional().describe("Filtra por categoria"),
        busca: z.string().optional().describe("Filtra por parte do nome"),
      },
      annotations: { readOnlyHint: true },
    },
    ({ categoria, busca }) =>
      guard(async () => {
        const rows = await listMenu(est);
        const q = busca?.trim().toLowerCase();
        const items = rows.filter(
          (r) => (!categoria || r.category === categoria) && (!q || r.name.toLowerCase().includes(q)),
        );
        const lines = items.map((r) => {
          const groups = r.optionGroups.map((g) => `${g.name} (${g.options.map((o) => o.name).join(", ")})`).join("; ");
          return [
            `- [${r.id}] ${r.name} — ${brl(Number(r.price))} · ${r.category} / ${r.subcategory}`,
            r.active ? "" : " · ESGOTADO",
            r.photo ? " · com foto" : " · sem foto",
            groups ? ` · adicionais: ${groups}` : "",
          ].join("");
        });
        return text(
          [
            `${items.length} de ${rows.length} itens.`,
            ...lines,
            "",
            `Categorias e subcategorias permitidas: ${categoryHelp(await getMenuTaxonomy(est))}`,
          ].join("\n"),
        );
      }),
  );

  server.registerTool(
    "cardapio_criar_itens",
    {
      title: "Criar itens no cardápio",
      description:
        "Cria até 100 itens de uma vez (ex.: lidos de uma foto do cardápio). SEM `confirmar` devolve só a prévia: mostre ao usuário e chame de novo com `confirmar: true` após o ok. " +
        "Use as categorias/subcategorias do cardápio do bar (a ferramenta de listar o cardápio mostra as permitidas). Sem subcategoria, usa a primeira da categoria.",
      inputSchema: {
        itens: z
          .array(
            z.object({
              nome: z.string().min(1).max(120),
              preco: z.number().min(0),
              descricao: z.string().max(500).optional(),
              categoria: z.string(),
              subcategoria: z.string().optional(),
              medida: z.number().int().positive().optional().describe("Ex.: 600 (com unidade ml)"),
              unidade: z.enum(["g", "kg", "ml", "L"]).optional(),
              adicionais: z.array(groupSchema).max(10).optional(),
            }),
          )
          .min(1)
          .max(100),
        confirmar: z.boolean().optional(),
      },
      annotations: { destructiveHint: false },
    },
    ({ itens, confirmar }) =>
      guard(async () => {
        const tax = await getMenuTaxonomy(est);
        const resolved = itens.map((i) => {
          const [categoria, sub] = resolveCategory(tax, i.categoria, i.subcategoria);
          return { ...i, categoria, sub };
        });
        if (!confirmar) {
          const existing = new Set((await listMenu(est)).map((r) => r.name.trim().toLowerCase()));
          const lines = resolved.map((i) => {
            const warn = [
              existing.has(i.nome.trim().toLowerCase()) ? "⚠ já existe um item com esse nome" : "",
              i.preco === 0 ? "⚠ preço zero" : "",
            ].filter(Boolean);
            return `- ${i.nome} — ${brl(i.preco)} · ${i.categoria} / ${i.sub}${i.descricao ? ` · ${i.descricao}` : ""}${
              warn.length ? `  ${warn.join(" ")}` : ""
            }`;
          });
          return text(
            [`PRÉVIA — nada foi salvo. ${resolved.length} itens:`, ...lines, "", "Mostre ao usuário e, com o ok dele, chame de novo com confirmar: true."].join("\n"),
          );
        }
        await ctx.assertWriteBudget();
        const created: { id: string; nome: string }[] = [];
        let failedIdx = -1;
        try {
          for (const [idx, i] of resolved.entries()) {
            failedIdx = idx;
            const r = await upsertMenuItem({
              establishmentId: est,
              name: i.nome.trim(),
              description: i.descricao,
              price: i.preco,
              category: i.categoria,
              subcategory: i.sub,
              active: true,
              measure: i.medida ?? null,
              unit: i.unidade ?? null,
              optionGroups: i.adicionais ? toGroups(i.adicionais) : undefined,
            });
            if (r) created.push({ id: r.id, nome: i.nome });
            failedIdx = -1;
          }
        } catch (e) {
          console.error("[mcp] cardapio_criar_itens parou no meio do lote", e);
        } finally {
          // Audita o que de fato entrou, mesmo se o lote parou no meio.
          if (created.length) {
            await ctx.audit("cardapio_criar_itens", `Criou ${created.length} itens: ${created.map((c) => c.nome).join(", ")}`);
          }
        }
        const list = created.map((c) => `- ${c.id} ${c.nome}`);
        if (failedIdx >= 0) {
          const notCreated = resolved.slice(failedIdx).map((i) => i.nome);
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: [
                  `Criados ${created.length} de ${resolved.length} itens; falhou em "${resolved[failedIdx].nome}".`,
                  ...list,
                  "",
                  `Não criados: ${notCreated.join(", ")}.`,
                  "Para continuar, chame de novo só com os itens não criados (não repita os já criados).",
                ].join("\n"),
              },
            ],
          };
        }
        return text(
          [`Criados ${created.length} itens.`, ...list, "", "Para as fotos, use cardapio_link_fotos e mande o link ao usuário."].join("\n"),
        );
      }),
  );

  server.registerTool(
    "cardapio_editar_item",
    {
      title: "Editar item",
      description:
        "Altera campos de um item (só os informados): nome, preço, preço antigo (promoção), descrição, categoria/subcategoria, medida/unidade e códigos fiscais (NCM, CEST, CFOP, origem, CST, CSOSN, cClassTrib, unidade fiscal).",
      inputSchema: {
        id: z.string().min(1),
        nome: z.string().min(1).max(120).optional(),
        preco: z.number().min(0).optional(),
        precoAntigo: z.number().min(0).nullable().optional().describe("Preço riscado de promoção; null remove"),
        descricao: z.string().max(500).nullable().optional(),
        categoria: z.string().optional(),
        subcategoria: z.string().optional(),
        medida: z.number().int().positive().nullable().optional(),
        unidade: z.enum(["g", "kg", "ml", "L"]).nullable().optional(),
        ncm: z.string().nullable().optional(),
        cest: z.string().nullable().optional(),
        cfop: z.string().nullable().optional(),
        origem: z.string().nullable().optional(),
        cstIcms: z.string().nullable().optional(),
        csosnIcms: z.string().nullable().optional(),
        cClassTrib: z.string().nullable().optional(),
        unidadeFiscal: z.string().nullable().optional(),
      },
    },
    (a) =>
      guard(async () => {
        let category: string | undefined;
        let subcategory: string | undefined;
        if (a.categoria || a.subcategoria) {
          const tax = await getMenuTaxonomy(est);
          if (a.categoria) {
            [category, subcategory] = resolveCategory(tax, a.categoria, a.subcategoria);
          } else {
            const c = tax.find((x) => x.subs.some((s) => taxKey(s) === taxKey(a.subcategoria!)));
            if (!c) throw new McpUserError(`Subcategoria "${a.subcategoria}" não existe. Permitidas: ${categoryHelp(tax)}.`);
            category = c.name;
            subcategory = c.subs.find((s) => taxKey(s) === taxKey(a.subcategoria!));
          }
        }
        const patch: MenuItemPatch = {
          name: a.nome,
          price: a.preco,
          oldPrice: a.precoAntigo,
          description: a.descricao,
          category,
          subcategory,
          measure: a.medida,
          unit: a.unidade,
          ncm: a.ncm,
          cest: a.cest,
          cfop: a.cfop,
          origem: a.origem,
          cstIcms: a.cstIcms,
          csosnIcms: a.csosnIcms,
          cClassTrib: a.cClassTrib,
          unidadeComercial: a.unidadeFiscal,
        };
        const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as MenuItemPatch;
        await ctx.assertWriteBudget();
        const ok = await patchMenuItem(est, a.id, clean);
        if (!ok) throw new McpUserError("Item não encontrado neste estabelecimento.");
        await ctx.audit("cardapio_editar_item", `Editou o item ${a.id}: ${Object.keys(clean).join(", ")}`);
        return text("Item atualizado.");
      }),
  );

  server.registerTool(
    "cardapio_disponibilidade",
    {
      title: "Esgotado / disponível",
      description: "Marca itens como esgotados (disponivel: false) ou de volta à venda (disponivel: true).",
      inputSchema: { ids: z.array(z.string().min(1)).min(1).max(200), disponivel: z.boolean() },
    },
    ({ ids, disponivel }) =>
      guard(async () => {
        await ctx.assertWriteBudget();
        const n = await setItemsActive(est, ids, disponivel);
        if (n === 0) throw new McpUserError("Nenhum desses itens foi encontrado neste estabelecimento.");
        await ctx.audit("cardapio_disponibilidade", `${disponivel ? "Disponibilizou" : "Marcou como esgotado"} ${n} item(ns)`);
        return text(`${n} item(ns) ${disponivel ? "disponível(is) de novo" : "marcado(s) como esgotado(s)"}.`);
      }),
  );

  server.registerTool(
    "cardapio_apagar_itens",
    {
      title: "Apagar itens",
      description:
        "Apaga itens do cardápio. SEM `confirmar` devolve a lista do que será apagado: mostre ao usuário e só confirme com o ok dele.",
      inputSchema: { ids: z.array(z.string().min(1)).min(1).max(200), confirmar: z.boolean().optional() },
      annotations: { destructiveHint: true },
    },
    ({ ids, confirmar }) =>
      guard(async () => {
        const wanted = new Set(ids);
        const found = (await listMenu(est)).filter((r) => wanted.has(r.id));
        if (found.length === 0) throw new McpUserError("Nenhum desses itens foi encontrado neste estabelecimento.");
        if (!confirmar) {
          return text(
            [`PRÉVIA — nada foi apagado. Serão apagados ${found.length} itens:`, ...found.map((r) => `- ${r.name} (${brl(Number(r.price))})`), "", "Confirme com o usuário e chame de novo com confirmar: true."].join("\n"),
          );
        }
        await ctx.assertWriteBudget();
        const n = await deleteMenuItems(est, found.map((r) => r.id));
        await ctx.audit("cardapio_apagar_itens", `Apagou ${n} itens: ${found.map((r) => r.name).join(", ")}`);
        return text(`${n} item(ns) apagado(s).`);
      }),
  );

  server.registerTool(
    "cardapio_reajustar_precos",
    {
      title: "Reajustar preços em lote",
      description:
        "Reajusta preços por percentual (10 = +10%, -5 = -5%) de uma categoria, subcategoria ou lista de ids. SEM `confirmar` devolve a prévia (de → para): mostre ao usuário e só confirme com o ok dele.",
      inputSchema: {
        categoria: z.string().optional(),
        subcategoria: z.string().optional(),
        ids: z.array(z.string().min(1)).max(2000).optional(),
        percentual: z.number().gte(-90).lte(1000),
        arredondamento: z.enum(["exato", "final90", "final99", "inteiro"]).optional(),
        incluirAdicionais: z.boolean().optional(),
        confirmar: z.boolean().optional(),
      },
      annotations: { destructiveHint: true },
    },
    (a) =>
      guard(async () => {
        if (!a.categoria && !a.subcategoria && !a.ids?.length) {
          throw new McpUserError("Informe a categoria, a subcategoria ou os itens a reajustar.");
        }
        const rows = await listMenu(est);
        const idSet = a.ids ? new Set(a.ids) : null;
        const itemIds = rows
          .filter(
            (r) =>
              (!a.categoria || r.category === a.categoria) &&
              (!a.subcategoria || r.subcategory === a.subcategoria) &&
              (!idSet || idSet.has(r.id)),
          )
          .map((r) => r.id);
        if (itemIds.length === 0) throw new McpUserError("Nenhum item encontrado com esse filtro.");
        if (a.confirmar) await ctx.assertWriteBudget();
        const res = await bulkAdjustPrices(est, {
          itemIds,
          percent: a.percentual,
          rounding: ROUNDING[a.arredondamento ?? "exato"],
          includeAddons: a.incluirAdicionais ?? false,
          dryRun: !a.confirmar,
        });
        const lines = res.changes.map((c) => `- ${c.name}: ${brl(c.oldPrice)} → ${brl(c.newPrice)}`);
        if (!a.confirmar) {
          return text([`PRÉVIA — nada foi alterado. ${res.changes.length} itens:`, ...lines, "", "Confirme com o usuário e chame de novo com confirmar: true."].join("\n"));
        }
        await ctx.audit("cardapio_reajustar_precos", `Reajustou ${res.changes.length} itens em ${a.percentual > 0 ? "+" : ""}${a.percentual}%`);
        return text([`Preços atualizados (${res.changes.length} itens):`, ...lines].join("\n"));
      }),
  );

  server.registerTool(
    "cardapio_link_fotos",
    {
      title: "Link para enviar fotos",
      description:
        "Gera um link (válido por 24 h) onde o usuário escolhe, do celular, a foto de cada item do cardápio. Entregue o link ao usuário — fotos não podem ser enviadas pelo chat.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(async () => {
        const rows = await listMenu(est);
        const missing = rows.filter((r) => !r.photo).length;
        const url = photoLinkUrl(await signPhotoLinkToken(est, ctx.connectionId));
        return text(
          [
            `Link para enviar as fotos (vale 24 h): ${url}`,
            `${missing} item(ns) sem foto de ${rows.length}.`,
            "Na página, o usuário toca em cada item e escolhe a foto da galeria; ela é salva na hora.",
          ].join("\n"),
        );
      }),
  );

  server.registerTool(
    "cardapio_adicionais",
    {
      title: "Adicionais de um item",
      description:
        "Define os grupos de adicionais/opções de um item (ex.: Tamanho: Pequeno/Grande +R$5; Adicionais: Bacon +R$4). SUBSTITUI os grupos atuais; grupos: [] remove todos.",
      inputSchema: { itemId: z.string().min(1), grupos: z.array(groupSchema).max(10) },
    },
    ({ itemId, grupos }) =>
      guard(async () => {
        await ctx.assertWriteBudget();
        const ok = await setItemOptionGroups(est, itemId, toGroups(grupos));
        if (!ok) throw new McpUserError("Item não encontrado neste estabelecimento.");
        await ctx.audit("cardapio_adicionais", `Definiu ${grupos.length} grupo(s) de adicionais no item ${itemId}`);
        return text("Adicionais atualizados.");
      }),
  );
}
