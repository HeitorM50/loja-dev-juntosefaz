# Casos de teste — Loja Dev

> **Como ler:** cada linha é uma regra do sistema, escrita em português. Antes de
> qualquer código existir, cada caso vira um teste automático com **exatamente** o mesmo
> título (`ID — Caso`). O teste roda primeiro **vermelho** (o código ainda não existe) e
> depois **verde**. `npm run casos` garante que nenhum caso fica sem teste.
>
> **Como revisar:** pergunte, para cada grupo, *"isso é o que eu quero?"* e *"faltou
> algum caso?"*. Marque o que quiser mudar e o caso é ajustado antes do código.

Legenda da coluna **Tipo**: `unid.` = testa uma função sozinha · `integr.` = chama a API
de verdade, com banco de verdade · `manual` = conferido a olho (screenshot) · `e2e` = fala
com a Juntos Se Faz real.

---

## BASE — O esqueleto do servidor (tarefa #1)

| ID      | Caso                                                                                           | Tipo    |
| ------- | ---------------------------------------------------------------------------------------------- | ------- |
| BASE-01 | `GET /health` com o banco no ar responde 200 com `status: "ok"`                                | integr. |
| BASE-02 | Rota que não existe responde 404 no formato padrão de erro                                     | integr. |
| BASE-03 | JSON malformado no corpo responde 400 `INVALID_JSON`, sem mostrar detalhes internos            | integr. |
| BASE-04 | Erro inesperado responde 500 com mensagem genérica e sem stack trace                           | integr. |
| BASE-05 | O app se recusa a iniciar se faltar `JSF_API_TOKEN`, `SESSION_SECRET` ou `WEBHOOK_SECRET` (ou se um segredo for curto demais, ou o gateway não for https em produção), e diz exatamente qual variável está errada | unid. |
| BASE-06 | As respostas trazem cabeçalhos de segurança (ex.: `X-Content-Type-Options: nosniff`)           | integr. |
| BASE-07 | O seed cria os produtos do catálogo, e rodar o seed duas vezes não duplica nada                | integr. |
| BASE-08 | Corpo maior que o limite responde 413 `PAYLOAD_TOO_LARGE` no formato padrão de erro, e não 500 | integr. |
| BASE-09 | A rota de teste `/__test/login` só existe com NODE_ENV=test (404 em development e production), e o servidor real se recusa a iniciar com NODE_ENV=test | integr. |
| BASE-10 | `GET /health` com o banco fora do ar responde 503 com `status: "error"` e `db: "down"`         | integr. |

## DOM — Máquina de estados do pagamento (tarefa #1)

| ID     | Caso                                                                                                | Tipo    |
| ------ | --------------------------------------------------------------------------------------------------- | ------- |
| DOM-01 | De "aguardando" pode ir para "pago"                                                                 | unid.   |
| DOM-02 | De "aguardando" pode ir para "recusado"                                                             | unid.   |
| DOM-03 | De "aguardando" pode ir para "falhou"                                                               | unid.   |
| DOM-04 | De "aguardando" pode ir para "expirado"                                                             | unid.   |
| DOM-05 | De "pago" pode ir para "estornado"                                                                  | unid.   |
| DOM-06 | De "recusado" **não** pode ir para "estornado" (nunca foi pago)                                     | unid.   |
| DOM-07 | De "pago" **não** pode voltar para "aguardando"                                                     | unid.   |
| DOM-08 | Estados finais (recusado, falhou, expirado, estornado) não vão para lugar nenhum                    | unid.   |
| DOM-09 | Ir para o mesmo status de novo é "sem mudança": não é erro e não grava histórico                    | unid.   |
| DOM-10 | Um status desconhecido é rejeitado                                                                  | unid.   |
| DOM-11 | Mudar o status de um pedido grava o novo status e uma linha no histórico (de, para, origem, data)   | integr. |
| DOM-12 | Uma mudança proibida não altera nada no banco                                                       | integr. |
| DOM-13 | Centavos viram reais para o gateway sem erro de arredondamento (3990 → 39.9, 1999 → 19.99, 100 → 1, 1 → 0.01), e valores negativos ou quebrados são recusados | unid.   |
| DOM-14 | Todas as combinações de/para, agora com `cancelled`, batem com a tabela de status do contrato | unid.   |
| DOM-15 | Duas mudanças iguais ao mesmo tempo no mesmo pedido gravam um histórico só, e nenhuma delas dá erro | integr. |
| DOM-16 | Mudar o status de um pedido inexistente dá "não encontrado", e um status desconhecido é recusado sem tocar no banco | integr. |
| DOM-17 | De "aguardando" pode ir para "cancelado", e "cancelado" é final                                     | unid.   |

