# Guia de estilo — Loja Dev

Identidade visual **"painel"**: a loja se parece com um equipamento. Módulos
brancos sobre fundo de alumínio, fios de 1 px, rótulos técnicos em mono, um
laranja chapado só para o que se aperta e linhas de circuito como única
ornamentação.

Os tokens abaixo são os mesmos de `public/css/app.css` (seção 01). Ao mudar um
valor, mude nos dois lugares.

## 00 · Princípios

1. **Leve primeiro.** Sem framework e sem imagens decorativas. Uma fonte de
   texto e uma de títulos, ícones e miniaturas em CSS/SVG. Meta: página inicial
   abaixo de 100 KB transferidos (hoje: ~60 KB com gzip).
2. **Ornamento só na vitrine.** Bloco laranja, circuitos e número de série
   ficam no topo do catálogo e em telas vazias. Formulários, pedidos e o Pix
   ficam limpos.
3. **Painel, não página.** Módulos com fio de 1 px, códigos em mono e estados
   visíveis como LEDs: o usuário sempre sabe o que está acontecendo.
4. **Contraste AA sempre.** Texto com 4.5:1 ou mais, bordas de controle com
   3:1 ou mais, foco sempre visível.

## 01 · Cores

| Token            | Hex       | Uso                                  |
| ---------------- | --------- | ------------------------------------ |
| `--bg`           | `#e6e6e3` | Alumínio — fundo da página           |
| `--surface`      | `#f6f6f4` | Módulo — cards e painéis             |
| `--plate`        | `#ffffff` | Chapa — campos e miniaturas          |
| `--ink`          | `#121212` | Tinta — texto e fios fortes          |
| `--ink-2`        | `#33332f` | Texto secundário                     |
| `--muted`        | `#5f5f5b` | Rótulos e textos de ajuda            |
| `--line`         | `#cfcfca` | Divisórias leves                     |
| `--line-strong`  | `#84847e` | Bordas de controle e fios de módulo  |
| `--orange`       | `#ff5a1f` | Ação principal                       |
| `--orange-hover` | `#ec4b12` | Hover da ação principal              |

Status (texto sobre fundo):

| Status        | Texto     | Fundo     | Contraste |
| ------------- | --------- | --------- | --------- |
| Pago (`ok`)   | `#1f6b3a` | `#dcebe0` | 5.3:1     |
| Aguardando    | `#8a4b00` | `#fbe3c8` | 5.5:1     |
| Erro / recusa | `#b3261e` | `#f6dcd9` | 5.0:1     |
| Info          | `#1d4f8a` | `#dbe6f3` | 6.6:1     |
| Neutro        | `#33332f` | `#dcdcd8` | 9.2:1     |

Contrastes de base: tinta/alumínio 15.0, tinta/módulo 17.3, apoio/alumínio 5.1,
tinta/laranja 6.0.

Regras:

- **Laranja nunca é cor de texto nem de ícone solto** (2.5:1 no alumínio).
  Só preenchimento: botão principal, bloco da vitrine, marca e pequenas peças.
- Texto e ícones sobre laranja são sempre tinta.
- Verde, âmbar, vermelho e azul são só para status e avisos, nunca decoração.

### Tema escuro ("contratipo")

