import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createQrSpotsBatch, deleteQrSpot, listQrSpots } from "@/lib/db/qr";
import { getEstQrTent, setEstQrTent } from "@/lib/db/mcp-ops";
import { listTableDetail, listTableTracking } from "@/lib/db/tracking";
import { QR_BATCH_MAX, QR_LABEL_MAX, rangeLabels, validateBatchLabels } from "@/lib/domain/qr-batch";
import { normalizeQrTentConfig, QR_TENT_LIMITS } from "@/lib/domain/qr-tent";
import { brDateTime } from "@/lib/domain/invoice-report";
import { signPrintToken } from "@/lib/auth/print-link";
import { McpUserError, type McpCtx } from "../context";
import { guard, text } from "../result";
import { mcpBaseUrl } from "../oauth";
import { brl } from "./menu";

/** "AAAA-MM-DD" de hoje no fuso de Brasília (UTC-3). */
export function todayBr(nowMs = Date.now()): string {
  return new Date(nowMs - 3 * 3_600_000).toISOString().slice(0, 10);
}

const TENT_FIELDS = {
  titulo1: "headline1",
  titulo2: "headline2",
  balao: "bubble",
  endereco: "address",
  horario: "hours",
} as const;

export function registerTableTools(server: McpServer, ctx: McpCtx): void {
  const est = ctx.establishmentId;

  server.registerTool(
    "mesas_listar",
    {
      title: "Listar mesas (QR)",
      description: "Lista as mesas/guarda-sóis cadastrados (cada um tem seu QR Code).",
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(async () => {
        const spots = await listQrSpots(est);
        if (!spots.length) return text("Nenhuma mesa cadastrada.");
        return text([`${spots.length} mesa(s):`, ...spots.map((s) => `- ${s.label} (id ${s.id})`)].join("\n"));
      }),
  );

  server.registerTool(
    "mesas_criar",
    {
      title: "Criar mesas",
      description: `Cria mesas/guarda-sóis (cada um ganha um QR). Informe uma lista de nomes OU uma faixa (prefixo + de/ate, ex.: Mesa 1 a 20). Máx. ${QR_BATCH_MAX} por vez; nomes já existentes são pulados.`,
      inputSchema: {
        nomes: z.array(z.string()).max(QR_BATCH_MAX).optional(),
        prefixo: z.string().max(40).optional().describe('Ex.: "Mesa" ou "Guarda-sol"'),
        de: z.number().int().min(0).optional(),
        ate: z.number().int().min(0).optional(),
        zerosAEsquerda: z.boolean().optional().describe('"Mesa 01" em vez de "Mesa 1"'),
      },
    },
    ({ nomes, prefixo, de, ate, zerosAEsquerda }) =>
      guard(async () => {
        let raw: string[] | null;
        if (nomes?.length) raw = nomes;
        else if (de !== undefined && ate !== undefined) {
          raw = rangeLabels(prefixo ?? "", de, ate, zerosAEsquerda ?? false);
          if (!raw) throw new McpUserError(`Faixa inválida (de ≤ ate, no máximo ${QR_BATCH_MAX} mesas).`);
        } else throw new McpUserError("Informe nomes ou uma faixa (de/ate).");
        const labels = validateBatchLabels(raw);
        if (!labels) throw new McpUserError(`Nomes inválidos: até ${QR_BATCH_MAX} por vez e ${QR_LABEL_MAX} caracteres cada.`);
        await ctx.assertWriteBudget();
        const r = await createQrSpotsBatch(est, labels);
        if (r.created) await ctx.audit("mesas_criar", `Criou ${r.created} mesa(s): ${labels.slice(0, 20).join(", ")}${labels.length > 20 ? "…" : ""}`);
        return text(
          `${r.created} criada(s)${r.skipped ? `, ${r.skipped} já existia(m) ou repetida(s)` : ""}. Para imprimir os QR, use mesas_link_display.`,
        );
      }),
  );

  server.registerTool(
    "mesas_remover",
    {
      title: "Remover mesas",
      description: "Remove mesas (o QR delas para de funcionar). Sem confirmar → prévia; com confirmar: true → remove.",
      inputSchema: { ids: z.array(z.string().min(1)).min(1).max(QR_BATCH_MAX), confirmar: z.boolean().optional() },
      annotations: { destructiveHint: true },
    },
    ({ ids, confirmar }) =>
      guard(async () => {
        const mine = (await listQrSpots(est)).filter((s) => ids.includes(s.id));
        if (!mine.length) throw new McpUserError("Nenhuma dessas mesas é deste estabelecimento.");
        const names = mine.map((s) => s.label).join(", ");
        if (!confirmar) {
          return text(`PRÉVIA — nada foi removido. Serão removidas ${mine.length} mesa(s): ${names}. O QR impresso delas deixa de funcionar. Com o ok do usuário, chame de novo com confirmar: true.`);
        }
        await ctx.assertWriteBudget();
        for (const s of mine) await deleteQrSpot(s.id, est);
        await ctx.audit("mesas_remover", `Removeu ${mine.length} mesa(s): ${names}`);
        return text(`Removidas ${mine.length} mesa(s): ${names}.`);
      }),
  );

  server.registerTool(
    "mesas_link_display",
    {
      title: "Link para imprimir os QR",
      description: "Gera um link (válido por 30 min) da página de impressão dos displays de mesa com QR, onde dá pra imprimir ou salvar em PDF. Opcional: só uma mesa.",
      inputSchema: { mesa: z.string().max(80).optional() },
    },
    ({ mesa }) =>
      guard(async () => {
        const params = new URLSearchParams({ t: await signPrintToken(est) });
        if (mesa?.trim()) params.set("mesa", mesa.trim());
        await ctx.audit("mesas_link_display", `Gerou link de impressão dos QR${mesa ? ` (${mesa})` : ""}`);
        return text(`Link para imprimir os displays (válido por 30 min):\n${mcpBaseUrl()}/painel/qr-lote?${params}`);
      }),
  );

  server.registerTool(
    "mesas_personalizar_display",
    {
      title: "Personalizar o display de mesa",
      description:
        "Muda os textos do display impresso com o QR (título linha 1 e 2, balão, endereço, horário), se mostra o nome da mesa e a logo, e o fundo da logo (#rrggbb ou transparent). Texto vazio volta ao padrão. Só os campos informados mudam.",
      inputSchema: {
        titulo1: z.string().max(QR_TENT_LIMITS.headline1).optional(),
        titulo2: z.string().max(QR_TENT_LIMITS.headline2).optional(),
        balao: z.string().max(QR_TENT_LIMITS.bubble).optional(),
        endereco: z.string().max(QR_TENT_LIMITS.address).optional().describe("Até 3 linhas"),
        horario: z.string().max(QR_TENT_LIMITS.hours).optional().describe("Até 3 linhas"),
        mostrarMesa: z.boolean().optional(),
        mostrarLogo: z.boolean().optional(),
        fundoLogo: z
          .string()
          .regex(/^(#[0-9a-fA-F]{6}|transparent)$/, "Use #rrggbb (ex.: #ffffff) ou transparent")
          .optional(),
      },
    },
    (args) =>
      guard(async () => {
        const cur = normalizeQrTentConfig(await getEstQrTent(est)) as Record<string, unknown>;
        const next: Record<string, unknown> = { ...cur };
        for (const [k, field] of Object.entries(TENT_FIELDS)) {
          const v = args[k as keyof typeof TENT_FIELDS];
          if (v !== undefined) next[field] = v;
        }
        if (args.mostrarMesa !== undefined) next.showLabel = args.mostrarMesa;
        if (args.mostrarLogo !== undefined) next.showLogo = args.mostrarLogo;
        if (args.fundoLogo !== undefined) next.logoBg = args.fundoLogo;
        const cfg = normalizeQrTentConfig(next);
        await ctx.assertWriteBudget();
        await setEstQrTent(est, cfg);
        await ctx.audit("mesas_personalizar_display", `Display: ${JSON.stringify(cfg).slice(0, 300)}`);
        return text("Display atualizado. Veja como ficou pelo mesas_link_display.");
      }),
  );

  server.registerTool(
    "mesas_rastreio",
    {
      title: "Rastreio das mesas",
      description: "Movimento por mesa num dia (pedidos pagos): clientes, pedidos, faturamento e último pedido. Com 'mesa', mostra os clientes e pedidos dela.",
      inputSchema: {
        dia: z.string().optional().describe("AAAA-MM-DD (padrão: hoje)"),
        mesa: z.string().max(80).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ dia, mesa }) =>
      guard(async () => {
        const day = (dia ?? todayBr()).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T03:00:00Z`))) {
          throw new McpUserError("Dia inválido; use AAAA-MM-DD.");
        }
        if (mesa?.trim()) {
          const d = await listTableDetail(est, day, mesa.trim());
          if (!d.orderCount) return text(`${d.label}: nenhum pedido pago em ${day}.`);
          const lines = [`${d.label} em ${day}: ${d.customers} cliente(s), ${d.orderCount} pedido(s), ${brl(d.total)}`];
          for (const c of d.clients) {
            lines.push(`• ${c.name || "Cliente"} — ${c.orderCount} pedido(s), ${brl(c.total)}`);
            for (const o of c.orders) {
              const { time } = brDateTime(o.placedAt);
              lines.push(`  - #${o.number} ${time} · ${o.items.map((i) => `${i.qty}x ${i.name}`).join(", ")} · ${brl(o.total)}${o.deliveredAt ? " · entregue" : ""}${o.waiter ? ` · ${o.waiter}` : ""}`);
            }
          }
          return text(lines.join("\n"));
        }
        const { tables } = await listTableTracking(est, day);
        const used = tables.filter((t) => t.orderCount > 0);
        if (!used.length) return text(`Nenhum pedido pago por mesa em ${day}.`);
        return text(
          [
            `Mesas em ${day}:`,
            ...used.map((t) => `- ${t.label}: ${t.customers} cliente(s) · ${t.orderCount} pedido(s) · ${brl(t.revenue)}${t.lastOrderAt ? ` · último ${brDateTime(t.lastOrderAt).time}` : ""}`),
          ].join("\n"),
        );
      }),
  );
}