## GW — Cliente do gateway Juntos Se Faz (tarefa #1)

Testado contra um **gateway falso local** que finge ser a Juntos Se Faz.

| ID    | Caso                                                                                                   | Tipo    |
| ----- | ------------------------------------------------------------------------------------------------------ | ------- |
| GW-01 | Criar Pix envia `POST /payments` com valor em reais, `BRL`, `pix`, a referência do pedido e o token Bearer | unid. |
| GW-02 | Resposta 201 do gateway devolve o id do pagamento, o status e o código Pix                             | unid.   |
| GW-03 | Gateway respondendo 401 vira erro "credencial do gateway inválida"                                     | unid.   |
| GW-04 | Gateway respondendo 422 vira erro de validação do gateway                                              | unid.   |
| GW-05 | Gateway respondendo 429 ou 5xx vira erro "gateway indisponível"                                        | unid.   |
| GW-06 | Gateway que demora mais de 5 segundos vira erro "gateway indisponível"                                 | unid.   |
| GW-07 | Aprovar, recusar e estornar chamam `/payments/:id/approve`, `/decline` e `/refund`                     | unid.   |
| GW-08 | O token nunca aparece em mensagens de erro nem em logs                                                 | unid.   |
| GW-09 | Com o token real, criar um Pix na Juntos Se Faz staging devolve um `pix_code` (só roda se houver token) | e2e    |
| GW-10 | Gateway que responde sucesso sem `id` ou sem `pix_code`, com JSON quebrado, ou que recusa a conexão vira erro "gateway indisponível" | unid. |
| GW-11 | Gateway respondendo 400, 403 ou 404 vira "erro de integração" (não adianta tentar de novo) e fica registrado no log sem o token | unid. |
| GW-12 | Criar Pix tenta de novo (até 2 novas tentativas, esperando 300 ms e depois 900 ms) só quando é certo que o gateway não processou: falha de conexão ou de DNS antes do envio, ou 429 (respeitando o `Retry-After`, em segundos ou em data, com teto de 2 s); a nova tentativa usa a mesma referência do pedido | unid. |
| GW-13 | Qualquer resposta 5xx (inclusive 503), timeout ou conexão cortada no meio: criar Pix não tenta de novo, porque o pagamento pode ter sido criado (evita cobrança duplicada) | unid. |
| GW-14 | Estorno, aprovação, recusa e cancelamento num pagamento existente nunca são repetidos automaticamente | unid. |
| GW-15 | Criar Pix envia o nome e o e-mail do pagador para a Juntos Se Faz | unid. |

## PROD — Catálogo de produtos (tarefa #1)

| ID      | Caso                                                                                  | Tipo    |
| ------- | ------------------------------------------------------------------------------------- | ------- |
| PROD-01 | `GET /api/products` lista os produtos ativos com slug, título, descrição e preço em centavos, sem expor o arquivo | integr. |
| PROD-02 | `GET /api/products/:slug` devolve o produto; slug inexistente responde 404             | integr. |
| PROD-03 | Produto inativo pedido pelo slug responde 404                                         | integr. |

