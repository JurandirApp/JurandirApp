import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { prisma } from "@/lib/db/prisma";
import { McpUserError, type McpCtx } from "./context";
import { mcpBaseUrl } from "./oauth";
import { registerMenuTools } from "./tools/menu";

export const MCP_INSTRUCTIONS = [
  "Você está conectado ao painel de UM estabelecimento (bar/restaurante) no Jurandir — o do login usado na conexão.",
  "Use as ferramentas para cadastrar e editar o cardápio, mandar fotos dos itens (via link) e consultar o bar.",
  "Ferramentas que criam em lote, apagam ou reajustam preços funcionam em duas etapas: chame sem `confirmar` para receber a prévia, MOSTRE a prévia ao usuário e só chame de novo com `confirmar: true` depois do ok explícito dele.",
  "Ao ler um cardápio por foto, confira preços e nomes com o usuário antes de confirmar.",
  "Fotos dos itens não passam pelo chat: use `cardapio_link_fotos` e entregue o link ao usuário.",
  "Este conector NÃO acessa pagamento, contas de recebimento, taxas, estornos, senha nem exclusão de conta. Se pedirem isso, explique que deve ser feito no painel ou no app do Jurandir.",
  "Responda em português, de forma curta.",
].join("\n");

/** Resultado de texto simples. */
export function text(s: string): CallToolResult {
  return { content: [{ type: "text", text: s }] };
}

/** Converte McpUserError em resultado de erro legível (não 500). */
export async function guard(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof McpUserError) return { isError: true, content: [{ type: "text", text: e.message }] };
    console.error("[mcp] tool error", e);
    return { isError: true, content: [{ type: "text", text: "Erro inesperado. Tente de novo em instantes." }] };
  }
}

/** Um servidor novo por requisição (modo stateless). */
export function buildMcpServer(ctx: McpCtx): McpServer {
  const server = new McpServer(
    { name: "jurandir", title: "Jurandir — estabelecimento", version: "1.0.0" },
    { instructions: MCP_INSTRUCTIONS },
  );

  server.registerTool(
    "estabelecimento_info",
    {
      title: "Dados do estabelecimento",
      description: "Mostra qual estabelecimento está conectado (nome, cidade, link do cardápio e nº de itens).",
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(async () => {
        const est = await prisma.establishment.findUnique({
          where: { id: ctx.establishmentId },
          select: { name: true, slug: true, city: true, neighborhood: true },
        });
        if (!est) throw new McpUserError("Estabelecimento não encontrado.");
        const items = await prisma.menuItem.count({ where: { establishmentId: ctx.establishmentId } });
        const place = [est.neighborhood, est.city].filter(Boolean).join(", ");
        return text(
          `${est.name}${place ? ` — ${place}` : ""}\nCardápio: ${mcpBaseUrl()}/${est.slug}\nItens cadastrados: ${items}`,
        );
      }),
  );

  registerMenuTools(server, ctx);
  return server;
}
