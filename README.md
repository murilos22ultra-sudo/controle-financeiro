# Controle financeiro

App pessoal de controle financeiro, publicado como site estático no
GitHub Pages. Permite consultar e editar receitas e despesas de qualquer
navegador, sempre atualizado.

## Arquitetura e privacidade

São dois repositórios separados:

- **Este repositório (público)** — somente o código do app
  (`index.html`, `styles.css`, `app.js`). Não contém nenhum lançamento,
  valor ou dado financeiro, nem em comentários. Sem analytics, sem fontes
  ou scripts externos.
- **`controle-financeiro-dados` (privado)** — contém apenas o `data.json`
  com os lançamentos e orçamentos. Só o dono da conta acessa.

O app lê e grava o `data.json` do repositório privado pela API do GitHub
(`GET`/`PUT /repos/{owner}/{repo}/contents/data.json`), usando um token
fine-grained que o usuário cola na tela de conexão. O token fica guardado
apenas no `localStorage` do navegador e só é enviado para
`api.github.com`. O botão **Desconectar** apaga o token do navegador.

Cada alteração (adicionar, editar, excluir, orçamento) vira um commit no
repositório de dados, então o histórico fica registrado e dá para desfazer
pelo próprio GitHub.

## Como gerar o token

1. Abra <https://github.com/settings/personal-access-tokens/new>
   (ou GitHub **Settings** > **Developer settings** >
   **Personal access tokens** > **Fine-grained tokens** >
   **Generate new token**).
2. Dê um nome e escolha a validade.
3. Em **Repository access**, marque **Only select repositories** e
   selecione somente **controle-financeiro-dados**.
4. Em **Permissions** > **Repository permissions**, defina **Contents**
   como **Read and write**. Nenhuma outra permissão é necessária.
5. Gere o token, copie e cole na tela de conexão do app.

Se o token expirar, gere um novo e conecte de novo. Para revogar, apague o
token nas configurações do GitHub.

## Regras do controle

- Navegação por mês, com busca e filtros por tipo, categoria e forma de
  pagamento.
- **Saldo atual** em destaque = receitas do mês menos despesas à vista
  (Pix, dinheiro e débito em conta).
- Despesas de **cartão de crédito** ficam em card separado e fora do saldo.
  Qualquer outra forma de pagamento conta como à vista.
- Compra parcelada no cartão mostra o andamento abaixo da descrição
  (ex.: 3/5), com barra de progresso e quantas parcelas faltam.
- Orçamento mensal opcional, com progresso das despesas do mês.
- Valores sempre em centavos inteiros no JSON, exibidos em R$ (pt-BR).

## Publicação

O workflow `.github/workflows/pages.yml` publica o app no GitHub Pages a
cada push na branch `main`.