## AUTH — Cadastro e login (tarefa #4)

| ID      | Caso                                                                                         | Tipo    |
| ------- | -------------------------------------------------------------------------------------------- | ------- |
| AUTH-01 | Cadastro válido responde 201, já deixa o usuário logado e não devolve senha nem hash         | integr. |
| AUTH-02 | A senha é guardada como hash bcrypt, nunca como texto                                        | integr. |
| AUTH-03 | Cadastro com e-mail já usado responde 409                                                    | integr. |
| AUTH-04 | Cadastro com e-mail inválido, senha com menos de 8 caracteres ou mais de 72 bytes, nome vazio ou com mais de 80 caracteres responde 400 dizendo qual campo | integr. |
| AUTH-05 | `Fulano@Email.com ` e `fulano@email.com` são o mesmo e-mail                                   | integr. |
| AUTH-06 | Login correto responde 200 e cria cookie de sessão `httpOnly` e `SameSite=Lax`               | integr. |
| AUTH-07 | Senha errada e e-mail inexistente respondem o mesmo 401, com a mesma mensagem                | integr. |
| AUTH-08 | `/api/auth/me` devolve o usuário logado, e sem sessão responde 401                           | integr. |
| AUTH-09 | Depois do logout, `/api/auth/me` responde 401                                                 | integr. |
| AUTH-10 | Rota protegida da API sem login responde 401                                                 | integr. |
| AUTH-11 | Mais de 10 tentativas de login em 15 minutos do mesmo IP responde 429                        | integr. |
| AUTH-12 | Login e cadastro com campo faltando ou de tipo errado (corpo vazio, senha como número) respondem 400 | integr. |
| AUTH-13 | Depois do login, o identificador da sessão muda (proteção contra session fixation)           | integr. |
| AUTH-14 | O login devolve só id, nome, e-mail e data de criação, nunca a senha nem o hash              | integr. |
| AUTH-15 | O logout apaga a sessão no servidor (reenviar o cookie antigo responde 401), e logout sem estar logado responde 204 | integr. |
| AUTH-16 | Mais de 10 cadastros em 15 minutos do mesmo IP respondem 429                                 | integr. |
| AUTH-17 | E-mail com mais de 254 caracteres responde 400, e senha acima de 72 bytes no login responde o mesmo 401 de senha errada | integr. |
| AUTH-18 | Com TRUST_PROXY desligado (padrão), trocar o cabeçalho X-Forwarded-For não burla o limite de tentativas de login | integr. |

## DEMO — Conta de demonstração (tarefa #9)

| ID      | Caso                                                                                                                     | Tipo    |
| ------- | ------------------------------------------------------------------------------------------------------------------------ | ------- |
| DEMO-01 | Com `DEMO_ACCOUNT=true`, o seed cria a conta de demonstração ou corrige o nome e a senha dela; desligado, não cria e não apaga | integr. |
| DEMO-02 | A tela `/entrar` mostra o quadro "conta de demonstração", com e-mail, senha e o botão "entrar como demo", só quando a conta demo está ligada | integr. |
| DEMO-03 | O botão "entrar como demo" faz o login normal na conta demo (sessão nova, mesmo limite de tentativas)                    | integr. |
| DEMO-04 | Com a conta demo desligada, o login dela é recusado (401), mesmo que ela exista no banco                                 | integr. |
| DEMO-05 | O seed completo cria os produtos e a conta demo sem apagar nada                                                          | integr. |

## PED — Pedidos e pagamentos (tarefa #2)

