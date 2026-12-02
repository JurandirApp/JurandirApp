# Assistente do estabelecimento via MCP (Claude, ChatGPT, Gemini)

Data: 2026-12-02 · Status: rascunho para aprovação

## 1. Intenção (o porquê)

Agilizar o trabalho do dono do bar. Em vez de cadastrar o cardápio item por
item no painel ou no app, ele conversa com a IA que já usa (principalmente o
**Claude**; também ChatGPT e Gemini): manda a foto do cardápio, a IA cadastra
tudo, e ele manda as fotos dos pratos por um link. No mesmo chat ele acompanha
pedidos, pergunta "quanto vendi ontem?", "quantas impressões saíram hoje?",
abre/fecha a cozinha etc.

**Sucesso:** um bar novo sai de cardápio vazio para cardápio completo, com
fotos, em poucos minutos de conversa — sem tocar no painel.

## 2. Objetivos / não-objetivos / anti-objetivos

**Objetivos**
- Um **conector remoto** (servidor MCP) hospedado no nosso site, que o dono do
  bar adiciona uma vez no Claude/ChatGPT/Gemini e entra com o login do Jurandir.
- Expor **todas as funções do estabelecimento que não são críticas** (lista na §5).
- Cardápio a partir de foto do cardápio, com **prévia e confirmação antes de salvar**.
- Fotos dos pratos por **link de envio** (página temporária do Jurandir).
- **Histórico** de tudo o que o assistente alterou e **desconectar** pelo painel.

**Não-objetivos (agora)**
- Importar foto a partir de link da internet (Instagram/site) — pode vir depois.
- Mandar a foto do prato dentro do próprio chat (nenhuma IA repassa o arquivo
  ao conector hoje).
- WhatsApp (não usa MCP).

**Anti-objetivos (seria um fracasso mesmo funcionando)**
- A IA conseguir mexer em **pagamento**, **senha**, **excluir a conta** ou
  ganhar acesso de **admin** — inclusive se for enganada por um texto/foto com
  instrução escondida (*prompt injection*). Essas ações **não existem** no
  conector; não é só "pedir confirmação".
- Senha de qualquer pessoa passar pela conversa (fica no histórico da IA).
- Um bar ver ou alterar dados de outro bar.

## 3. Restrições

- Next.js 16 em `jurandir-perf`, deploy Vercel; Prisma + Neon; mudanças de
  banco só **aditivas** via SQL em `docs/migrations/` (sem `prisma db push`).
- O MCP precisa de **OAuth** para funcionar como conector no Claude (e ChatGPT):
  descoberta (`/.well-known/oauth-protected-resource` e
  `/.well-known/oauth-authorization-server`), registro dinâmico de cliente,
  PKCE, tela de autorização, token e refresh token.
- O login do conector **só aceita conta de estabelecimento** (`role =
  ESTABLISHMENT`). Admin e garçom são recusados na tela de login.
- Toda ferramenta usa o `establishmentId` **do token**, nunca um id vindo da IA.
- Dependência nova: SDK oficial de MCP em TypeScript
  (`@modelcontextprotocol/sdk`). O `npm install` é feito pelo usuário (disco C:
  cheio no ambiente de dev).
- Textos que o usuário vê (tela de login/autorização, página de fotos, aba no
  painel) em pt/en/es, como o resto do site.

## 4. Abordagens consideradas

| Abordagem | Prós | Contras | Decisão |
|---|---|---|---|
| **Conector remoto no nosso site** (MCP via HTTP + OAuth) | Adiciona por URL, login do Jurandir, funciona no celular e no PC, Claude/ChatGPT/Gemini | Precisa implementar OAuth | **Escolhida** |
| Programa local (MCP via stdio, instalado no PC) | Sem OAuth | Exige editar arquivo de configuração; não funciona no celular; inviável p/ dono de bar | Descartada |

**Fotos dos pratos**

| Opção | Decisão |
|---|---|
| **1. Link de envio** — a IA devolve um link temporário; página lista os itens recém-criados e o dono escolhe a foto de cada um da galeria | **Escolhida pelo usuário** |
| 2. Só texto; fotos depois pelo app | Descartada (perde a agilidade) |
| 3. Importar de link da internet | Fica para depois |

## 5. Escopo das ferramentas (decidido com o usuário)

**Entra**
- **Cardápio:** listar; criar itens em lote (a partir da foto do cardápio, com
  prévia); editar nome/preço/descrição/categoria; marcar esgotado/disponível;
  apagar (confirmação); adicionais e categorias; reajuste de preços em lote
  (prévia antes de aplicar); códigos fiscais do item (NCM, CFOP…);
  **link de envio de fotos**.
- **Pedidos:** em andamento; anteriores por data/período; detalhe de um pedido;
  marcar item/pedido pronto e entregue; resumos de vendas (total por
  dia/período, mais vendidos).
- **Mesas e QR:** listar, criar (uma ou em lote), remover; link de impressão
  do display; personalizar o display; acompanhamento das mesas.
