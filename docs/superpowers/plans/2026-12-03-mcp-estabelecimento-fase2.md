# MCP do estabelecimento — Fase 2 (pedidos, vendas, impressora) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** O dono do bar acompanha pedidos (em andamento, anteriores, detalhe), marca pronto/entregue, pergunta vendas e cuida da impressora pelo assistente.

**Architecture:** Novos módulos `lib/mcp/tools/orders.ts`, `lib/mcp/tools/sales.ts`, `lib/mcp/tools/printer.ts`, registrados em `buildMcpServer`. Dados via funções escopadas por `establishmentId` em `lib/db/mcp-ops.ts`, reaproveitando `listPanelOrders`, `toPanelOrder`, `periodRange`, `markItemReady`, `enqueueOrderReprint`, `enqueueTestJob`. Mesmo padrão da Fase 1: `guard`, `ctx.audit` em toda escrita, `ctx.assertWriteBudget` antes.

**Tech Stack:** Next.js 16, Prisma, `@modelcontextprotocol/sdk` 1.32, zod, vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-mcp-estabelecimento-design.md` (§5 Pedidos, Impressora; §8 ordem de entrega item 2).

## Global Constraints

- `establishmentId` sempre do token (`ctx.establishmentId`), nunca de argumento.
- Nada de pagamento: não expor gateway, id de transação, dados de cartão, CPF, telefone do cliente nem token do agente de impressão (só "configurado: sim/não").
- Vendas batem com o painel (`KpisSection`): pedido conta como venda se status ≠ `AWAITING_PAYMENT`; valor = Σ qty × unitPrice dos itens; período pelo `dayStartHour` do bar (`periodRange`).
- Período personalizado: no máximo 31 dias.
- Toda escrita: `assertWriteBudget` antes, `audit` depois.
- Sem mudança de banco nesta fase.

## Review Focus

1. Pedido de outro bar por código/número → "não encontrado" em detalhe, entregue, item pronto e reimprimir.
2. Marcar entregue um pedido aguardando pagamento → recusado (não pode concluir pedido não pago).
3. Item pronto com módulo do garçom desligado ou quantidade maior que a em preparo → mensagem clara, sem gravar.
4. Período personalizado invertido, malformado ou > 31 dias → erro claro, nenhuma consulta.
5. Impressora de outro bar no teste/configuração → "não encontrada".

---

### Task 1: Pedidos

**Files:** Modify `lib/db/panel.ts` (listPanelOrders ganha `status?`); Create `lib/db/mcp-ops.ts`, `lib/mcp/tools/orders.ts`, `lib/mcp/period-arg.ts`; Test `tests/mcp/tools-orders.test.ts`, `tests/mcp/mcp-ops.test.ts`.

**Interfaces — Produces:**
- `periodArgSchema` (zod: `periodo: "hoje"|"ontem"|"7dias"|"personalizado"`, `de?`, `ate?` YYYY-MM-DD) e `resolvePeriod(est, args): Promise<{from,to,label}>` (lança `McpUserError` se inválido / > 31 dias).
- `findEstOrder(est, ref: string)` — ref = código ou número (`#123`/`123`), escopado; `null` se não achar.
- `deliverEstOrder(est, orderId): Promise<boolean>` — `updateMany` com `status: IN_PRODUCTION`.
- Tools: `pedidos_em_andamento`, `pedidos_listar` (período), `pedido_detalhe` (ref), `pedido_marcar_entregue` (ref), `pedido_item_pronto` (ref, itemId, qtd).

Tests: em andamento lista só IN_PRODUCTION do bar; listar por período chama `listPanelOrders(est, range)`; detalhe de outro bar → não encontrado; entregue aguardando pagamento → erro sem audit; entregue ok → audit; item pronto `ok:false` → erro; período > 31 dias → erro.

### Task 2: Vendas

**Files:** Create `lib/mcp/tools/sales.ts`, `lib/mcp/sales-summary.ts`; Test `tests/mcp/sales-summary.test.ts`.

**Produces:** `summarizeSales(orders: PanelOrder[]) → { revenue, count, avgTicket, byPay, top: {name, qty, revenue}[], awaiting }`; tool `vendas_resumo` (período).

Tests: aguardando não conta; valor = Σ itens; top ordena por quantidade; método de pagamento agrupado.

### Task 3: Impressora

**Files:** Modify `lib/db/mcp-ops.ts`; Create `lib/mcp/tools/printer.ts`; Test `tests/mcp/tools-printer.test.ts`.

**Produces:** `printStats(est, range)`, `configurePrinter(est, id, patch)`, `setAutoPrint(est, on)`; tools `impressora_status` (período: impressas/falhas/pendentes, falhas com erro, impressoras e roteamento, agente configurado sim/não, alerta se há pendente > 2 min), `impressora_reimprimir` (ref), `impressora_teste` (impressoraId?), `impressora_configurar` (impressoraId, categorias?, pedidoCompleto?, padrao?, ativa?) e `impressao_automatica` (ligada).

Tests: status não vaza token; reimprimir pedido de outro bar → não encontrado; teste com impressora de outro bar → não encontrada; configurar categoria fora da lista → erro; padrão desmarca as outras.

### Task 4: Registro e textos

**Files:** Modify `lib/mcp/server.ts` (registrar + instruções), `messages/*` se preciso; Test `tests/mcp/mcp-route.test.ts` (tools/list inclui as novas e nenhuma de pagamento/senha).
