# Desafio técnico — Desenvolvedor Full Stack Júnior

> Regulamento oficial do desafio, registrado aqui como referência do projeto.

## 1. Objetivo

O objetivo deste desafio é avaliar suas habilidades de desenvolvimento Full Stack, organização de código, integração com APIs externas, resolução de problemas e capacidade de desenvolver uma aplicação funcional.

Você terá liberdade para definir a ideia, a finalidade e as funcionalidades da aplicação. Queremos avaliar também sua criatividade e autonomia durante o desenvolvimento.

Não existe uma linguagem de programação obrigatória. Utilize as linguagens, frameworks e tecnologias com as quais você se sente mais confortável.

## 2. Proposta do desafio

Desenvolva uma aplicação Full Stack que possua uma funcionalidade de pagamento integrada a pelo menos um dos gateways indicados abaixo.

A aplicação poderá ser uma loja virtual, plataforma de serviços, sistema de pedidos, plataforma de produtos digitais ou qualquer outra solução proposta por você.

A escolha do projeto, da identidade visual e das regras de negócio ficará a seu critério.

## 3. Integração obrigatória

É obrigatório utilizar pelo menos um dos seguintes gateways de pagamentos:

- **Juntos Se Faz:** https://www.juntosefaz.com.br/gateway
- **Pagsmile:** https://www.pagsmile.com/

O candidato terá liberdade para escolher o gateway com o qual deseja trabalhar, devendo consultar a documentação disponibilizada pela respectiva plataforma e realizar a integração de forma autônoma.

A integração deverá ser realizada em ambiente de testes (Sandbox/Staging), sem movimentação de dinheiro real.

## 4. Requisitos mínimos

### Front-end

- Interface funcional e responsiva.
- Formulário para iniciar uma transação.
- Exibição do status do pagamento.
- Tratamento de erros e feedback visual ao usuário.

### Back-end

- Desenvolvimento de uma API.
- Integração com pelo menos um dos gateways indicados.
- Criação e consulta de pagamentos.
- Persistência de dados em um banco de dados.
- Validação dos dados recebidos.
- Tratamento de erros e exceções.
- Armazenamento seguro das credenciais de integração.

## 5. Liberdade tecnológica

A escolha das tecnologias será inteiramente do candidato, incluindo:

- Linguagens de programação.
- Frameworks e bibliotecas.
- Banco de dados.
- Arquitetura da aplicação.
- Identidade visual.
- Regras de negócio.

Não será concedida preferência a uma tecnologia ou gateway específico.

## 6. Diferenciais

Os seguintes itens são opcionais, mas serão considerados positivamente durante a avaliação:

- Autenticação de usuários.
- Histórico de transações.
- Integração com webhooks, caso disponibilizados pelo gateway.
- Testes automatizados.
- Docker e Docker Compose.
- Deploy da aplicação.
- Boas práticas de segurança.
- Documentação da API.

## 7. Critérios de avaliação

| Critério                              | Peso     |
| ------------------------------------- | -------- |
| Funcionalidade da aplicação           | 25%      |
| Integração com o gateway              | 25%      |
| Organização e qualidade do código     | 20%      |
| Segurança e validação de dados        | 10%      |
| Criatividade e experiência do usuário | 10%      |
| Documentação                          | 10%      |
| **Total**                             | **100%** |

## 8. Utilização de inteligência artificial

É permitida a utilização de ferramentas de inteligência artificial como suporte ao desenvolvimento.

Entretanto, o uso de inteligência artificial deverá ser obrigatoriamente explicado e documentado no arquivo `README.md` do projeto, incluindo:

- Quais ferramentas de inteligência artificial foram utilizadas.
- Em quais etapas do desenvolvimento foram utilizadas.
- Quais funcionalidades ou trechos de código foram desenvolvidos com auxílio de IA.
- Qual foi a finalidade da utilização dessas ferramentas.
- Como o código gerado foi revisado, validado e testado pelo candidato.

Caso nenhuma ferramenta de inteligência artificial tenha sido utilizada, essa informação também deverá constar na documentação.

A utilização de IA não será considerada um fator negativo na avaliação.

Entretanto, o candidato deverá compreender integralmente o código apresentado e estar preparado para explicar suas decisões técnicas, arquitetura, regras de negócio e implementação em uma eventual entrevista técnica.

## 9. Criação do repositório

> **IMPORTANTE: NÃO REALIZE UM FORK DO NOSSO REPOSITÓRIO.**

O candidato deverá criar um novo repositório, independente, em sua própria conta do GitHub para desenvolver e disponibilizar a solução.

Essa orientação tem como objetivo evitar que outros candidatos localizem e utilizem sua implementação por meio da lista de forks do repositório original, preservando a individualidade das entregas e a integridade do processo seletivo.

## 10. Entrega

O projeto deverá ser disponibilizado em um repositório GitHub acessível à equipe avaliadora, contendo um arquivo `README.md` com:

- Nome e descrição do projeto.
- Objetivo da aplicação.
- Tecnologias utilizadas.
- Instruções para execução local.
- Configuração das variáveis de ambiente.
- Identificação do gateway escolhido.
- Explicação da integração com o gateway.
- Descrição das principais funcionalidades.
- Explicação sobre a utilização de inteligência artificial.
- Link da aplicação hospedada, caso exista.

As credenciais de integração e demais informações sensíveis não deverão ser disponibilizadas no repositório. Utilize um arquivo `.env.example` para exemplificar as variáveis de ambiente necessárias.

Os links deverão ser encaminhados em resposta ao e-mail recebido.

**Prazo de entrega:** 3 dias úteis, contados a partir da data de envio do e-mail.

## 11. Considerações finais

Não esperamos uma aplicação de grande complexidade ou pronta para produção. Uma aplicação simples, funcional e bem estruturada será mais valorizada do que um projeto complexo e incompleto.

Valorize a qualidade do código, a organização, a segurança e a clareza da documentação.

A ideia do projeto é inteiramente sua. Queremos conhecer sua maneira de pensar, desenvolver e solucionar problemas.

Boa sorte e bom desenvolvimento!