| ID     | Caso                                                                                                 | Tipo    |
| ------ | ---------------------------------------------------------------------------------------------------- | ------- |
| PED-01 | Usuário logado compra um produto: responde 201, status "aguardando", com código Pix e o preço do produto | integr. |
| PED-02 | Mandar um preço no corpo da compra é ignorado: vale o preço do banco                                 | integr. |
| PED-03 | Comprar produto que não existe ou está desativado responde 404                                       | integr. |
| PED-04 | Compra sem `productSlug`, ou com `productSlug` que não é texto, responde 400                         | integr. |
| PED-05 | Compra sem login responde 401                                                                        | integr. |
| PED-06 | Se o gateway estiver fora do ar, responde 502, o pedido fica gravado como "falhou" e a mensagem é amigável | integr. |
| PED-07 | Se o gateway recusar a credencial, responde 502 sem mostrar o token                                  | integr. |
| PED-08 | O dono vê o pedido com status, produto e histórico                                                   | integr. |
| PED-09 | Ver o pedido de outro usuário responde 404                                                           | integr. |
| PED-10 | "Meus pedidos" lista só os pedidos do usuário, do mais novo para o mais antigo                       | integr. |
| PED-11 | Estornar um pedido pago responde 200, chama o estorno no gateway e o status vira "estornado"         | integr. |
| PED-12 | Estornar um pedido recusado responde 409 e o status continua "recusado"                              | integr. |
| PED-13 | Estornar um pedido que ainda está aguardando responde 409                                            | integr. |
| PED-14 | O dono de um pedido pago consegue baixar o arquivo                                                   | integr. |
| PED-15 | Baixar um pedido que ainda está aguardando responde 403 "pagamento ainda não aprovado"               | integr. |
| PED-16 | Baixar o pedido de outro usuário responde 404                                                        | integr. |
| PED-17 | Depois do estorno, o download é bloqueado (403)                                                      | integr. |
| PED-18 | Um id de pedido malformado responde 400                                                              | integr. |
| PED-19 | Cada mudança de status aparece no histórico com data e origem (api, webhook ou gateway)              | integr. |
| PED-20 | Ver, estornar e baixar sem login respondem 401                                                       | integr. |
| PED-21 | Estornar o pedido de outro usuário responde 404 e não chama o gateway                                | integr. |
| PED-22 | Se o gateway falhar no estorno, responde 502 e o pedido continua "pago"                              | integr. |
| PED-23 | Baixar pedido recusado, que falhou ou expirado responde 403                                          | integr. |
| PED-24 | Estornar de novo um pedido já estornado responde 409                                                 | integr. |
| PED-25 | O download nunca sai da pasta `storage/`, mesmo que o nome do arquivo tenha `../`                    | integr. |
| PED-26 | Dois estornos ao mesmo tempo chamam o estorno do gateway uma vez só                                  | integr. |
| PED-27 | Se o Pix foi criado mas o banco falhou ao salvar, o pedido não vira "falhou" e o erro fica no log com o id do pagamento | integr. |
| PED-28 | Mais de 20 compras por minuto do mesmo usuário respondem 429                                         | integr. |
| PED-29 | O dono cancela um pedido aguardando: o cancelamento é chamado no gateway e o status vira "cancelado" | integr. |
| PED-30 | Cancelar pedido que não está aguardando responde 409, e o de outro usuário responde 404 (sem chamar o gateway) | integr. |
| PED-31 | Se o gateway falhar ao cancelar, responde 502 e o pedido continua aguardando                         | integr. |
| PED-32 | Cancelar e simular pagamento ao mesmo tempo no mesmo pedido: só um vale, e o outro responde 409      | integr. |
| PED-33 | A compra exige nome do pagador, e-mail válido e o aceite dos termos; faltando algum, responde 400 dizendo qual campo | integr. |
| PED-34 | O nome e o e-mail do pagador vão para o gateway e ficam guardados no pedido | integr. |
| PED-35 | Um pedido aguardando há mais de 30 minutos vira "expirado" ao ser consultado, com o `/expire` chamado no gateway | integr. |
| PED-36 | Se o gateway falhar ao expirar, o pedido continua aguardando e a expiração é tentada de novo na próxima consulta | integr. |
| PED-37 | Várias leituras ao mesmo tempo de pedidos vencidos diferentes não travam a loja: todas respondem e todos os pedidos viram expirados | integr. |

