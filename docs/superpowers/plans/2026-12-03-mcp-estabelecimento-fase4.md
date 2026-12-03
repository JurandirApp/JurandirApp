# MCP do estabelecimento — Fase 4 (garçons por convite, nota fiscal) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Pelo assistente, o dono lista/convida/remove garçons (o garçom define a própria senha num link) e cuida da nota fiscal: relatório com links de planilha/PDF, marcar notas emitidas e emitir a nota de um pedido com confirmação.

**Spec:** `docs/superpowers/specs/2026-12-02-mcp-estabelecimento-design.md` (§5 Garçons, Nota fiscal; §6 Convite de garçom; §7 WaiterInvite).

## Global Constraints

- Senha de garçom NUNCA passa pela IA: o convite é um link (24 h, uso único) onde o garçom escolhe login e senha.
- Convite guardado só como hash; aceitar é atômico (marca usado + cria usuário na mesma transação); preso à conexão (desconectar a IA ou trocar a senha do bar invalida convites pendentes).
- Garçom criado tem `role: WAITER` (nunca ESTABLISHMENT/ADMIN).
- Remover garçom é destrutivo: prévia + `confirmar`.
- Nota fiscal: nada de configuração fiscal (certificado, CSC, token) pelo MCP. Emitir só pedido pago, do bar, com `confirmar`; o sistema já não emite duas notas válidas.
- Links do relatório: token próprio (`pur: "nf-report"`, 30 min, bar + período), aceito pela rota CSV e pela página de impressão; sessão continua valendo.
- Banco: tabela `WaiterInvite` (aditiva) no mesmo SQL da Fase 1 (ainda não aplicado).

## Review Focus

1. Convite reusado, vencido, de conexão revogada, ou login já existente → erro claro, nenhum usuário criado.
2. Aceitar convite cria WAITER do bar do convite (não de outro), com a senha do formulário.
3. Garçom/pedido de outro bar → não encontrado.
4. Emitir nota de pedido aguardando pagamento / modo fiscal desligado → recusado, nada emitido.
5. Token do relatório de um bar/período não abre outro bar nem outro período.

### Task 1: WaiterInvite + ferramentas de garçom (`garcons_listar`, `garcom_convidar`, `garcom_remover`)
### Task 2: Página `/convite-garcom` + `acceptWaiterInviteAction`
### Task 3: Nota fiscal (`nf_relatorio`, `nf_marcar_emitidas`, `nf_emitir`) + token do relatório
### Task 4: Registro, instruções, tools/list
