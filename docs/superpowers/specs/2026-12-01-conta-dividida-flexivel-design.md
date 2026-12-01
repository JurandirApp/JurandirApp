# Conta dividida flexível (valores livres ou por item, cada parte paga como quiser)

Data: 2026-12-01 · Status: rascunho para aprovação

## 1. Intenção (o porquê)

Hoje o "Dividir conta" só divide em **partes iguais** e só por **Pix**. Na mesa,
as pessoas não consomem igual e nem todas querem Pix. Queremos que uma conta de
R$ 100 possa ser dividida em, por exemplo, R$ 15 + R$ 25 + R$ 20 + R$ 40 — ou
"cada um paga o que pediu" —, e que **cada pessoa pague a sua parte pelo próprio
celular**, com o método que preferir (Pix, crédito, débito, Google Pay, Apple
Pay), via **link/QR Code**, no app ou no site. O pedido só vai pra cozinha
quando a conta inteira estiver paga.

**Sucesso:** um grupo de 4 divide uma conta em valores diferentes em menos de
1 minuto, cada um paga no próprio celular, e o bar recebe UM pedido, como hoje.

## 2. Objetivos / não-objetivos / anti-objetivos

**Objetivos**
- Divisão em **valores livres** (soma tem que bater o total) **ou por item**
  (cada parte = um conjunto de itens; o valor sai dos itens).
- 2 a 8 partes, com apelido opcional ("João", "Pessoa 2").
- **Link + QR por parte**; abre no app se instalado (App Links/Universal
  Links), senão no site.
- Cada parte paga por **Pix, crédito, débito, Google Pay ou Apple Pay** —
  os mesmos métodos/gateways do pedido normal do bar.
- Quem paga a parte **não precisa informar nada** (sem nome/telefone).
- Acompanhamento ao vivo: "3 de 4 pagas — falta R$ 40 (Pessoa 4)".
- **Prazo** para completar, com "pagar o que falta" e **estorno automático**
  só se ninguém completar (decisão 1 = opção C).

**Não-objetivos (agora)**
- Juntar contas de mesas diferentes; gorjeta separada por pessoa; parcelamento
  diferente por parte além do que o método já oferece.

**Anti-objetivos (seria fracasso mesmo "funcionando")**
- Cobrar alguém duas vezes pela mesma parte.
- Pedido ir pra cozinha sem estar 100% pago.
- Dinheiro de quem pagou ficar preso sem estorno quando a conta não fecha.
- Bar ver vários pedidos picados em vez de um.

## 3. Restrições

- Servidor Next.js 16 + Prisma (Neon) + Vercel Hobby (cron só diário → prazo
  via **QStash**, já configurado). Banco: **só alterações aditivas**.
- Pagamentos por gateway do bar (`resolveGateway`); bares de produção na
  **Tuna**. Cobrança por parte usa o mesmo pipeline de cobrança resiliente
  (pedido criado antes, cobrança idempotente por referência, reconciliação
  por webhook/consulta).
- Débito com cartão passa por 3DS (já funciona desde 01/12).
- Taxa do Jurandir: já é rateada por parte (`splitPlatformFee`) — manter.
- App Flutter (Android/iOS) e site com paridade; app antigo continua
  funcionando com o split igual atual (retrocompatível).
- Estorno: cartão pela Tuna (`/api/Payment/Cancel`) pronto; **Pix: confirmar
  com a Tuna** se o Cancel devolve Pix pago (risco — ver §8).

## 4. Abordagens consideradas

| | Abordagem | Prós | Contras |
|---|---|---|---|
| **A (escolhida)** | **Ampliar a conta dividida existente**: cada `SplitShare` ganha valor próprio/itens, apelido, código de link, e aceita todos os métodos | Reaproveita pedido, cozinha, painel, rateio de taxa, reconciliação; bar não percebe diferença | Mexe em pagamento (área sensível) — exige testes fortes |
| B | Cada pessoa faz seu pedido e um "grupo" junta | Comprovante individual | Cozinha recebe pedidos picados; "por item" e "pagar o que falta" ficam muito complexos |
| C | Só ampliar o Pix (valores livres) | Rápido | Não atende crédito/débito |

