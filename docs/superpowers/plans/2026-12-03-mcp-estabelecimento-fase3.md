# MCP do estabelecimento — Fase 3 (mesas/QR, chamados, cozinha, perfil) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Pelo assistente, o dono gerencia mesas e QR (criar, remover, link do display, personalizar, rastreio do dia), atende chamados de garçom, ajusta horário da cozinha e edita o perfil do bar (logo/capa pelo link de envio).

**Architecture:** Novos módulos `lib/mcp/tools/tables.ts`, `lib/mcp/tools/calls.ts`, `lib/mcp/tools/kitchen.ts`, `lib/mcp/tools/profile.ts`, registrados em `buildMcpServer`. Reaproveita `lib/db/qr.ts`, `lib/domain/qr-batch.ts`, `lib/domain/qr-tent.ts`, `lib/auth/print-link.ts`, `lib/db/tracking.ts`, `lib/db/help.ts`, `lib/db/kitchen.ts`, `lib/domain/schedule.ts`. Perfil grava via nova `patchEstProfile` em `lib/db/mcp-ops.ts`. Página `/fotos` ganha "Logo e capa".

**Spec:** `docs/superpowers/specs/2026-12-02-mcp-estabelecimento-design.md` (§5 Mesas e QR, Chamados, Cozinha, Perfil; §6 link de fotos "Também permite logo/capa").

## Global Constraints

- `establishmentId` só do token; toda escrita: `assertWriteBudget` antes, `audit` depois.
- Perfil pelo MCP **não** altera taxa de serviço (`serviceFeePct` = taxa → fora do conector), nem raio, nem nada de pagamento.
- Horário: mesmo formato do painel (`normalizeWeekly`, 7 dias, até 2 janelas/dia, "HH:MM"); salvar horário do bar recalcula `hours` (texto) e `dayStartHour` como `saveProfileAction`.
- Cozinha: não existe "fechar agora" no produto — só horário + categorias da cozinha. Ferramenta informa se está aberta agora.
- Rastreio de mesa não devolve telefone de cliente.
- Remover mesa é destrutivo: prévia + `confirmar`.
- Link do display: `signPrintToken` (30 min), URL `${base}${prefix}/painel/qr-lote?t=…`.
- Logo/capa pelo link de fotos: pasta `jurandir/logos/<est>` e `jurandir/covers/<est>`, URL validada como em `isOwnMenuPhotoUrl`.
- Sem mudança de banco.

## Review Focus

1. Mesa/chamado/item de outro bar → não encontrado / sem efeito.
2. Horário inválido (25:00, fecha antes de abrir conforme regra do `normalizeWeekly`, 3 janelas) → erro claro, nada gravado.
3. Perfil sem nenhum campo → erro; nome vazio → erro; taxa de serviço não existe no schema da ferramenta.
4. Lote de mesas > 200 ou rótulo > limite → erro; repetidos pulados e contados.
5. Upload de logo/capa com URL de outra pasta/bar → recusado.

---

### Task 1: Mesas e QR — `mesas_listar`, `mesas_criar` (lote), `mesas_remover` (prévia/confirmar), `mesas_link_display` (mesa?), `mesas_personalizar_display`, `mesas_rastreio` (dia, mesa?). Tests `tests/mcp/tools-tables.test.ts`.

### Task 2: Chamados — `chamados_pendentes`, `chamado_atendido` (id). Tests `tests/mcp/tools-calls.test.ts`.

### Task 3: Cozinha — `cozinha_status` (aberta agora, horário, categorias), `cozinha_configurar` (horario?, categorias?). Tests `tests/mcp/tools-kitchen.test.ts`.

### Task 4: Perfil — `perfil_ver`, `perfil_editar` (nome, slogan, descricao, endereco, horario, telefone, email, site, whatsapp, instagram), `perfil_link_imagens` (link de fotos com foco em logo/capa). `patchEstProfile` em `lib/db/mcp-ops.ts`. `/fotos` ganha seção Logo/Capa: `signEstImageUploadByLinkAction(t, kind)` e `saveEstImageByLinkAction(t, kind, url)` em `lib/actions/photo-link.ts`, `isOwnEstImageUrl` em `lib/mcp/photo-link.ts`. Tests `tests/mcp/tools-profile.test.ts`, `tests/mcp/photo-link.test.ts`.

### Task 5: Registro + instruções + tools/list sem nada proibido (`tests/mcp/mcp-route.test.ts`).