O alumínio vira grafite e os módulos viram chapas escuras. O laranja **não
muda** e o texto sobre ele é sempre `--on-orange` (#121212) nos dois temas.

| Token           | Claro     | Escuro    | Contraste no escuro |
| --------------- | --------- | --------- | ------------------- |
| `--bg`          | `#e6e6e3` | `#161615` | —                   |
| `--surface`     | `#f6f6f4` | `#1e1e1c` | —                   |
| `--plate`       | `#ffffff` | `#262624` | —                   |
| `--ink`         | `#121212` | `#ecebe6` | 14.0:1              |
| `--ink-2`       | `#33332f` | `#c4c3bc` | 9.4:1               |
| `--muted`       | `#5f5f5b` | `#9a9993` | 5.8:1               |
| `--line`        | `#cfcfca` | `#34342f` | —                   |
| `--line-strong` | `#84847e` | `#74746e` | 3.6:1 (borda)       |
| `--ok`          | `#1f6b3a` | `#7ad19a` sobre `#16301f` | 7.7:1 |
| `--warn`        | `#8a4b00` | `#f4b860` sobre `#33250f` | 8.4:1 |
| `--danger`      | `#b3261e` | `#ff8a7e` sobre `#3a1714` | 7.0:1 |
| `--info`        | `#1d4f8a` | `#8fb8f0` sobre `#15253a` | 7.6:1 |
| `--shadow-ink`  | `#121212` | `#000000` | sombras duras       |
| `--logo-plate`  | `#121212` | `#ecebe6` | placa da logo       |

Regras:

- **Como o tema é escolhido:** automático pelo sistema
  (`prefers-color-scheme`) ou pelo botão do cabeçalho, que alterna
  automático → claro → escuro e salva em `localStorage` (`ld-tema`). A escolha
  vira `data-theme="light|dark"` no `<html>`.
- **Sem piscar:** `public/js/theme.js` roda no `<head>`, sem `defer` e antes do
  CSS (caso UI-21). É arquivo próprio porque o CSP bloqueia script inline. Sem
  JS, o botão fica escondido e o tema segue só o sistema.
- **Componentes só por token.** Texto ou borda sobre laranja usa
  `--on-orange`; sombra dura usa `--shadow-ink`. Nunca `--ink` sobre laranja.
- **Ilustrações não têm versão escura:** os SVGs não têm fundo embutido. O
  card pinta o fundo, e os aparelhos brancos ficam sobre alumínio ou grafite.
- Os tokens escuros aparecem duas vezes no CSS (no `@media` e em
  `[data-theme='dark']`): ao mudar um valor, mude nos dois blocos.

## 02 · Tipografia

| Papel           | Família                             | Peso      | Arquivo                      |
| --------------- | ----------------------------------- | --------- | ---------------------------- |
| Títulos/display | **Tektur** (variável, largura 75–100%) | 700–800 | `fonts/tektur-latin.woff2` · 19 KB |
| Texto e UI      | **Geist** (variável)                | 400–700   | `fonts/geist-latin.woff2` · 29 KB  |
| Código/rótulos  | `ui-monospace` do sistema           | 500–600   | 0 KB                         |

Escala (px · peso · caixa):

| Token        | Tamanho | Uso                                          |
| ------------ | ------- | -------------------------------------------- |
| display-xl   | 64      | Número de série da vitrine, código de erro   |
| display      | 40      | Título da vitrine, preço do produto          |
| h1/h2        | 28      | Título de página (Tektur, 85% de largura)    |
| h3           | 20      | Título de painel                             |
| lead         | 17      | Subtítulo                                    |
| corpo        | 15      | Texto corrido                                |
| pequeno      | 13      | Ajuda, descrição de card                     |
| código       | 11      | Rótulos mono em MAIÚSCULAS, IDs, datas       |

Regras de caixa (sempre via CSS `text-transform`, nunca mudando o texto no
HTML — os testes conferem os textos originais):

- **minúsculas:** marca, títulos, navegação, botões, rótulos de campo.
- **Frase normal:** textos, descrições, avisos e mensagens de erro.
- **MAIÚSCULAS em mono:** códigos de produto, IDs, status, datas técnicas.
- Nunca minúsculas em texto longo.
- Preços e números com `font-variant-numeric: tabular-nums`.

## 03 · Espaço e forma

- Espaçamento na base 4: `--s-1` 4 · 8 · 12 · 16 · 24 · 32 · 48 · `--s-8` 64.
- Quebras de layout: **420**, **680** e **1000 px** (mobile-first).
  Catálogo: lista compacta → 2 colunas → 4 colunas.
- Conteúdo até 1120 px, margem lateral de 16 px (24 px a partir de 680).
- Raios: `--r-1` 1 px (badges, chips), `--r-2` 2 px (botões, campos),
  `--r-3` 3 px (módulos). Exceções: pílula e botão redondo dentro do módulo.
- Fios: 1 px. Grupos de módulos usam fios compartilhados (sem gap visível).
- Sombras **duras**, sem desfoque: `6px 6px 0` 10% no módulo, `3px 3px 0`
  tinta no botão principal, `8px 8px 0` tinta no card de login.
- Sem gradientes.

## 03b · Logo

Logo **"terminal"**: a placa chanfrada da marca em tinta, com o prompt `>_` de
terminal (seta laranja, cursor branco). Diz "loja para devs" sem texto e
continua legível em 16 px.

| Arquivo                | Uso                                              |
| ---------------------- | ------------------------------------------------ |
| `public/img/logo.svg`  | Símbolo isolado (265 B), para README e redes     |
| `public/favicon.svg`   | Ícone da aba (mesmo desenho, sem animação)       |
| `partials/header.ejs`  | Símbolo inline (22 px) + "loja dev" em Tektur    |

Regras:

- No cabeçalho, o cursor pisca (`steps(2)`, 1.1 s) e fica laranja no hover.
  Com "reduzir movimento", fica parado.
- Sobre fundo laranja, a seta vira branca. Sobre fundo preto, a placa fica
  clara (`--surface`) e o cursor vira tinta.
- O nome é sempre "loja dev" em minúsculas, em Tektur.
- Não distorcer, não girar e não trocar as cores do símbolo.

## 04 · Ícones

Traço de 1.5 px, pontas retas, cantos vivos, grade de 16 px, SVG inline.
Sempre com texto ao lado ou `aria-label`. Sem biblioteca de ícones.

## 05 · Elementos gráficos

| Elemento            | Como é                                         | Onde pode aparecer             |
| ------------------- | ---------------------------------------------- | ------------------------------ |
| Linha de circuito   | 1 px, dobras de 45°, ponto na ponta            | Vitrine e estados vazios       |
| Corte em degraus    | Bloco laranja com `clip-path` em escada        | Vitrine (no máximo 1 por tela) |
| Códigos e chip      | `LD/CT_01`, `PX/QR_01`, chip preto numerado    | Rótulos de tela, produto, pedido |
| Marcadores          | Par de quadrados, caixa com X, setas `>>>`     | Pontuar rótulos, nunca substituir texto |
| Módulo              | Chapa branca com parafusos, pílula, botão, perfuração, sigla | Miniatura de produto sem ilustração |
| Número de série     | `LD-<sigla>` em display gigante                | Só na vitrine                  |
| Slot livre          | Placa tracejada + circuito, "novos materiais em breve" | Fim da grade do catálogo, ocupando as colunas que sobram na última linha |

### Ilustrações dos produtos (estilo "objeto")

Cada produto vira um aparelho do painel, em SVG de 240 × 240 com o fundo
alumínio embutido. Os 5 arquivos somam ~8 KB.

| Produto                         | Objeto                                         |
| ------------------------------- | ---------------------------------------------- |
| `guia-git-iniciantes`           | Tela com o gráfico de branches                 |
| `templates-readme`              | Folha com marcador, `#` e selo `.MD`           |
| `checklist-entrevista-junior`   | Painel de chaves (3 de 4 ligadas)              |
| `snippets-express`              | Cartucho com `{ }` e pinos de contato          |
| `mapa-estudos-node`             | Placa de circuito com a trilha S1 → S8         |

Como funciona:

- Arquivo em `public/img/produtos/<slug>.svg`. O helper `imagemProduto(slug)`
  lê a pasta uma vez e só devolve slugs que existem nela (caso UI-19).
- Produto **sem** arquivo continua com o "módulo" em CSS: nada quebra quando
  entra um produto novo.
- `<img alt="">` (a imagem é decorativa, o nome já está no card), com
  `width`/`height` fixos, `loading="lazy"` na grade e `fetchpriority="high"`
  na vitrine e na página do produto.
- Cores só da paleta, traço de 2 px em tinta, sombra dura de 7 px, no máximo
  dois elementos laranja por desenho.

A sigla do produto vem de `siglaProduto(slug)`: a inicial de até três partes do
slug (`guia-git-iniciantes` → `GGI`). É estável e só existe na interface.

## 06 · Movimento

| Token        | Valor                        | Uso                         |
| ------------ | ---------------------------- | --------------------------- |
| `--t-fast`   | 120 ms                       | Hover, troca de cor         |
| `--t-base`   | 200 ms                       | Troca de estado             |
| `--t-slow`   | 320 ms                       | Entrada de elementos        |
| `--t-draw`   | 900 ms                       | Desenho da linha de circuito |
| `--ease-out` | `cubic-bezier(.2,.8,.2,1)`   | Tudo que entra              |
| `--ease-in`  | `cubic-bezier(.5,0,.9,.4)`   | Tudo que sai                |

Movimento mecânico e curto: as coisas encaixam, não flutuam.

- Botão principal "afunda" ao clicar (desloca 3 px e perde a sombra).
- Módulo do card levanta no hover (-3 px + sombra tinta) e o botão gira 90°.
- LED do status "aguardando" pisca (`steps(2)`, 1.2 s). É o único que pisca.
- Status "pago" e painel de download entram com um pulso verde.
- Vitrine: bloco laranja entra em cortina e o circuito se desenha (só no load).
- Avisos e painel do Pix sobem 8 px ao aparecer.
- Com `prefers-reduced-motion: reduce`, tudo vira troca instantânea.

## 07 · Componentes

### Botões

| Variante      | Classe          | Quando usar                                  |
| ------------- | --------------- | -------------------------------------------- |
| Principal     | `.btn-primary`  | A ação da tela (comprar, pagar, entrar). **Uma por tela.** |
| Secundário    | `.btn-secondary`| Ações de apoio (ver pedido, explorar)        |
| Fantasma      | `.btn-ghost`    | Ações discretas (sair, estornar)             |
| Sucesso/Perigo| `.btn-success` / `.btn-danger` | Simulador do gateway, ações destrutivas |

Tamanhos: `.btn-sm` 32 px, padrão 42 px, `.btn-lg` 52 px (só ação principal).
`.btn-block` ocupa a largura. Estados: hover, foco (anel tinta de 2 px),
`:disabled` (45% de opacidade) e carregando (texto "Gerando Pix...").

### Campos

`.form-field` > `.form-label` + `.form-input` + `.field-error`.
Foco: borda tinta + anel laranja de 3 px. Erro: `aria-invalid="true"` deixa a
borda vermelha e o texto aparece em `.field-error`. Rótulo sempre visível;
placeholder só dá exemplo.

### Status do pedido

`.badge` + `.badge--{pending|approved|declined|failed|expired|refunded}`.
Mono, maiúsculas, quadradinho de LED. `.badge--lg` no detalhe do pedido.
Os rótulos em português vêm de `STATUS_LABELS` (contrato UI-06).

### Avisos

`#page-alert` com `.alert--error`, `--success`, `--info` ou `--warning`.
Borda esquerda de 4 px na cor do status.

### Etapas da compra

`ol.steps` com `data-step="pedido|pagamento|download"`. O destaque segue o
`data-order-status` do `<article>`, que o `order.js` já atualiza no polling:
nenhum JS extra.

## 08 · Desempenho

- Fontes: subset latin, `font-display: swap`, `preload` no `<head>` e cache de
  1 ano (`immutable`) em `/fonts`.
- Favicon em SVG (188 bytes).
- Em produção, o Caddy deve comprimir as respostas (`encode gzip zstd`): o CSS
  cai de 34 KB para 7 KB.
- Fontes sob licença SIL Open Font License 1.1: Geist (Vercel) e Tektur
  (Adam Jagosz).
