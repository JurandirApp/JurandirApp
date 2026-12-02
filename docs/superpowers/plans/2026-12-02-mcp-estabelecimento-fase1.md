# MCP do estabelecimento — Fase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Conector MCP remoto em `https://jurandir.app.br/api/mcp`, com login OAuth do estabelecimento, ferramentas de cardápio, link de envio de fotos e aba "Conexões com IA" no painel.

**Architecture:** OAuth 2.1 próprio (descoberta + registro dinâmico + PKCE + refresh rotativo) em rotas Next.js; access token = JWT HS256 (AUTH_SECRET) amarrado a uma `McpConnection` no banco (revogável). O endpoint MCP usa o SDK oficial em modo **stateless** (um `McpServer` novo por requisição, respostas JSON). Cada ferramenta recebe um `McpCtx` com o `establishmentId` do token e grava `McpAuditLog` quando altera algo.

**Tech Stack:** Next.js 16 (app router, next-intl), Prisma/Neon, jose, zod 3.25, `@modelcontextprotocol/sdk` (novo), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-mcp-estabelecimento-design.md`

## Global Constraints

- Banco: só SQL **aditivo** em `docs/migrations/2026-12-02-mcp.sql`, aplicado com o helper `$TEMP/neon-sql.mjs`; **sem `prisma db push`**. Depois, `npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script` tem que sair vazio.
- O login do conector só aceita `role === "ESTABLISHMENT"` com `establishmentId`; ADMIN e WAITER recusados.
- Toda ferramenta usa `ctx.establishmentId` (do token); nenhuma recebe id de estabelecimento.
- Nenhuma ferramenta de: senha, excluir conta, pagamento/gateways/taxas/estornos, config fiscal, token da impressora.
- Ferramentas destrutivas/em massa: `annotations.destructiveHint: true` + duas etapas (`confirmar` ausente/false → prévia, nada gravado; `confirmar: true` → aplica).
- Base URL pública: `process.env.APP_BASE_URL ?? "https://jurandir.app.br"` (sem barra final). Resource do MCP = `${base}/api/mcp`.
- Access token 1 h; refresh 90 dias, rotativo (cada uso gera um novo e invalida o anterior); código de autorização 5 min, uso único; link de fotos 24 h.
- Segredos (refresh token, código) guardados só como **SHA-256 hex**.
- Textos visíveis ao usuário em pt/en/es (`messages/*.json`, editar por inserção de texto — os arquivos não são JSON canônico; não re-serializar).
- Limite: no máximo **60 chamadas que alteram** por conexão por minuto (contadas no `McpAuditLog`); excedeu → erro "Muitas alterações seguidas; aguarde um minuto".
- `npm install` é do usuário (disco C: cheio): Task 1 começa pedindo `npm install @modelcontextprotocol/sdk`.

## Review Focus

1. Cliente OAuth com `redirect_uri` diferente do registrado (ou `http://` não-localhost) → recusado no authorize e no token (teste na Task 3).
2. Refresh token reusado depois de rotacionado → falha **e** revoga a conexão (sinal de vazamento) (teste na Task 3).
3. Conexão revogada / senha trocada → o próximo `tools/call` responde 401 com `WWW-Authenticate` (teste nas Tasks 4 e 8).
4. Id de item de outro bar passado a editar/apagar/disponibilidade → nada muda, resposta diz "não encontrado" (teste na Task 5).
5. Link de fotos com URL de imagem fora da pasta Cloudinary do bar (`jurandir/menu/<estId>`) → recusado (teste na Task 6).

---

### Task 1: Banco + núcleo OAuth (tokens, hashes, conexões)

**Files:**
- Create: `docs/migrations/2026-12-02-mcp.sql`
- Modify: `prisma/schema.prisma` (models abaixo + relação em `Establishment`)
- Create: `lib/mcp/oauth.ts`
- Test: `tests/mcp/oauth.test.ts`

**Interfaces:**
- Produces (em `lib/mcp/oauth.ts`):
  - `mcpBaseUrl(): string`, `mcpResource(): string`
  - `sha256Hex(s: string): string`, `randomToken(bytes = 32): string` (base64url)
  - `verifyPkceS256(verifier: string, challenge: string): boolean`
  - `isAllowedRedirectUri(uri: string): boolean` — `https:` qualquer host, ou `http:` só `localhost`/`127.0.0.1`
  - `signMcpAccessToken(connectionId: string, establishmentId: string): Promise<string>` — JWT HS256, claims `{ pur: "mcp", est }`, `sub = connectionId`, `aud = mcpResource()`, exp 3600 s
  - `verifyMcpAccessToken(token: string): Promise<{ connectionId: string; establishmentId: string } | null>`
  - `revokeAllMcpConnections(establishmentId: string): Promise<number>`

Models (Prisma; SQL equivalente idempotente com `CREATE TABLE IF NOT EXISTS` + índices + FKs `ON DELETE CASCADE`):
- `McpClient { id String @id @default(cuid()); name String; redirectUris String[]; createdAt DateTime @default(now()) }`
- `McpAuthCode { id cuid; codeHash String @unique; clientId; establishmentId; userId; redirectUri; codeChallenge; expiresAt DateTime; usedAt DateTime?; createdAt }`
- `McpConnection { id cuid; establishmentId (FK Establishment cascade); clientId (FK McpClient cascade); clientName String; refreshHash String @unique; prevRefreshHash String? @unique; refreshExpiresAt DateTime; createdAt; lastUsedAt DateTime?; revokedAt DateTime?; @@index([establishmentId]) }`
- `McpAuditLog { id cuid; connectionId (FK cascade); establishmentId; tool String; summary String; createdAt; @@index([connectionId, createdAt]) @@index([establishmentId, createdAt]) }`
- (`WaiterInvite` fica para a Fase 4.)

- [ ] **Step 1:** Pedir ao usuário: `npm install @modelcontextprotocol/sdk` em `jurandir-perf`. Conferir `node_modules/@modelcontextprotocol/sdk/package.json` (versão ≥ 1.24) e que exista `dist/esm/server/webStandardStreamableHttp.js`; anotar no ledger se o nome do transporte for outro.
- [ ] **Step 2: Testes que falham** em `tests/mcp/oauth.test.ts`:
  - `verifyPkceS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM") === true` (vetor da RFC 7636); com verifier trocado → false.
  - `isAllowedRedirectUri`: `https://claude.ai/api/mcp/auth_callback` true; `http://localhost:6274/cb` true; `http://evil.com/cb` false; `javascript:alert(1)` false; `"lixo"` false.
  - `signMcpAccessToken("c1","e1")` → `verifyMcpAccessToken` devolve `{connectionId:"c1", establishmentId:"e1"}`; um `signSession` comum (sem `pur`) → null; token adulterado → null.
  - `sha256Hex("abc")` = `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.
- [ ] **Step 3:** `npx vitest run tests/mcp/oauth.test.ts` → FAIL (módulo inexistente).
- [ ] **Step 4:** Implementar `lib/mcp/oauth.ts` (crypto do Node + jose; `AUTH_SECRET` como em `lib/auth/jwt.ts`). `revokeAllMcpConnections` = `updateMany({ where:{establishmentId, revokedAt:null}, data:{revokedAt:new Date()} })`.
- [ ] **Step 5:** Schema + SQL; aplicar o SQL no Neon; `npx prisma generate`; diff do schema vazio.
- [ ] **Step 6:** Testes passam; `npx tsc --noEmit` limpo (ignorar `.next/` velho).
- [ ] **Step 7:** Commit `feat(mcp): banco e núcleo OAuth`.

### Task 2: Descoberta OAuth + registro dinâmico de cliente

**Files:**
- Create: `app/.well-known/oauth-protected-resource/route.ts`, `app/.well-known/oauth-protected-resource/api/mcp/route.ts` (mesmo conteúdo), `app/.well-known/oauth-authorization-server/route.ts`
- Create: `app/api/mcp/oauth/register/route.ts`
- Test: `tests/mcp/oauth-discovery.test.ts`

**Interfaces:**
- Consumes: `mcpBaseUrl`, `mcpResource`, `isAllowedRedirectUri`.
- Produces: endpoints `${base}/api/mcp/oauth/authorize`, `${base}/api/mcp/oauth/token`, `${base}/api/mcp/oauth/register`.

Conteúdo fixo:
- protected-resource: `{ resource: mcpResource(), authorization_servers: [base], bearer_methods_supported: ["header"], scopes_supported: ["estabelecimento"] }`
- authorization-server: `{ issuer: base, authorization_endpoint, token_endpoint, registration_endpoint, response_types_supported:["code"], grant_types_supported:["authorization_code","refresh_token"], code_challenge_methods_supported:["S256"], token_endpoint_auth_methods_supported:["none"], scopes_supported:["estabelecimento"] }`
- register (POST JSON): exige `redirect_uris` (1–10, todas `isAllowedRedirectUri`) → 201 `{ client_id, client_name, redirect_uris, token_endpoint_auth_method:"none", grant_types:["authorization_code","refresh_token"], response_types:["code"] }`; inválido → 400 `{ error:"invalid_redirect_uri" | "invalid_client_metadata" }`. `client_name` cortado em 80 chars, padrão "Assistente de IA".
- Todas com CORS `*` e `OPTIONS` 204 (padrão das rotas públicas).

- [ ] **Step 1: Testes que falham:** GET das duas metadatas devolve os campos acima com `APP_BASE_URL=https://jurandir.app.br`; register com `["https://claude.ai/api/mcp/auth_callback"]` → 201 e `prisma.mcpClient.create` chamado (mock `vi.hoisted`); com `["http://evil.com"]` → 400.
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar as rotas.
- [ ] **Step 4:** Testes passam. `npm run dev` e `curl -s localhost:3000/.well-known/oauth-authorization-server` devolve JSON (confere que o proxy de i18n não intercepta — o matcher já exclui caminhos com ponto; se interceptar, excluir `.well-known` no matcher do `proxy.ts`).
- [ ] **Step 5:** Commit `feat(mcp): descoberta OAuth e registro de cliente`.

### Task 3: Autorização (tela de login) + endpoint de token

**Files:**
- Create: `app/api/mcp/oauth/authorize/route.ts` (GET: valida e redireciona para a tela)
- Create: `app/[locale]/mcp/autorizar/page.tsx` + `components/mcp/AuthorizeForm.tsx`
- Create: `lib/mcp/authorize.ts` (lógica pura + DB) e `lib/actions/mcp-authorize.ts` (server action)
- Create: `app/api/mcp/oauth/token/route.ts`
- Modify: `messages/{pt,en,es}.json` (namespace `mcpAuth`)
- Test: `tests/mcp/authorize.test.ts`, `tests/mcp/token-route.test.ts`

**Interfaces:**
- Consumes: Task 1 helpers; `verifyPassword` (`lib/auth/password`); `prisma.user`.
- Produces:
  - `validateAuthorizeParams(p: URLSearchParams, client: {redirectUris:string[]} | null): { ok: true; params: AuthorizeParams } | { ok: false; error: string }` — exige `response_type=code`, `client_id` existente, `redirect_uri` ∈ `client.redirectUris`, `code_challenge` (43–128 chars) e `code_challenge_method=S256`; `state` e `resource` opcionais (se `resource` vier, tem que ser `mcpResource()`).
  - `type AuthorizeParams = { clientId; redirectUri; codeChallenge; state?: string }`
  - server action `authorizeMcpAction(params: AuthorizeParams, email: string, password: string): Promise<{ ok: true; redirectTo: string } | { ok: false; error: "invalidCredentials" | "notEstablishment" | "invalidRequest" }>` — revalida o cliente, confere senha, recusa `role !== "ESTABLISHMENT"` ou sem `establishmentId` com `notEstablishment`, cria `McpAuthCode` (5 min) e devolve `redirectUri?code=…&state=…`.
  - token route (POST `application/x-www-form-urlencoded`, também aceita JSON):
    - `grant_type=authorization_code` + `code`, `code_verifier`, `redirect_uri`, `client_id` → confere hash, não usado, não expirado, mesmo cliente/redirect, PKCE; marca `usedAt`; cria `McpConnection` (`clientName` = nome do cliente) com refresh novo → `{ access_token, token_type:"Bearer", expires_in:3600, refresh_token, scope:"estabelecimento" }`.
    - `grant_type=refresh_token` + `refresh_token`, `client_id` → conexão com esse hash, não revogada, não expirada → gira o refresh (novo hash, nova expiração 90 d), devolve tokens novos.
    - Erros RFC 6749: 400 `{ error: "invalid_grant" | "invalid_request" | "unsupported_grant_type" }`.

A tela `/[locale]/mcp/autorizar`: logo Jurandir, "**{cliente}** quer acessar o seu estabelecimento no Jurandir", lista curta do que ele poderá fazer (cardápio, pedidos, impressora…) e do que **não** poderá (pagamentos, senha, excluir conta), campos e-mail/senha, botão "Entrar e permitir", link "Cancelar" (redireciona com `error=access_denied`). Mobile-first, estilos do `LoginScreen` existente.

- [ ] **Step 1: Testes que falham:**
  - `validateAuthorizeParams`: redirect fora da lista → `{ok:false}`; sem `code_challenge` → false; `code_challenge_method=plain` → false; `resource` diferente → false; válido → `{ok:true}`.
  - `authorizeMcpAction`: senha errada → `invalidCredentials`; usuário ADMIN → `notEstablishment`; WAITER → `notEstablishment`; ESTABLISHMENT → `redirectTo` começa com o redirect e contém `code=` e `state=xyz`.
  - token: código válido + verifier certo → 200 com `access_token` que `verifyMcpAccessToken` aceita; mesmo código de novo → `invalid_grant`; verifier errado → `invalid_grant`; `redirect_uri` diferente → `invalid_grant`; código expirado → `invalid_grant`.
  - refresh: refresh válido → tokens novos e o hash salvo muda; **refresh antigo reusado → `invalid_grant` e a conexão fica `revokedAt` preenchido**; conexão revogada → `invalid_grant`.
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar (o authorize GET redireciona para `/${locale}/mcp/autorizar?<mesmos params>` com locale `pt` padrão; inválido → página de erro simples em texto, nunca redireciona para um `redirect_uri` não validado). Para detectar reuso do refresh: ao girar, mover o hash atual para `prevRefreshHash` (Task 1) e, se o token apresentado bater com `prevRefreshHash`, revogar.
- [ ] **Step 4:** Testes passam; lint limpo.
- [ ] **Step 5:** Commit `feat(mcp): autorização com login do estabelecimento e token`.

### Task 4: Endpoint MCP + autenticação + auditoria + limite

**Files:**
- Create: `app/api/mcp/route.ts`
- Create: `lib/mcp/context.ts`, `lib/mcp/server.ts`
- Test: `tests/mcp/mcp-route.test.ts`

**Interfaces:**
- Consumes: `verifyMcpAccessToken`; SDK (`McpServer` de `@modelcontextprotocol/sdk/server/mcp.js`; transporte web-standard stateless, `sessionIdGenerator: undefined`, `enableJsonResponse: true`).
- Produces:
  - `type McpCtx = { establishmentId: string; connectionId: string; audit(tool: string, summary: string): Promise<void>; assertWriteBudget(): Promise<void> }`
  - `authenticateMcp(req: Request): Promise<McpCtx | null>` — Bearer → JWT → conexão existe, não revogada, mesmo estabelecimento; atualiza `lastUsedAt` se > 5 min.
  - `buildMcpServer(ctx: McpCtx): McpServer` — registra as ferramentas (por enquanto só `estabelecimento_info`: nome, cidade, cozinha aberta/fechada); Tasks 5–6 adicionam as de cardápio aqui.
  - Sem token/inválido/revogado → 401 com `WWW-Authenticate: Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`.
  - `assertWriteBudget` conta `McpAuditLog` da conexão no último minuto; ≥ 60 → lança `McpUserError("Muitas alterações seguidas; aguarde um minuto.")`.
  - `McpUserError` (em `context.ts`): erros que viram resultado de ferramenta com `isError: true` e a mensagem em português (não 500).
- Instruções do servidor (campo `instructions` do MCP), em português: o que o conector faz, que é só do estabelecimento logado, que para criar/apagar/reajustar em massa deve mostrar a prévia ao usuário e só confirmar com o ok dele, e que pagamento/senha/conta não são acessíveis.

- [ ] **Step 1: Testes que falham:** sem Authorization → 401 com o header; token de conexão revogada → 401; token válido + `initialize` (JSON-RPC) → 200 com `serverInfo.name === "jurandir"`; `tools/list` contém `estabelecimento_info`; `assertWriteBudget` com 60 registros no último minuto lança.
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar. GET/DELETE em `/api/mcp` → 405 (stateless, sem SSE de sessão).
- [ ] **Step 4:** Testes passam. Teste manual: `npx @modelcontextprotocol/inspector` (o usuário roda se precisar instalar) contra `http://localhost:3000/api/mcp`, fluxo OAuth completo com um bar de teste, `tools/call estabelecimento_info` funciona.
- [ ] **Step 5:** Commit `feat(mcp): endpoint MCP autenticado`.

### Task 5: Ferramentas de cardápio

**Files:**
- Create: `lib/mcp/tools/menu.ts`
- Modify: `lib/db/menu.ts` (+ `patchMenuItem`, `setItemsActive`, `deleteMenuItems`, `renameCategory`)
- Modify: `lib/mcp/server.ts` (registrar)
- Test: `tests/mcp/tools-menu.test.ts`

**Interfaces:**
- Consumes: `McpCtx`, `McpUserError`, `upsertMenuItem`, `bulkAdjustPrices`, `listMenu`.
- Produces (em `lib/db/menu.ts`, todas escopadas por `establishmentId`):
  - `patchMenuItem(establishmentId: string, id: string, patch: Partial<{ name; description; price; oldPrice; category; subcategory; active; measure; unit; ncm; cest; cfop; origem; cstIcms; csosnIcms; cClassTrib; unidadeComercial }>): Promise<boolean>` (false = não encontrado)
  - `setItemsActive(establishmentId: string, ids: string[], active: boolean): Promise<number>`
  - `deleteMenuItems(establishmentId: string, ids: string[]): Promise<number>`
  - `renameCategory(establishmentId: string, from: string, to: string, level: "category" | "subcategory"): Promise<number>`
- Ferramentas (nomes exatos; descrições em português, curtas e claras para a IA):

| Ferramenta | Entrada (zod) | Comportamento |
|---|---|---|
| `cardapio_listar` | `{ categoria?: string; busca?: string }` | itens `{id, nome, preco, categoria, subcategoria, disponivel, temFoto, adicionais}`; também a lista de categorias/subcategorias existentes |
| `cardapio_criar_itens` | `{ itens: {nome, preco≥0, descricao?, categoria, subcategoria?, adicionais?: {grupo, obrigatorio?, max?, opcoes:{nome, preco?}[]}[]}[] (1–100); confirmar?: boolean }` | sem confirmar → prévia (lista formatada + avisos: preço 0, nome repetido com item existente); com `confirmar:true` → cria (subcategoria padrão = categoria), audita, devolve ids e sugere `cardapio_link_fotos` |
| `cardapio_editar_item` | `{ id; nome?; preco?; precoAntigo?; descricao?; categoria?; subcategoria?; ncm?; cest?; cfop?; origem?; cstIcms?; csosnIcms?; cClassTrib?; unidade? }` | `patchMenuItem`; "não encontrado" se for de outro bar |
| `cardapio_disponibilidade` | `{ ids (1–200); disponivel: boolean }` | `setItemsActive` |
| `cardapio_apagar_itens` | `{ ids (1–200); confirmar? }` | destrutiva, duas etapas (prévia lista os nomes) |
| `cardapio_reajustar_precos` | `{ categoria?; subcategoria?; ids?; percentual (-90..1000); arredondamento?: "exato"\|"final90"\|"final99"\|"inteiro"; incluirAdicionais?; confirmar? }` | resolve os ids pelo filtro; usa `bulkAdjustPrices` (`dryRun` = !confirmar); destrutiva |
| `cardapio_adicionais` | `{ itemId; grupos: {grupo, obrigatorio?, min?, max?, opcoes:{nome, preco?}[]}[] }` | substitui os grupos do item (via `upsertMenuItem` com os campos atuais + `optionGroups`) |
| `cardapio_renomear_categoria` | `{ de; para; nivel?: "categoria"\|"subcategoria" }` | `renameCategory` |

  Toda ferramenta que grava chama `ctx.assertWriteBudget()` antes e `ctx.audit(tool, resumo)` depois (ex.: "Criou 12 itens", "Apagou 2 itens: X, Y", "Reajustou 8 itens em +10%"). Ferramentas de leitura: `annotations.readOnlyHint: true`.

- [ ] **Step 1: Testes que falham** (prisma mockado com `vi.hoisted`, chamando o handler da ferramenta por um helper `callTool(server, name, args)` que usa o cliente em memória do SDK — `InMemoryTransport` — ou invoca o handler registrado):
  - `cardapio_criar_itens` sem `confirmar` → nenhum `create`, texto contém os nomes e preços; com `confirmar:true` → `create` chamado N vezes com `establishmentId` do ctx, `audit` chamado uma vez.
  - 101 itens → erro de validação.
  - `cardapio_editar_item` com id de outro bar (`updateMany` count 0) → resultado `isError` "não encontrado".
  - `cardapio_apagar_itens` sem confirmar → `deleteMany` não chamado; com confirmar → `deleteMany` com `where.establishmentId` do ctx.
  - `cardapio_reajustar_precos` sem confirmar → `bulkAdjustPrices` com `dryRun:true`.
  - `assertWriteBudget` estourado → nenhuma gravação.
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar. **Step 4:** Passam.
- [ ] **Step 5:** Commit `feat(mcp): ferramentas de cardápio`.

### Task 6: Link de envio de fotos

**Files:**
- Create: `lib/mcp/photo-link.ts`
- Create: `app/[locale]/fotos/page.tsx`, `components/mcp/PhotoUploadList.tsx`
- Create: `lib/actions/photo-link.ts`
- Modify: `lib/mcp/tools/menu.ts` (+ `cardapio_link_fotos`), `messages/{pt,en,es}.json` (namespace `photoLink`)
- Test: `tests/mcp/photo-link.test.ts`

**Interfaces:**
- Consumes: `signUpload`, `cloudinaryConfigured` (`lib/cloudinary`); `patchMenuItem`… (foto via `prisma.menuItem.updateMany({where:{id, establishmentId}, data:{photo}})`).
- Produces:
  - `signPhotoLinkToken(establishmentId: string, connectionId: string): Promise<string>` (JWT, `pur: "menu-photos"`, claims `est` e `cid`, 24 h) e `verifyPhotoLinkToken(t: string): Promise<{ establishmentId: string; connectionId: string } | null>`.
  - `photoLinkUrl(token: string, locale = "pt"): string` = `${base}/${locale}/fotos?t=${token}`.
  - `isOwnMenuPhotoUrl(url: string, establishmentId: string, cloudName: string): boolean` — exige `https://res.cloudinary.com/${cloudName}/image/upload/` e o caminho conter `/jurandir/menu/${establishmentId}/`.
  - server actions: `signPhotoUploadByLinkAction(t: string): Promise<SignedUpload | { error: string }>` (pasta `jurandir/menu/<estId>`), `savePhotoByLinkAction(t: string, itemId: string, url: string): Promise<{ ok: boolean }>` (valida token, `isOwnMenuPhotoUrl`, update escopado, grava `McpAuditLog` com `tool: "link_fotos"`, `connectionId` = `cid` do token, resumo "Foto de <item>").
  - Ferramenta `cardapio_link_fotos` `{ somenteSemFoto?: boolean = true }` → `{ url, expiraEm, itens: n }`.
- Página: cabeçalho com o nome do bar, "Toque em um item e escolha a foto", lista (sem foto primeiro; filtro "Todos | Sem foto"), cada item com miniatura/placeholder + botão "Escolher foto" (`<input type="file" accept="image/*">`), envio direto ao Cloudinary com a assinatura, estado enviando/ok/erro por item. Token inválido/expirado → mensagem "Este link expirou. Peça um novo ao assistente." Upload grande: reduzir no navegador para no máx. 1600 px antes de enviar (canvas) — mesmo comportamento do painel, se existir; senão enviar original.

- [ ] **Step 1: Testes que falham:** token assina/verifica e expira (mock de tempo); token de outra finalidade (sessão comum) → null; `isOwnMenuPhotoUrl` aceita a pasta do bar e recusa: outra pasta de bar, outro cloud, `http://`, domínio diferente; `savePhotoByLinkAction` com URL de outro bar → `{ok:false}` e sem update.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** Passam; teste manual no celular (dev tunnel ou preview) subindo 2 fotos.
- [ ] **Step 5:** Commit `feat(mcp): link de envio de fotos`.

### Task 7: Aba "Conexões com IA" no painel

**Files:**
- Modify: `components/panel/context.tsx` (`TabId` + `"ia"` com ícone `smart_toy`, antes de `"config"`), `components/panel/PanelApp.tsx`
- Create: `components/panel/sections/IaSection.tsx`, `lib/actions/mcp-connections.ts`, `lib/db/mcp.ts`
- Modify: `messages/{pt,en,es}.json` (`panel.tabs.ia`, namespace `panel.ia`)
- Test: `tests/mcp/connections.test.ts`

**Interfaces:**
- Produces:
  - `listMcpConnections(establishmentId): Promise<{ id; clientName; createdAt; lastUsedAt; revokedAt }[]>` (ativas primeiro, revogadas dos últimos 30 dias depois)
  - `listMcpAudit(establishmentId, limit = 100): Promise<{ tool; summary; clientName; createdAt }[]>`
  - `revokeMcpConnection(establishmentId, id): Promise<boolean>` (escopado)
  - actions `listMcpConnectionsAction()`, `revokeMcpConnectionAction(id)` (via `requireEst`)
- Seção: card explicando como conectar (URL `https://jurandir.app.br/api/mcp` com botão copiar + passos curtos para Claude: Configurações → Conectores → Adicionar conector personalizado), lista de conexões com "Desconectar" (com confirmação), e "Histórico de alterações" (tabela simples, data/hora em Brasília).

- [ ] **Step 1: Testes que falham:** `revokeMcpConnection` com id de outro bar → false e sem update; com id próprio → `revokedAt` setado; listagem ordena ativas primeiro.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** Passam; `messages-parity` passa.
- [ ] **Step 5:** Commit `feat(mcp): aba Conexões com IA no painel`.

### Task 8: Trocar senha derruba conexões + verificação final

**Files:**
- Modify: `lib/actions/panel.ts` (`changePasswordAction`), `app/api/public/establishment/password/route.ts`, `lib/actions/admin.ts` (quando o admin redefine a senha do bar)
- Test: `tests/mcp/password-revokes.test.ts`

- [ ] **Step 1: Teste que falha:** troca de senha com sucesso pelo painel e pela rota do app chama `revokeAllMcpConnections(establishmentId)`; troca com senha atual errada não chama.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar nos três pontos. **Step 4:** Passam.
- [ ] **Step 5:** Suite inteira `npx vitest run` verde; `npx eslint` nos arquivos novos; `npx next build --webpack` OK.
- [ ] **Step 6:** Commit `feat(mcp): trocar senha desconecta assistentes`.
- [ ] **Step 7 (com o usuário, após publicar com o ok dele):** conectar no Claude (web e celular) com um bar de teste: login de admin e garçom recusados; foto de cardápio → prévia → criar → link de fotos → fotos aparecem; pedir para trocar senha/conta de recebimento → não consegue; desconectar no painel → próxima chamada pede login.