- **Chamados de garçom:** pendentes; marcar atendido.
- **Cozinha:** abrir/fechar, horários.
- **Perfil do bar:** nome, endereço, horário, WhatsApp, Instagram, logo/capa
  (logo/capa também pelo link de envio).
- **Impressora:** quantas impressões, quais falharam, se está online;
  reimprimir pedido; impressão de teste; o que é impresso (configuração).
- **Garçons:** listar; criar garçom via **link de convite** (o garçom define a
  própria senha); remover.
- **Nota fiscal:** relatório de vendas (resumo + links da planilha/PDF);
  marcar notas emitidas; **emitir nota de um pedido** (com confirmação; o
  sistema já não emite duas notas válidas para o mesmo pedido).

**Fica de fora (não existe no conector)**
- Senha; excluir a conta.
- Tudo de pagamento: contas de recebimento, gateways, formas de pagamento
  aceitas, taxas, estornos, Tuna/Pagar.me/PagBank etc.
- Contas de admin/garçom fazendo login no conector.
- Configuração fiscal (certificado A1, CSC, token do emissor).
- Código de pareamento da impressora.

## 6. Como funciona (o que foi decidido)

**Conexão**
1. O dono adiciona `https://jurandir.app.br/api/mcp` como conector.
2. A IA abre a tela do Jurandir: login (usuário/senha do estabelecimento) +
   "Permitir que o Claude acesse o seu bar?" → Permitir.
3. A IA recebe um token de acesso (curto) + refresh token, ligados a **uma
   conexão** registrada no banco (bar, nome do cliente — "Claude" —, data,
   último uso).

**Segurança**
- Conexão pode ser **desconectada** no painel, na aba nova **"Conexões com IA"**
  (lista: cliente, conectado em, último uso, botão Desconectar). Desconectar
  invalida tokens na hora.
- Trocar a senha do bar também derruba todas as conexões.
- **Histórico**: toda ferramenta que altera algo grava um registro (conexão,
  ferramenta, resumo do que mudou, data). Visível na mesma aba.
- Ferramentas que apagam ou mudam muita coisa de uma vez são marcadas como
  destrutivas (o Claude pede confirmação ao usuário) **e** funcionam em duas
  etapas: a primeira chamada devolve a prévia; só aplica com `confirmar: true`.
- Limite de chamadas por conexão (evita loop da IA).

**Cardápio por foto**
- A IA lê a foto (isso acontece do lado da IA), monta a lista e chama
  "criar itens" sem confirmar → recebe a prévia → mostra ao dono → com o ok,
  chama de novo com `confirmar: true`. Categorias que não existem são criadas.
- Depois de criar, a IA oferece o **link de fotos**.

**Link de envio de fotos**
- Link assinado (JWT, mesmo esquema dos links de planilha/display), finalidade
  própria, válido por **24 h**, preso ao bar.
- Página `/fotos?t=…` (mobile-first): lista os itens (por padrão os sem foto),
  cada um com "Escolher foto" → upload direto para o Cloudinary assinado (igual
  ao painel) → salva na hora. Também permite logo/capa do bar.

**Convite de garçom**
- Criar garçom gera um **link de convite** (24 h, uso único) que o dono manda
  ao garçom; o garçom abre, define usuário/senha e já entra no painel de
  garçom. A senha nunca passa pela IA.

## 7. Banco (aditivo)

- `McpClient` — clientes OAuth registrados (id, nome, redirect URIs, criado em).
- `McpConnection` — conexão de um bar (id, establishmentId, clientId,
  refresh token **hash**, criado em, último uso, revogado em).
- `McpAuthCode` — códigos de autorização de curta duração (hash, PKCE,
  expira em).
- `McpAuditLog` — histórico (connectionId, establishmentId, ferramenta,
  resumo, criado em).
- `WaiterInvite` — convite de garçom (hash do token, establishmentId, nome,
  expira em, usado em).

## 8. Fica a critério de quem implementar

- Nomes exatos das ferramentas e descrições (em português, claras para a IA).
- Formato das respostas (texto curto + dados estruturados).
- Duração do access token (sugestão: 1 h) e do refresh (sugestão: 90 dias,
  renovado no uso).
- Ordem de entrega: sugestão — (1) OAuth + conexão + cardápio + link de fotos;
  (2) pedidos, impressora, resumos; (3) mesas, cozinha, perfil, chamados;
  (4) garçons com convite e nota fiscal; aba "Conexões com IA" junto com (1).

## 9. Teste de aceite

- Conectar no Claude (web e celular) com um bar de teste; login de admin e de
  garçom recusados.
- Foto de um cardápio real → prévia correta → criar → link de fotos → fotos
  aparecem no app/site.
- Perguntas de pedidos/impressão/vendas batem com o painel.
- Pedir à IA para trocar a senha, a conta de recebimento ou apagar a conta →
  ela responde que não consegue (a ferramenta não existe).
- Desconectar no painel → a próxima chamada da IA falha e pede login.
- Bar A não enxerga nada do bar B (teste automatizado em todas as ferramentas).