## WH — Webhook e simulador de pagamento (tarefa #3)

| ID    | Caso                                                                                                    | Tipo    |
| ----- | ------------------------------------------------------------------------------------------------------- | ------- |
| WH-01 | Webhook "pagamento aprovado" com assinatura válida muda o pedido de "aguardando" para "pago" (origem webhook) | integr. |
| WH-02 | Webhook com assinatura errada responde 401 e não muda nada                                              | integr. |
| WH-03 | Webhook sem assinatura responde 401                                                                     | integr. |
| WH-04 | Webhook com o corpo alterado depois de assinado responde 401; a assinatura vale para o texto exato recebido (JSON com espaços também é aceito) | integr. |
| WH-05 | O mesmo evento chegando duas vezes muda o pedido uma vez só (a segunda resposta diz "duplicado")        | integr. |
| WH-06 | Webhook de um pagamento que não conhecemos responde 200, é ignorado e fica registrado                   | integr. |
| WH-07 | Webhook com mudança proibida (ex.: aprovar um pedido estornado) responde 200, é ignorado e o status se mantém | integr. |
| WH-08 | Webhook sem `event_id` ou com tipo desconhecido responde 400                                            | integr. |
| WH-09 | Webhook "pagamento recusado" muda o pedido para "recusado"                                              | integr. |
| WH-10 | "Simular pagamento aprovado" chama a aprovação no gateway, envia um webhook assinado e o pedido vira "pago" | integr. |
| WH-11 | "Simular pagamento recusado" deixa o pedido "recusado"                                                  | integr. |
| WH-12 | Simular o pagamento do pedido de outro usuário responde 404                                             | integr. |
| WH-13 | Simular o pagamento de um pedido que não está aguardando responde 409                                   | integr. |
| WH-14 | Simular sem login responde 401                                                                          | integr. |
| WH-15 | Os eventos "falhou", "expirou" e "estornado" levam o pedido ao status certo                              | integr. |
| WH-16 | Se o gateway falhar ao simular, responde 502 e o pedido continua aguardando                             | integr. |
| WH-17 | Simular com `result` inválido ou com o corpo vazio responde 400                                         | integr. |
| WH-18 | "Aprovar" e "recusar" simulados ao mesmo tempo: só um vale, e o outro responde 409                      | integr. |
| WH-19 | Com `ENABLE_SIMULATOR` desligado, a simulação responde 404 e nada muda                                  | integr. |
| WH-20 | Simular o pagamento de um Pix vencido responde 409 sem aprovar: o pedido vira "expirado" (ou continua aguardando, se o gateway falhar ao expirar) | integr. |

## UI — Telas (tarefa #5)

