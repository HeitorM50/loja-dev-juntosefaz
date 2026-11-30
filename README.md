# Loja Dev

[![CI](https://github.com/HeitorM50/loja-dev-juntosefaz/actions/workflows/ci.yml/badge.svg)](https://github.com/HeitorM50/loja-dev-juntosefaz/actions/workflows/ci.yml)

Loja de produtos digitais (guias, templates e checklists para devs iniciantes) com
**pagamento Pix pelo gateway Juntos Se Faz**, em ambiente de testes. O cliente cria uma
conta, compra, paga e o **download só é liberado quando o pagamento é aprovado**.

**Aplicação no ar:** https://lojadev.duckdns.org
**Documentação da API (Swagger):** https://lojadev.duckdns.org/api/docs/
**Conta de demonstração:** `demo@lojadev.duckdns.org` · senha `demo-lojadev-2026` (ou o botão
**entrar como demo** na tela de login)

<p>
  <img src="docs/screenshots/catalogo-1280.png" alt="Catálogo da Loja Dev no computador" width="68%">
  <img src="docs/screenshots/pedido-375.png" alt="Tela do pedido no celular, aguardando pagamento Pix" width="28%">
</p>

> Desafio técnico para a vaga de **Desenvolvedor Full Stack Júnior (Node.js)**.
> O regulamento está em [`docs/desafio-tecnico.md`](docs/desafio-tecnico.md).

## Sumário

- [Objetivo](#objetivo)
- [Funcionalidades](#funcionalidades)
- [Gateway escolhido: Juntos Se Faz](#gateway-escolhido-juntos-se-faz)
- [Como a integração funciona](#como-a-integração-funciona)
- [Validação do gateway no staging real](#validação-do-gateway-no-staging-real)
- [Testar o webhook à mão](#testar-o-webhook-à-mão)
- [Arquitetura](#arquitetura)
- [Tecnologias](#tecnologias)
- [Como executar localmente](#como-executar-localmente)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [API](#api)
- [Testes e qualidade](#testes-e-qualidade)
- [Telas](#telas)
- [Segurança](#segurança)
- [Deploy](#deploy)
- [Principais decisões técnicas](#principais-decisões-técnicas)
- [Uso de inteligência artificial](#uso-de-inteligência-artificial)
- [Limitações e próximos passos](#limitações-e-próximos-passos)
- [Documentação complementar](#documentação-complementar)

## Objetivo

Construir uma aplicação full stack simples, funcional e bem estruturada em torno de uma
regra de negócio central: **um produto digital só pode ser baixado por quem pagou**.

A empresa da vaga comercializa produtos digitais, então a loja reproduz esse negócio em
miniatura: catálogo, conta de usuário, pagamento, acompanhamento do status, histórico de
pedidos, estorno e entrega do arquivo.

## Funcionalidades

**Para o cliente**
- Catálogo e página de produto, com preço em reais.
- Cadastro, login e logout (sessão em cookie protegido).
- **Checkout** com nome e e-mail do pagador e aceite dos [termos](https://lojadev.duckdns.org/termos), validado no
  navegador e no servidor (erro ao lado do campo). Nome e e-mail vão para o gateway.
- Compra com **Pix** gerado pelo gateway Juntos Se Faz.
- Tela do pedido com o **status atualizado automaticamente** (a cada 5 s), o **QR code
  do Pix** (gerado no servidor a partir do código do gateway, marcado como de teste e não
  pagável), o código com botão de copiar e uma trilha *pedido → pagamento → download*.
- **Simulador de pagamento** (aprovar ou recusar), porque o Pix do ambiente de testes não
  pode ser pago de verdade. Só existe com `ENABLE_SIMULATOR=true`; em produção real, fica
  desligado.
- **Pix com prazo:** o pedido aguardando mostra até quando o Pix vale (30 min por padrão);
  vencido, a loja expira o pagamento no gateway e o pedido vira "Expirado".
- **Download liberado só com o pagamento aprovado** e só para o dono do pedido.
- "Meus pedidos": histórico com o selo de status de cada compra e a linha do tempo de
  cada mudança (de onde veio: API, webhook ou gateway).
- Estorno de um pedido pago, que bloqueia o download de novo.
- **Cancelamento** de um pedido que ainda aguarda pagamento, com confirmação em dois cliques.
- **Conta de demonstração** para testar sem se cadastrar.
- Datas e horários sempre no horário de Brasília.
- **Tema claro e escuro**: segue o sistema ou é escolhido no topo, sem piscar ao carregar.

**Por baixo**
- API REST documentada em **OpenAPI/Swagger**.
- **Webhook** assinado (HMAC-SHA256), com proteção contra eventos repetidos.
- **Nova tentativa segura** no gateway: só repete quando é certo que a cobrança não foi
  criada (nunca arrisca cobrança duplicada).
- **Máquina de estados** do pagamento: transições proibidas são recusadas.
- Mensagens de erro claras em todas as telas e respostas no mesmo formato em toda a API.
- Interface responsiva (testada em 375 px e 1280 px) e acessível (rótulos, foco visível,
  área de aviso `role="alert"`).

### Roteiro rápido para testar no link público

1. Abra https://lojadev.duckdns.org/entrar e clique em **entrar como demo** (ou cadastre-se).
2. Escolha um produto → **comprar**. O pedido nasce como *Aguardando pagamento*, com o QR code.
3. Clique em **simular pagamento aprovado**. Em até 5 s o selo vira *Pago*.
4. Clique em **baixar**. Depois, teste **solicitar estorno**, uma compra com **simular
   pagamento recusado** e uma com **cancelar pedido**.

## Gateway escolhido: Juntos Se Faz

**Gateway:** [Juntos Se Faz](https://www.juntosefaz.com.br/gateway), ambiente **staging**
(sem movimentação de dinheiro real).

- API REST com autenticação `Authorization: Bearer <token>`.
- Base: `https://www.juntosefaz.com.br/gateway/api/v1`.
- Recurso usado: `payments` (criação com `method: "pix"`, aprovação, recusa, estorno e
  cancelamento).

O reconhecimento completo da API está em
[`docs/gateway-juntosefaz.md`](docs/gateway-juntosefaz.md).

## Como a integração funciona

A primeira descoberta ao estudar o gateway mudou o desenho do projeto: **o ambiente de
staging não guarda nada.** Ele responde à criação de um pagamento, mas consultar esse
pagamento depois não devolve o estado real. Ele também aceita qualquer ação (por exemplo,
estornar o que nunca foi pago) e não envia webhooks.

Por isso:

1. **O nosso banco é a fonte da verdade.** O status de cada pedido vive no PostgreSQL. O
   gateway é chamado para executar as ações, não para dizer o estado.
2. **A máquina de estados é nossa.** O código decide o que é permitido:

   ```mermaid
   stateDiagram-v2
       [*] --> pending: compra (Pix criado)
       pending --> approved: pago
       pending --> declined: recusado
       pending --> failed: falha no gateway
       pending --> expired: prazo vencido
       pending --> cancelled: cancelado pelo cliente
       approved --> refunded: estorno
       approved --> [*]
       declined --> [*]
       failed --> [*]
       expired --> [*]
       refunded --> [*]
       cancelled --> [*]
   ```

   Qualquer outra transição é recusada com `409 INVALID_TRANSITION`. Repetir o mesmo status
   é tratado como "sem mudança", não como erro.

3. **O webhook é real; só o remetente é simulado.** Na vida real, o gateway avisa a loja
   quando o cliente paga. Aqui, o botão "simular pagamento" faz o papel do banco e do
   gateway: chama `/approve` (ou `/decline`) na Juntos Se Faz e envia para
   `POST /webhooks/juntosefaz` o mesmo aviso que um gateway mandaria. O receptor é código
   de produção:
   - confere a **assinatura HMAC-SHA256** do corpo exato recebido, com comparação em tempo
     constante;
   - **ignora eventos repetidos** (idempotência pelo `event_id`, garantida por chave única
     no banco);
   - aplica a transição pela máquina de estados e registra a origem `webhook` no histórico.

### O fluxo de uma compra

```mermaid
sequenceDiagram
    actor C as Cliente
    participant L as Loja (Express)
    participant DB as PostgreSQL
    participant G as Juntos Se Faz

    C->>L: POST /api/orders { productSlug, payer, acceptTerms }
    L->>DB: cria pedido "pending" (preço vem do banco)
    L->>G: POST /payments { amount, method: "pix" }
    G-->>L: { id, pix_code }
    L->>DB: guarda id do pagamento e pix_code
    L-->>C: 201 pedido + código Pix
    loop a cada 5 s
        C->>L: GET /api/orders/:id
    end
    C->>L: POST /api/orders/:id/simulate-payment
    L->>G: POST /payments/:id/approve
    L->>L: POST /webhooks/juntosefaz (assinado)
    L->>DB: pending → approved (origem: webhook)
    C->>L: GET /api/orders/:id/download
    L-->>C: 200 arquivo
```

### Erros do gateway

O cliente do gateway (`src/gateway/juntosefaz.ts`) desiste após **5 s** e separa os erros:

| Resposta do gateway | Tipo interno | O cliente vê |
| --- | --- | --- |
| Resposta do gateway | Tipo interno | Nova tentativa ao criar o Pix? | O cliente vê |
| --- | --- | --- | --- |
| Falha de conexão ou DNS **antes** do envio | gateway indisponível | **Sim**: o pedido nem saiu | só se todas falharem: `502` |
| 429 (limite de requisições) | gateway indisponível | **Sim**: respeita o `Retry-After` (teto de 2 s) | idem |
| 5xx (inclusive 503) | gateway indisponível | **Não**: pode ter criado o Pix | `502 PAYMENT_PROVIDER_ERROR` |
| Timeout (5 s) ou conexão cortada no meio | gateway indisponível | **Não**: pode ter criado o Pix | idem |
| 401 | credencial inválida | Não | idem |
| 422 | erro de validação | Não | idem |
| 400, 403, 404 | erro de integração (nosso) | Não | idem |

**Por que não repetir depois de um timeout ou de um 5xx?** Num pagamento, a pior falha é a
**cobrança duplicada**. Se a resposta se perdeu, o gateway pode ter criado o Pix, e uma
segunda chamada criaria outro. Por isso a loja só repete quando é **certo** que nada foi
processado (no máximo 2 vezes, esperando 300 ms e 900 ms), e a referência do pedido segue a
mesma em toda tentativa. Aprovar, recusar, estornar e cancelar **nunca** se repetem
sozinhos.

Se o gateway falhar na criação, o pedido fica gravado como `failed`. O token **nunca**
aparece em respostas nem em logs.

### Concorrência

Dois cliques ao mesmo tempo em "estornar" fariam o gateway devolver o dinheiro duas vezes.
Estorno, cancelamento e simulação usam uma **trava por pedido** no PostgreSQL
(`pg_try_advisory_xact_lock`): só uma ação por pedido acontece de cada vez, e quem chega
com a trava ocupada recebe `409` na hora, sem segurar conexão do banco esperando.

## Validação do gateway no staging real

Além dos testes com um gateway falso, o script `npm run validar:gateway` faz **chamadas reais**
ao staging da Juntos Se Faz e gera [`docs/gateway-validacao.md`](docs/gateway-validacao.md).
Última execução: **14 de 14 verificações aprovadas**, média de 231 ms.

| Verificação no staging real | Resultado |
| --- | --- |
| `GET /health` | 200 ✓ |
| Criar Pix (`POST /payments`) | 201 com `id` e `pix_code` ✓ |
| Aprovar, recusar, estornar e cancelar | 200 com o status de cada ação ✓ |
| `amount: 0` | 422 `invalid_amount` ✓ |
| Token inválido | 401 ✓ |
| Rota inexistente / JSON malformado | 404 / 400 ✓ |
| Consultar um pagamento recém-aprovado | volta `pending` (**sem memória**) ✓ |
| Estornar um pagamento recusado | 200 (**aceita qualquer transição**) ✓ |

**Limitações do staging e como a loja contorna:**

| Limitação | Como contornamos |
| --- | --- |
| Não guarda estado | O **PostgreSQL** é a fonte da verdade do status |
| Aceita qualquer transição | **Máquina de estados própria**, com `409` para o que é proibido |
| Pix não pagável | **Simulador de pagamento** |
| Não envia webhooks | O simulador envia um **webhook assinado** para o receptor real |
| Limite de 120 req/min | Nova tentativa **só** em 429 e em falha antes do envio |

O teste `GW-09` e os testes E2E também falam com o staging real, inclusive no CI.

## Testar o webhook à mão

Para verificar o receptor sem a interface, com a loja rodando localmente (`.env` com o
`WEBHOOK_SECRET`) e um pedido aguardando pagamento:

```bash
export WEBHOOK_SECRET=...            # o mesmo do .env
ORDER_ID=...                         # o id do pedido, da URL /pedidos/<id>

PAYMENT_ID=$(docker compose exec -T db psql -U loja -d loja -tAc \
  "select gateway_payment_id from orders where id = '$ORDER_ID'")
BODY=$(printf '{"event_id":"evt_manual_%s","type":"payment.approved","payment_id":"%s","occurred_at":"%s"}' \
  "$(date +%s)" "$PAYMENT_ID" "$(date -u +%Y-%m-%dT%H:%M:%SZ)")
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$WEBHOOK_SECRET" | sed 's/^.* //')

curl -i http://localhost:3000/webhooks/juntosefaz \
  -H 'Content-Type: application/json' -H "X-Signature: sha256=$SIG" --data "$BODY"
```

| Envio | Resposta |
| --- | --- |
| O comando acima | `200 {"received":true}` e o pedido vira **Pago** |
| O mesmo evento de novo | `200 {"received":true,"duplicate":true}`, sem mudar nada |
| O corpo alterado com a assinatura antiga | `401 INVALID_SIGNATURE` |

A assinatura é calculada sobre o **texto exato** do corpo, por isso o `printf '%s'` (sem
quebra de linha no fim).

## Arquitetura

```mermaid
flowchart LR
    N[Navegador] -->|HTTPS| CA[Caddy]
    CA --> APP
    subgraph APP[App Express]
        P[Telas EJS]
        A[auth]
        O[pedidos]
        S[simulador]
        W[webhook]
        PR[produtos]
    end
    O & S & W --> T[transicionarPedido + máquina de estados]
    T --> DB[(PostgreSQL)]
    O & S --> GI[PaymentGateway]
    GI --> JSF[(Juntos Se Faz staging)]
    S -. webhook assinado .-> W
```

- **Telas EJS** renderizadas no servidor, com um pouco de JavaScript em arquivos estáticos
  para as ações (sem scripts inline, por causa da CSP).
- O gateway fica atrás de uma interface (`PaymentGateway`), com uma implementação real e
  uma **falsa para os testes**. Trocar de gateway mexe numa pasta só.
- Cada módulo tem a sua pasta, e as regras ficam fora das rotas.

```
src/
├─ app.ts              # monta o Express (helmet, sessão, rotas, erros)
├─ config/env.ts       # valida as variáveis de ambiente com Zod
├─ domain/             # máquina de estados (função pura) e centavos → reais
├─ services/           # transicionarPedido: muda status + grava histórico
├─ gateway/            # interface, cliente Juntos Se Faz e versão falsa
├─ middlewares/        # sessão, exige login, tratamento de erros
├─ modules/
│  ├─ auth/            # cadastro, login, logout, /me
│  ├─ orders/          # checkout, pedidos, estorno, cancelamento, download
│  │  ├─ order-lock.ts  # trava por pedido (uma ação de pagamento por vez)
│  │  └─ expiration.ts  # prazo do Pix e expiração no gateway
│  ├─ webhooks/        # receptor do webhook e simulador de pagamento
│  ├─ products/        # catálogo
│  └─ pages/           # rotas das telas
├─ docs/               # Swagger UI
└─ views/              # templates EJS
prisma/                # schema, migrations e seed
tests/                 # 151 testes automáticos (um por caso)
e2e/                   # 3 testes no navegador (Playwright)
deploy/                # produção: compose, Caddy, script de deploy
docs/                  # contrato, casos de teste, gateway, deploy, guia de estilo
```

## Tecnologias

| Camada | Escolha | Por quê |
| --- | --- | --- |
| Back-end | **Node.js 22 + Express 5 + TypeScript** | Stack da vaga; TypeScript evita erros de tipo |
| Telas | **EJS** + CSS próprio | Requisito da vaga; leve, sem framework |
| Banco | **PostgreSQL 16** + **Prisma 6** | Requisito da vaga; migrations versionadas |
| Validação | **Zod** | Toda entrada da API e o próprio `.env` são validados |
| Autenticação | `express-session` + `connect-pg-simple` + `bcryptjs` | Sessão guardada no banco, senha com hash |
| Segurança | `helmet`, `express-rate-limit` | Cabeçalhos de proteção e limite de tentativas |
| Documentação | OpenAPI 3 + `swagger-ui-express` | Contrato navegável em `/api/docs` |
| Testes | **Vitest** + **Supertest** + PostgreSQL real | Testa a API e as queries de verdade |
| Infra | **Docker** + **Docker Compose** | Sobe tudo com um comando |
| CI | **GitHub Actions** | Lint, testes, cobertura de casos e o container ligado |
| Deploy | **AWS EC2** + **Caddy** | HTTPS automático com Let's Encrypt |

## Como executar localmente

**Pré-requisitos:** Docker com Docker Compose e, para o modo desenvolvimento, Node.js 22.

### 1. Configurar o `.env`

```bash
cp .env.example .env
```

Preencha no `.env`:

- `JSF_API_TOKEN`: token da sua conta na Juntos Se Faz (painel do gateway → Credenciais).
- `SESSION_SECRET` e `WEBHOOK_SECRET`: gere cada um com `openssl rand -hex 32`.

> O app **se recusa a iniciar** se faltar alguma dessas variáveis e diz qual é. Sem um token
> válido, a loja abre normalmente, mas criar um Pix responde `502` (o gateway recusa a
> credencial).

### 2a. Rodar tudo com Docker (mais rápido)

```bash
docker compose up --build db app
```

Abra http://localhost:3000. As migrations e os 5 produtos de exemplo são criados na subida.
Com `DEMO_ACCOUNT=true` no `.env`, a conta de demonstração também é criada.

### 2b. Modo desenvolvimento (recarrega ao salvar)

```bash
npm ci
docker compose up -d db
npx prisma generate
npm run db:migrate
npm run db:seed
npm run dev
```

### 3. Rodar os testes

```bash
docker compose up -d db-test   # PostgreSQL de testes (porta 5433)
npm test                       # 151 testes (1 pulado sem token: GW-09, a chamada real ao staging)
npm run casos                  # confere se todo caso de teste tem um teste
npm run lint

# E2E no navegador (Playwright), com a imagem de produção e o staging real
npx playwright install chromium
(set -a; . ./.env; set +a; e2e/app.sh up)   # sobe banco + app + proxy na porta 3100
npm run test:e2e
e2e/app.sh down
```

## Variáveis de ambiente

| Variável | Exemplo | Para quê |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://loja:loja@localhost:5432/loja` | Banco principal |
| `DATABASE_URL_TEST` | `postgresql://loja:loja@localhost:5433/loja_test` | Banco dos testes |
| `DB_TEST_PORT` | `5433` | Porta do banco de testes no Compose |
| `JSF_API_URL` | `https://www.juntosefaz.com.br/gateway/api/v1` | API do gateway (exige `https` em produção) |
| `JSF_API_TOKEN` | — *(segredo)* | Token Bearer do gateway |
| `SESSION_SECRET` | — *(segredo, ≥ 32 caracteres)* | Assina o cookie de sessão |
| `WEBHOOK_SECRET` | — *(segredo, ≥ 32 caracteres)* | Assina e confere o webhook (HMAC) |
| `APP_URL` | `http://localhost:3000` | Para onde o simulador envia o webhook |
| `PORT` | `3000` | Porta do servidor |
| `NODE_ENV` | `development` | `development`, `test` ou `production` |
| `TRUST_PROXY` | `false` | `true` só atrás de proxy reverso (ex.: Caddy) |
| `DEMO_ACCOUNT` | `false` | `true` cria e libera a conta de demonstração |
| `PIX_EXPIRATION_MINUTES` | `30` | Prazo do Pix aguardando antes de expirar |
| `ENABLE_SIMULATOR` | `false` | `true` liga o simulador de pagamento (ligado na demo; desligado em produção real) |

Segredos ficam **só** no `.env` local e no `.env.prod` do servidor, nunca no repositório.
Os modelos são [`.env.example`](.env.example) e
[`deploy/.env.prod.example`](deploy/.env.prod.example).

## API

Documentação interativa: **https://lojadev.duckdns.org/api/docs/** (ou `/api/docs` local).
Especificação: [`docs/openapi.yaml`](docs/openapi.yaml). Contrato completo:
[`docs/api-contrato.md`](docs/api-contrato.md).

| Método | Rota | Login | Descrição |
| --- | --- | --- | --- |
| GET | `/health` | — | Saúde do app e do banco (`503` se o banco cair) |
| POST | `/api/auth/register` | — | Cadastro (já entra logado) |
| POST | `/api/auth/login` | — | Login |
| POST | `/api/auth/logout` | — | Logout (apaga a sessão no servidor) |
| GET | `/api/auth/me` | ✔ | Usuário logado |
| GET | `/api/products` | — | Catálogo |
| GET | `/api/products/:slug` | — | Um produto |
| POST | `/api/orders` | ✔ | Compra (cria o Pix no gateway) |
| GET | `/api/orders` | ✔ | Meus pedidos |
| GET | `/api/orders/:id` | ✔ | Pedido com histórico |
| POST | `/api/orders/:id/refund` | ✔ | Estorno (só de pedido pago) |
| POST | `/api/orders/:id/cancel` | ✔ | Cancelamento (só de pedido aguardando) |
| POST | `/api/orders/:id/simulate-payment` | ✔ | Simula o banco e o gateway |
| GET | `/api/orders/:id/download` | ✔ | Arquivo (só pago e só do dono) |
| POST | `/webhooks/juntosefaz` | assinatura | Recebe eventos de pagamento |

Todos os erros têm o mesmo formato:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Dados inválidos", "details": [{ "field": "email", "message": "E-mail inválido" }] } }
```

## Testes e qualidade

O projeto foi feito em **TDD a partir de casos de teste escritos em português**:

1. Antes de qualquer código, cada regra virou uma frase com um código, por exemplo
   `PED-12 — Estornar um pedido recusado responde 409 e o status continua "recusado"`.
   As frases estão em [`docs/casos-de-teste.md`](docs/casos-de-teste.md) e foram aprovadas
   antes da implementação.
2. Cada caso virou um teste com **exatamente o mesmo título**. O teste foi escrito primeiro
   (vermelho) e o código depois (verde). Assim, a saída do `npm test` é a lista de regras.
3. `npm run casos` falha se alguma regra ficar sem teste, ou se algum teste não tiver regra.

**155 casos** (154 automáticos + 1 conferência visual):

| Grupo | Casos | O que cobre |
| --- | --- | --- |
| BASE | 10 | Servidor, erros, cabeçalhos de segurança, variáveis de ambiente, saúde |
| DOM | 17 | Máquina de estados, histórico, concorrência, centavos |
| GW | 15 | Cliente do gateway, dados do pagador, timeout, erros, nova tentativa segura, token nunca exposto, staging real |
| PROD | 3 | Catálogo |
| AUTH | 18 | Cadastro, login, sessão, bcrypt, limite de tentativas, proxy |
| DEMO | 5 | Conta de demonstração ligada e desligada, seed |
| PED | 37 | Checkout, compra, estorno, cancelamento, expiração do Pix, download, dono do pedido, falhas do gateway, concorrência |
| WH | 20 | Assinatura, idempotência, eventos, simulador (desligado e Pix vencido) |
| UI | 26 | Telas, checkout, ilustrações, QR do Pix, rótulos de status, XSS, redirecionamento seguro, fuso horário, tema |
| E2E | 3 | No navegador, contra o staging real: compra completa, estorno, conta demo e cancelamento |
| DOC | 1 | Swagger completo em relação ao contrato |

Além do TDD:

- **Teste de mutação.** O código foi estragado de propósito, um defeito por vez (tirar a
  checagem de dono do pedido, aceitar assinatura errada, desligar a trava do estorno...),
  para confirmar que o teste certo fica vermelho. Os testes que deixaram defeitos passar
  foram reforçados.
- **Banco real nos testes**, com o pool limitado a 5 conexões, como numa máquina pequena.
  Isso revelou um bug de esgotamento de conexões que só aparecia no CI e apareceria em
  produção.
- **E2E no navegador (Playwright):** cadastro → compra → QR → pagamento aprovado (o selo
  muda sozinho, sem recarregar) → download; estorno bloqueando o download; botão "entrar
  como demo"; cancelamento em dois cliques. Roda contra a **imagem de produção** atrás de um
  proxy, igual ao servidor, e contra o **staging real** da Juntos Se Faz.
- **CI em três jobs** a cada envio: `verify` (lint, testes, cobertura de casos), `imagem`
  (monta a imagem Docker de produção e **liga o container**) e `e2e` (os testes no
  navegador, com o token do gateway guardado como *secret* do GitHub).
- **Teste em produção:** compra completa no link público, com o Pix criado pela Juntos Se
  Faz real.

## Telas

Prints gerados automaticamente por `npm run screenshots` (Playwright), com dados reais do
staging. Todos estão em [`docs/screenshots/`](docs/screenshots/), em 375 px e 1280 px.

| Catálogo | Checkout (nome, e-mail e aceite) | Entrar (com a conta demo) |
| --- | --- | --- |
| <img src="docs/screenshots/catalogo-1280.png" alt="Catálogo" width="260"> | <img src="docs/screenshots/checkout-1280.png" alt="Página do produto com o formulário de checkout" width="260"> | <img src="docs/screenshots/entrar-1280.png" alt="Tela de login com o quadro da conta de demonstração" width="260"> |

| Pedido aguardando (QR do Pix) | Pago (linha do tempo) | Estornado |
| --- | --- | --- |
| <img src="docs/screenshots/pedido-1280.png" alt="Pedido aguardando pagamento com QR code" width="260"> | <img src="docs/screenshots/pedido-pago-1280.png" alt="Pedido pago com a linha do tempo e o botão de download" width="260"> | <img src="docs/screenshots/pedido-estornado-1280.png" alt="Pedido estornado com a linha do tempo" width="260"> |

| Cancelado | Meus pedidos | Swagger |
| --- | --- | --- |
| <img src="docs/screenshots/pedido-cancelado-1280.png" alt="Pedido cancelado" width="260"> | <img src="docs/screenshots/meus-pedidos-1280.png" alt="Lista de pedidos com selos de status" width="260"> | <img src="docs/screenshots/swagger-1280.png" alt="Documentação da API no Swagger" width="260"> |

**Tema escuro:**

<p>
  <img src="docs/screenshots/catalogo-escuro-1280.png" alt="Catálogo no tema escuro" width="68%">
  <img src="docs/screenshots/catalogo-escuro-375.png" alt="Catálogo no tema escuro, no celular" width="28%">
</p>

**No celular (375 px):**

<p>
  <img src="docs/screenshots/catalogo-375.png" alt="Catálogo no celular" width="19%">
  <img src="docs/screenshots/pedido-375.png" alt="Pedido aguardando no celular" width="19%">
  <img src="docs/screenshots/pedido-pago-375.png" alt="Pedido pago no celular" width="19%">
  <img src="docs/screenshots/pedido-cancelado-375.png" alt="Pedido cancelado no celular" width="19%">
  <img src="docs/screenshots/meus-pedidos-375.png" alt="Meus pedidos no celular" width="19%">
</p>

## Segurança

- **Senhas** com bcrypt. O limite de 72 **bytes** do bcrypt é validado (senha acima disso é
  recusada no cadastro e dá o mesmo 401 no login).
- **Sessão** guardada no PostgreSQL, cookie `HttpOnly`, `SameSite=Lax` e `Secure` em
  produção. O ID da sessão é **regenerado no login** (contra *session fixation*), e o
  logout apaga a sessão no servidor.
- **Sem enumeração de usuários:** e-mail inexistente e senha errada dão a mesma resposta,
  com o mesmo custo de tempo.
- **Limite de tentativas** de login e cadastro por IP. Atrás do proxy, o IP vem do Caddy
  (`TRUST_PROXY`); sem proxy, trocar o cabeçalho `X-Forwarded-For` não burla o limite.
- **Acesso a dados de outro usuário** responde `404` (nem revela que o pedido existe).
- **Validação com Zod** em toda entrada; o **preço vem sempre do banco**, nunca do cliente.
- **Webhook** com HMAC-SHA256 sobre o corpo bruto, comparação em tempo constante e
  idempotência.
- **Download** monta o caminho só a partir do nome do arquivo e confere a pasta (sem
  `../`).
- **XSS:** todo texto vindo do banco é escapado nas telas; **CSP** do helmet sem scripts
  inline (inclusive na página do Swagger).
- **Redirecionamento seguro** após o login: só caminhos do próprio site.
- **Erros** sem stack trace nem detalhe interno; corpo limitado a 100 kb (`413` acima disso).
- **Segredos** só em variáveis de ambiente; o app não inicia sem eles e exige `https` para o
  gateway em produção.
- **Nova tentativa segura:** nenhuma chamada ao gateway é repetida se houver chance de a
  cobrança já ter sido criada.
- **Conta de demonstração** só existe e só entra com `DEMO_ACCOUNT=true`; desligada, o login
  dela é recusado mesmo que a conta continue no banco (a senha é pública no README).
- **Simulador** só responde com `ENABLE_SIMULATOR=true`; desligado, a rota dá 404 como uma
  rota que não existe (nem revela que existe) e a tela não mostra os botões.
- **Em produção:** HTTPS com HSTS, e só o proxy fica exposto (app e banco sem porta pública).

## Deploy

A aplicação roda numa **AWS EC2 `t3.micro`** (São Paulo) com Docker Compose:
**Caddy** (HTTPS automático com Let's Encrypt) → **app** → **PostgreSQL**. Só o Caddy fica
exposto à internet.

O tamanho da máquina foi escolhido **por medição**, não por estimativa: no pior momento a
loja usa ~650 MiB de 1 GiB, com 2 GB de swap como reserva.

Passo a passo, arquitetura e como desligar sem deixar custo: [`docs/deploy.md`](docs/deploy.md).

```bash
deploy/deploy.sh <ip-do-servidor>   # envia o código e atualiza os containers
```

## Principais decisões técnicas

| Decisão | Por quê |
| --- | --- |
| Postgres como fonte da verdade do status | O staging do gateway não guarda estado |
| Máquina de estados em função pura | Testável linha a linha e usada por pedidos e webhook |
| Gateway atrás de uma interface, com versão falsa | Testes sem internet; trocar de gateway mexe numa pasta |
| Webhook real com remetente simulado | O gateway de testes não envia webhooks |
| Dinheiro em centavos inteiros | Evita erro de arredondamento (0,1 + 0,2 ≠ 0,3) |
| Status por polling a cada 5 s | O mais simples com EJS, sem WebSocket |
| Compra exige login | Cada pedido tem dono: histórico e download protegido |
| Trava por pedido sem fila (`pg_try_advisory_xact_lock`) | Evita estorno duplicado sem esgotar o pool de conexões |
| Nova tentativa só quando é certo que não processou | Evita cobrança duplicada |
| Cancelado é um status final, só a partir de aguardando | Máquina de estados simples, sem corrida com o simulador |
| Conta demo ligada por variável de ambiente | Tira o cadastro do caminho de quem avalia, sem deixar uma conta aberta em qualquer ambiente |
| Contrato da API escrito antes do código | Permitiu desenvolver os módulos em paralelo sem conflito |
| Só o proxy exposto em produção | Menor superfície de ataque |

## Uso de inteligência artificial

Usei IA como ferramenta de produtividade, dentro de um processo que eu montei para manter
as decisões e a qualidade sob o meu controle: a IA executava, eu definia, revisava e
aprovava.

### Ferramentas

- **Claude Code**: planejamento, documentação e apoio na implementação e na revisão.
- **Google Antigravity (Gemini)**: implementação dos módulos.
- **GitHub Copilot CLI**: implementação e revisão de código.
- **Orca**: rodar várias tarefas em paralelo, cada uma na sua cópia do repositório, a
  partir de um fluxo de orquestração que eu mesmo configurei.

### Como conduzi o projeto

- **Defini o produto e a arquitetura:** a loja de produtos digitais, o gateway Juntos Se
  Faz, a stack (Node, Express, TypeScript, EJS, PostgreSQL, Docker), as regras de negócio
  (compra só com login, download só com pagamento aprovado) e o deploy na AWS.
- **Aprovei, uma a uma, as 155 regras de comportamento** (os casos de teste em português)
  antes de qualquer linha de código, e decidi cada regra nova que surgiu nas revisões.
- **Montei o processo de qualidade:** TDD a partir dessas regras, revisão por um modelo de
  outro fornecedor (quem escreve não revisa), um revisor dedicado aos testes e teste de
  mutação.
- **Aprovei cada merge na `main`** e cada correção, e todos os commits são meus.
- **Configurei a infraestrutura na AWS** (conta, segurança, máquina, firewall e endereço
  fixo), dimensionei a máquina com base em medição e validei a loja no ar.
- **Dirigi a identidade visual** e revisei as telas.

### Em quais etapas e com qual finalidade

A IA entrou no planejamento, na implementação, na revisão, no deploy e na documentação,
com uma finalidade: **entregar no prazo de 3 dias úteis com qualidade de produção**,
deixando para a IA o trabalho repetitivo e ficando com as decisões, a revisão e a
validação.

### Quais partes tiveram auxílio de IA

O código (back-end, testes, telas, Docker, CI e deploy) e os documentos foram produzidos
com auxílio de IA a partir das minhas especificações: o contrato da API, as regras em
português e as decisões técnicas registradas ao longo do projeto.

### Como validei o código

1. **Regras antes do código:** cada teste tem o mesmo título da regra que aprovei, e
   `npm run casos` garante que nenhuma regra fica sem teste.
2. **TDD comprovado:** cada entrega precisava mostrar os testes falhando antes do código e
   passando depois.
3. **Revisão cruzada** entre fornecedores diferentes em todos os módulos.
4. **Teste de mutação:** o código foi estragado de propósito para provar que os testes
   percebem. Os testes que deixaram defeitos passar foram reforçados.
5. **Verificação independente** de cada entrega (lint, tipos e a suíte inteira), **CI** a
   cada envio e **teste manual em produção**, com uma compra completa no link público.

Esse processo pegou bugs reais antes da entrega: **estorno duplicado** em cliques
simultâneos, **Pix órfão** quando o banco falhava depois do gateway, **pool de conexões
esgotado** em máquinas pequenas, um **container que não ligava** por falta de um arquivo
na imagem e o limite de **72 bytes** do bcrypt. Na rodada final, a revisão e os testes no
navegador ainda pegaram: nova tentativa em **503** (podia duplicar cobrança), a conta demo
**continuar entrando** depois de desligada, os horários **3 horas adiantados** no servidor e
a imagem Docker **sem um arquivo** que o seed passou a usar.

Entendo e sei explicar cada decisão, a arquitetura, as regras de negócio e a
implementação.

## Limitações e próximos passos

- O Pix do staging **não pode ser pago**; o simulador substitui o banco e o gateway. Com um
  gateway de produção, bastaria apontar o webhook real para `/webhooks/juntosefaz`.
- Status por polling; com mais usuários, valeria Server-Sent Events ou WebSocket.
- PostgreSQL em container na própria EC2; o próximo passo seria **RDS** com backup
  automático, e os arquivos de `storage/` iriam para o **S3**, entregues por URL assinada
  com validade curta (hoje o app lê o arquivo do disco depois de conferir dono e status).
- Imagem montada no servidor; o ideal seria montar no CI, publicar num registry e fazer
  deploy automático a cada merge.
- `npm audit --omit=dev` aponta avisos no **Prisma CLI** e no **Zod** cuja correção exige
  versões com mudanças incompatíveis (Prisma 7, Zod 4). O do Prisma está na CLI de migração,
  que só lê a nossa própria configuração no deploy; o do Zod (consumo de memória com coleções
  gigantes) é contido pelo limite de 100 kb no corpo e por nenhum schema validar listas.
  A imagem Docker já não leva as dependências de desenvolvimento.
- **Cancelar × pagamento confirmado ao mesmo tempo:** hoje o único remetente de webhook é o
  simulador, que usa a mesma trava por pedido. Com um gateway real, um webhook de "pago" pode
  chegar enquanto o cliente cancela; a garantia vem do próprio gateway, que recusa cancelar
  um pagamento já pago (a loja responde 502 e o pedido segue pago). O receptor do webhook não
  usa a trava de propósito, para não travar esperando o simulador.
- Painel administrativo e programa de afiliados ficaram fora do escopo.

## Documentação complementar

| Documento | Conteúdo |
| --- | --- |
| [`docs/api-contrato.md`](docs/api-contrato.md) | Contrato da API: rotas, erros, status, banco, variáveis |
| [`docs/casos-de-teste.md`](docs/casos-de-teste.md) | As 155 regras em português |
| [`docs/gateway-juntosefaz.md`](docs/gateway-juntosefaz.md) | Reconhecimento do gateway e implicações |
| [`docs/gateway-validacao.md`](docs/gateway-validacao.md) | Verificações reais no staging e limitações contornadas |
| [`docs/deploy.md`](docs/deploy.md) | Deploy na AWS, medição de memória, custos |
| [`docs/guia-de-estilo.md`](docs/guia-de-estilo.md) | Identidade visual "painel" |
| [`docs/openapi.yaml`](docs/openapi.yaml) | Especificação OpenAPI |
| [`docs/desafio-tecnico.md`](docs/desafio-tecnico.md) | Regulamento do desafio |

---

Feito por **Heitor Ricardo** · [github.com/HeitorM50](https://github.com/HeitorM50)
