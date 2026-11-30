# Loja Dev

[![CI](https://github.com/HeitorM50/loja-dev-juntosefaz/actions/workflows/ci.yml/badge.svg)](https://github.com/HeitorM50/loja-dev-juntosefaz/actions/workflows/ci.yml)

Loja de produtos digitais (guias, templates e checklists para devs iniciantes) com
**pagamento Pix pelo gateway Juntos Se Faz**, em ambiente de testes. O cliente cria uma
conta, compra, paga e o **download só é liberado quando o pagamento é aprovado**.

**Aplicação no ar:** https://lojadev.duckdns.org
**Documentação da API (Swagger):** https://lojadev.duckdns.org/api/docs/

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
- [Arquitetura](#arquitetura)
- [Tecnologias](#tecnologias)
- [Como executar localmente](#como-executar-localmente)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [API](#api)
- [Testes e qualidade](#testes-e-qualidade)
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
- Compra com **Pix** gerado pelo gateway Juntos Se Faz.
- Tela do pedido com o **status atualizado automaticamente** (a cada 5 s), o **QR code
  do Pix** (gerado no servidor a partir do código do gateway, marcado como de teste e não
  pagável), o código com botão de copiar e uma trilha *pedido → pagamento → download*.
- **Simulador de pagamento** (aprovar ou recusar), porque o Pix do ambiente de testes não
  pode ser pago de verdade.
- **Download liberado só com o pagamento aprovado** e só para o dono do pedido.
- "Meus pedidos": histórico com o selo de status de cada compra e a linha do tempo de
  cada mudança (de onde veio: API, webhook ou gateway).
- Estorno de um pedido pago, que bloqueia o download de novo.

**Por baixo**
- API REST documentada em **OpenAPI/Swagger**.
- **Webhook** assinado (HMAC-SHA256), com proteção contra eventos repetidos.
- **Máquina de estados** do pagamento: transições proibidas são recusadas.
- Mensagens de erro claras em todas as telas e respostas no mesmo formato em toda a API.
- Interface responsiva (testada em 375 px e 1280 px) e acessível (rótulos, foco visível,
  área de aviso `role="alert"`).

### Roteiro rápido para testar no link público

1. Abra https://lojadev.duckdns.org e clique em **cadastrar**.
2. Escolha um produto → **comprar**. O pedido nasce como *Aguardando pagamento*.
3. Clique em **simular pagamento aprovado**. Em até 5 s o selo vira *Pago*.
4. Clique em **baixar**. Faça outra compra e teste **simular pagamento recusado**.

## Gateway escolhido: Juntos Se Faz

**Gateway:** [Juntos Se Faz](https://www.juntosefaz.com.br/gateway), ambiente **staging**
(sem movimentação de dinheiro real).

- API REST com autenticação `Authorization: Bearer <token>`.
- Base: `https://www.juntosefaz.com.br/gateway/api/v1`.
- Recurso usado: `payments` (criação com `method: "pix"`, aprovação, recusa e estorno).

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
       approved --> refunded: estorno
       approved --> [*]
       declined --> [*]
       failed --> [*]
       expired --> [*]
       refunded --> [*]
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

    C->>L: POST /api/orders { productSlug }
    L->>DB: cria pedido "pending" (preço vem do banco)
    L->>G: POST /payments { amount, method: "pix" }
    G-->>L: { id, pix_code }
    L->>DB: guarda id do pagamento e pix_code
    L-->>C: 201 pedido + código Pix
    loop a cada 5 s
        C->>L: GET /api/orders/:id
    end
    C->>L: POST /api/orders/:id/simular-pagamento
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
| 401 | credencial inválida | `502 PAYMENT_PROVIDER_ERROR` com mensagem amigável |
| 422 | erro de validação | idem |
| 429, 5xx, timeout, sem rede | gateway indisponível | idem |
| 400, 403, 404 | erro de integração (nosso, não adianta repetir) | idem |

Se o gateway falhar na criação, o pedido fica gravado como `failed`. O token **nunca**
aparece em respostas nem em logs.

### Concorrência

Dois cliques ao mesmo tempo em "estornar" fariam o gateway devolver o dinheiro duas vezes.
Estorno e simulação usam uma **trava por pedido** no PostgreSQL
(`pg_try_advisory_xact_lock`): só uma ação por pedido acontece de cada vez, e quem chega
com a trava ocupada recebe `409` na hora, sem segurar conexão do banco esperando.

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
│  ├─ orders/          # pedidos, estorno, download
│  ├─ webhooks/        # receptor do webhook e simulador de pagamento
│  ├─ products/        # catálogo
│  └─ pages/           # rotas das telas
├─ docs/               # Swagger UI
└─ views/              # templates EJS
prisma/                # schema, migrations e seed
tests/                 # 124 testes automáticos (um por caso)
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
npm test                       # 124 testes
npm run casos                  # confere se todo caso de teste tem um teste
npm run lint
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
| POST | `/api/orders/:id/simular-pagamento` | ✔ | Simula o banco e o gateway |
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

**125 casos** (124 automáticos + 1 conferência visual):

| Grupo | Casos | O que cobre |
| --- | --- | --- |
| BASE | 10 | Servidor, erros, cabeçalhos de segurança, variáveis de ambiente, saúde |
| DOM | 16 | Máquina de estados, histórico, concorrência, centavos |
| GW | 11 | Cliente do gateway, timeout, erros, token nunca exposto, chamada real ao staging |
| PROD | 3 | Catálogo |
| AUTH | 18 | Cadastro, login, sessão, bcrypt, limite de tentativas, proxy |
| PED | 28 | Compra, estorno, download, dono do pedido, falhas do gateway, concorrência |
| WH | 18 | Assinatura, idempotência, eventos, simulador |
| UI | 20 | Telas, ilustrações, QR do Pix, rótulos de status, XSS, redirecionamento seguro, responsividade |
| DOC | 1 | Swagger completo em relação ao contrato |

Além do TDD:

- **Teste de mutação.** O código foi estragado de propósito, um defeito por vez (tirar a
  checagem de dono do pedido, aceitar assinatura errada, desligar a trava do estorno...),
  para confirmar que o teste certo fica vermelho. Os testes que deixaram defeitos passar
  foram reforçados.
- **Banco real nos testes**, com o pool limitado a 5 conexões, como numa máquina pequena.
  Isso revelou um bug de esgotamento de conexões que só aparecia no CI e apareceria em
  produção.
- **CI em dois jobs:** `verify` (lint, testes, cobertura de casos) e `imagem`, que monta a
  imagem Docker de produção e **liga o container** para conferir que ele responde. Esse
  segundo job existe porque um arquivo faltando dentro da imagem passou pelos testes.
- **Teste em produção:** compra completa no link público, com o Pix criado pela Juntos Se
  Faz real.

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
- **Aprovei, uma a uma, as 125 regras de comportamento** (os casos de teste em português)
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
na imagem e o limite de **72 bytes** do bcrypt.

Entendo e sei explicar cada decisão, a arquitetura, as regras de negócio e a
implementação.

## Limitações e próximos passos

- O Pix do staging **não pode ser pago**; o simulador substitui o banco e o gateway. Com um
  gateway de produção, bastaria apontar o webhook real para `/webhooks/juntosefaz`.
- Status por polling; com mais usuários, valeria Server-Sent Events ou WebSocket.
- PostgreSQL em container na própria EC2; o próximo passo seria **RDS** com backup
  automático.
- Imagem montada no servidor; o ideal seria montar no CI, publicar num registry e fazer
  deploy automático a cada merge.
- `npm audit` aponta avisos em dependências do **Prisma** e do **Zod** cuja correção exige
  versões com mudanças incompatíveis (Prisma 7, Zod 4). O risco do Zod (consumo de memória
  com coleções gigantes) é contido pelo limite de 100 kb no corpo das requisições.
- Painel administrativo e programa de afiliados ficaram fora do escopo.

## Documentação complementar

| Documento | Conteúdo |
| --- | --- |
| [`docs/api-contrato.md`](docs/api-contrato.md) | Contrato da API: rotas, erros, status, banco, variáveis |
| [`docs/casos-de-teste.md`](docs/casos-de-teste.md) | As 125 regras em português |
| [`docs/gateway-juntosefaz.md`](docs/gateway-juntosefaz.md) | Reconhecimento do gateway e implicações |
| [`docs/deploy.md`](docs/deploy.md) | Deploy na AWS, medição de memória, custos |
| [`docs/guia-de-estilo.md`](docs/guia-de-estilo.md) | Identidade visual "painel" |
| [`docs/openapi.yaml`](docs/openapi.yaml) | Especificação OpenAPI |
| [`docs/desafio-tecnico.md`](docs/desafio-tecnico.md) | Regulamento do desafio |

---

Feito por **Heitor Ricardo** · [github.com/HeitorM50](https://github.com/HeitorM50)