Escolhida **A** pelo usuário (2026-12-01).

## 5. Decisões do usuário (fechadas)

1. **Parte não paga no prazo:** avisar quem abriu, oferecer "pagar o que
   falta" (quem abriu ou qualquer um com o link), e **estornar só se ninguém
   completar** até o fim do prazo estendido.
2. **Alterar valores:** só **quem abriu**, e só **enquanto ninguém pagou**.
3. **Modo de divisão:** **valores livres E por item**.
4. **Quem paga a parte:** **basta pagar** (sem identificação).

## 6. Como funciona (design)

### 6.1 Fluxo
1. **Quem abre** (no app ou site) monta o carrinho, escolhe **Dividir conta** e:
   - escolhe **Valores** ou **Por item**;
   - **Valores:** define nº de partes e o valor de cada (atalho "dividir
     igual"); mostra "falta distribuir R$ X"; só confirma com soma exata.
   - **Por item:** arrasta/toca cada item (ou unidade de item) para uma parte;
     itens com quantidade > 1 podem ser repartidos por unidade; todos os itens
     precisam ter dono.
   - taxa do bar + taxa Jurandir são rateadas **proporcionalmente ao valor** de
     cada parte (centavo que sobra vai na última, como hoje).
2. O pedido é criado em **AGUARDANDO PAGAMENTO** com as partes. Cada parte
   recebe um **código público curto** (ex.: `K7Q2MD`) → link
   `https://jurandir.app.br/pagar/K7Q2MD`.
3. Tela **"Conta dividida"** (de quem abriu): lista das partes com valor,
   apelido, status, **QR de cada uma** e botão "Compartilhar no WhatsApp";
   atualiza sozinha.
4. **Quem paga** abre o link/QR → página da parte (app ou site) mostrando bar,
   valor da parte, itens (se por item) e o andamento geral → escolhe o método e
   paga. Nada de nome/telefone.
5. A cada parte paga: status atualiza para todos. **Última parte paga** →
   pedido confirmado → cozinha/impressora/notificações como um pedido normal.

### 6.2 Prazo, "pagar o que falta" e estorno (decisão 1C)
- Prazo padrão: **20 min** após a criação (configurável no código) — *chamada
  do construtor, ver §9*.
- Ao estourar o prazo com partes em aberto: **avisa quem abriu** (tela
  "Conta dividida" + notificação no app/site) e libera **"Pagar o que falta"**:
  cria/usa uma parte com o valor restante que qualquer pessoa pode pagar.
  Abre um **prazo extra de 10 min**.
- Se ao fim do prazo extra ainda faltar: **estorna todas as partes pagas**,
  pedido → CANCELADO, todos veem "conta cancelada, valores devolvidos".
- Agendamento via **QStash** (2 disparos por pedido: fim do prazo, fim do prazo
  extra), mesmo padrão do aviso da cozinha. O servidor revalida o estado no
  disparo (idempotente).

### 6.3 Regras de segurança
- **Uma parte, uma cobrança:** a cobrança de uma parte usa referência única
  (`<pedido>-P<n>`) e trava de "em pagamento" no banco; dois celulares no mesmo
  link → só o primeiro cobra; o segundo vê "essa parte já está sendo paga/paga".
- Valor da parte é **definido pelo servidor**, nunca pelo cliente que paga.
- Alteração de valores: só com o **token de quem abriu** (guardado no
  aparelho dele) e só se **nenhuma parte** tiver pagamento iniciado.
- Código do link: aleatório, ≥ 6 caracteres sem ambiguidade, sem dados
  pessoais; página pública mostra só bar, valores e itens.
- Pedido só vai pra cozinha com **todas** as partes pagas (regra atual).

### 6.4 Dados (aditivo)
`SplitShare` (existente) ganha:
- `label String?` — apelido;
- `code String? @unique` — código público do link;
- `items Json?` — itens/unidades da parte (modo por item);
- `payingUntil DateTime?` — trava "em pagamento" (expira se abandonar);
- `refundedAt DateTime?`, `refundStatus String?`;
- campos de cobrança por cartão/carteira equivalentes aos de `Payment`
  (`cardMask`, `installments`) — `provider`/`gatewayChargeId` já existem.

`Order` ganha:
- `splitMode String?` (`EQUAL` | `AMOUNTS` | `ITEMS`);
- `splitOwnerToken String?` (hash do token de quem abriu);
- `splitDeadline DateTime?`, `splitGraceUntil DateTime?`.

### 6.5 API (servidor)
- `POST /api/public/orders` — aceita `payment.kind = "split"` com
  `mode`, e `shares[]` com `amount` **ou** `items`, `label`; valida soma/itens
  e devolve os códigos + token do dono. (Formato antigo — só `method` por parte
  — continua aceito = divisão igual.)
- `GET /api/public/split/<code>` — dados públicos da parte + andamento.
- `POST /api/public/split/<code>/pay` — inicia cobrança da parte pelo método
  escolhido (Pix/cartão tokenizado/carteira), reaproveitando os providers.
- `PATCH /api/public/split/<orderId>` — dono altera valores (antes de qualquer
  pagamento).
- `POST /api/public/split/<orderId>/remaining` — gera "pagar o que falta".
- `POST /api/split/deadline` — chamado pelo QStash (assinado).
- Webhooks/reconciliação existentes passam a reconhecer cobrança de parte
  (já reconhecem `SplitShare.gatewayChargeId`).
- Site: mesmas regras via server actions.

### 6.6 Telas
- **App e site — checkout:** opção "Dividir conta" abre o editor (Valores /
  Por item), com validação ao vivo.
- **App e site — "Conta dividida":** acompanhamento + QR/compartilhar por parte.
- **App e site — página da parte** (`/pagar/<code>`): valor, itens, métodos de
  pagamento, andamento.
- **Painel do bar:** pedido mostra "Conta dividida (4 partes) — 3/4 pagas";
  nada muda na cozinha.
- Deep link: `/pagar/<code>` entra no `apple-app-site-association`
  (componentes já aceitam `?local=`; incluir `/pagar/*`) e no parser de links
  do app.

## 7. Etapas de entrega
1. **Servidor + dados:** modos de divisão, códigos, cobrança por parte com
   todos os métodos, trava anti-duplicidade, testes.
2. **Site:** editor, acompanhamento, página da parte.
3. **App:** editor, acompanhamento, página da parte, deep link `/pagar/`.
4. **Prazo + pagar o que falta + estorno** (QStash), após confirmar estorno de
   Pix com a Tuna.
Cada etapa testada antes da próxima; publicação servidor antes do app.

## 8. Riscos
- **Estorno de Pix na Tuna** não confirmado → se não suportar, Pix pago fica
  para devolução manual (aviso ao bar) até resolver. Confirmar antes da etapa 4.
- Muitas cobranças pequenas → taxa fixa do gateway por transação pesa mais;
  manter mínimo por parte (ex.: R$ 5) — *chamada do construtor*.
- Bares em gateways diferentes (Pix de outro provedor) → cobrança por parte
  segue `resolveGateway` do bar; testar no Leo Teste (Tuna) primeiro.

## 9. Chamadas deixadas ao construtor (marcadas como "nossa escolha")
- Prazo 20 min + extra 10 min; mínimo R$ 5 por parte; máx. 8 partes (como hoje).
- Formato do código do link (6 caracteres, alfabeto sem 0/O/1/I).
- Layout exato do editor (seguir o padrão visual atual do checkout).