| ID    | Caso                                                                                                    | Tipo    |
| ----- | ------------------------------------------------------------------------------------------------------- | ------- |
| UI-01 | O catálogo (`/`) mostra cada produto com nome, preço no formato `R$ 39,90` e link para o detalhe         | integr. |
| UI-02 | A página do produto mostra os detalhes; produto inexistente mostra uma página 404 amigável              | integr. |
| UI-03 | Visitante que tenta comprar é levado para `/entrar`, e depois do login volta ao produto                 | integr. |
| UI-04 | Os formulários de entrar e cadastrar têm rótulo em cada campo e mostram o erro ao lado do campo         | integr. |
| UI-05 | `/pedidos` sem login leva para `/entrar`                                                                | integr. |
| UI-06 | `/pedidos` lista os pedidos com selo de status em português (Aguardando pagamento, Pago, Recusado, Falhou, Expirado, Estornado) | integr. |
| UI-07 | O pedido aguardando mostra o código Pix simulado, um botão de copiar, os botões de simular e a atualização automática do status | integr. |
| UI-08 | O pedido pago mostra o botão Baixar e não mostra os botões de simular                                   | integr. |
| UI-09 | O pedido de outro usuário mostra uma página 404 amigável                                                | integr. |
| UI-10 | Toda tela tem uma área de aviso (`role="alert"`) onde os erros da API aparecem                          | integr. |
| UI-11 | O topo mostra "Entrar" para visitante, e o nome do usuário com "Sair" para quem está logado              | integr. |
| UI-12 | Em 375 px de largura (celular) nenhuma tela tem rolagem para o lado e os botões são fáceis de tocar     | manual  |
| UI-13 | Textos do banco (título, nome do usuário, código Pix) aparecem escapados: um `<script>` vira texto, não código | integr. |
| UI-14 | Um `voltar` que aponta para fora do site (`https://…`, `//…` ou `/\…`) é ignorado em `/entrar` e `/cadastrar` | integr. |
| UI-15 | `/pedidos/:id` sem login leva para `/entrar?voltar=/pedidos/:id`                                        | integr. |
| UI-16 | Pedido aguardando não mostra o botão Baixar; pedido final (recusado, falhou, expirado, estornado) não mostra simulador nem Baixar | integr. |
| UI-17 | `/pedidos` sem nenhum pedido mostra a mensagem "nenhum pedido ainda"                                    | integr. |
| UI-18 | O código do produto na tela vem do slug: a inicial de até três partes, em maiúsculas (`guia-git-iniciantes` → `GGI`, `mapa-node` → `MN`); slug sem partes vira `LD` | unid.   |
| UI-19 | Produto com ilustração em `public/img/produtos/<slug>.svg` mostra a imagem no catálogo e na página do produto; produto sem ilustração mostra a miniatura em CSS | integr. |
| UI-20 | O pedido aguardando mostra um QR code gerado a partir do código Pix do próprio pedido, com o aviso "QR de teste · não pagável"; pedido pago não mostra QR | integr. |
| UI-21 | O pedido aguardando mostra o botão "cancelar pedido"; o cancelado mostra o selo "Cancelado" e não mostra QR, simulador nem Baixar | integr. |
| UI-22 | Datas e horários aparecem no horário de Brasília, mesmo com o servidor em outro fuso | unid.   |
| UI-23 | Toda página aplica o tema salvo antes de desenhar (script `/js/theme.js` no `<head>`, antes do CSS) e o topo tem o botão de tema que alterna automático, claro e escuro | integr. |
| UI-24 | A página do produto tem o formulário de checkout com rótulo em cada campo, validação no navegador e o erro ao lado do campo | integr. |
| UI-25 | Com o simulador desligado, a tela do pedido não mostra os botões de simular                             | integr. |
| UI-26 | O pedido aguardando mostra até quando o Pix vale, e o expirado mostra o selo "Expirado" sem QR nem simulador | integr. |

## E2E — Ponta a ponta no navegador (tarefa #10)

| ID     | Caso                                                                                                                    | Tipo |
| ------ | ----------------------------------------------------------------------------------------------------------------------- | ---- |
| E2E-01 | Um visitante se cadastra, compra, vê o QR, simula o pagamento aprovado, vê o status virar "Pago" sozinho e baixa o arquivo | e2e  |
| E2E-02 | Um pedido pago é estornado, o selo vira "Estornado" e o download fica bloqueado                                         | e2e  |
| E2E-03 | Na tela de login, o botão "entrar como demo" entra na conta demo                                                        | e2e  |

## DOC — Documentação da API (tarefa #6)

| ID     | Caso                                                                          | Tipo    |
| ------ | ----------------------------------------------------------------------------- | ------- |
| DOC-01 | `/api/docs` abre o Swagger e lista todas as rotas deste contrato              | integr. |

---

**Total:** 155 casos (BASE 10 · DOM 17 · GW 15 · PROD 3 · AUTH 18 · DEMO 5 · PED 37 · WH 20 · UI 26 · E2E 3 · DOC 1).
