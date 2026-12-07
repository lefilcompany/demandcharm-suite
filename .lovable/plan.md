# 1.1-07 Gestão financeira por cliente

## Situação atual
Não existe cadastro de cliente. O único rastro é o texto livre "cliente" nos cenários do simulador. Projetos, contratos e faturamento não apontam para nenhum cliente.

## O que muda para quem usa
- **Cadastro de clientes** em uma aba própria **Clientes** no Painel Financeiro, com gestão completa (listar, buscar, criar, editar, inativar e ver os projetos de cada cliente): nome, documento (CNPJ/CPF, opcional e único por equipe), observação, ativo/inativo. Só quem gerencia configurações financeiras edita; os demais perfis financeiros só veem.
- **Cliente do projeto**: cada projeto tem no máximo um cliente. Ele é escolhido ao criar o projeto (opcional) ou depois, na seção Meta/Visão geral do financeiro do projeto. Os contratos do projeto passam a pertencer a esse cliente automaticamente. A performance do projeto não muda.
- **Nova aba "Por cliente"** no Painel Financeiro, ao lado de Por performance: cartões (receita bruta, líquida, custos, resultado, margem com selo), gráfico comparativo e tabela expansível cliente › projetos › contratos, com o período do seletor. Projetos sem cliente aparecem em "Sem cliente", com atalho para definir.
- **Simulador**: o campo cliente vira seletor do cadastro (mantém o texto antigo como referência); projeto criado a partir do cenário já nasce com o cliente.

## Regra de consolidação (sem duplicar)
Cliente = soma dos números por projeto×mês que já existem (mesma fonte do Sumário e de Por performance). Como cada projeto tem um único cliente, cada receita, custo e rateio entra uma vez só. Meses fechados usam o fechamento guardado. Um teste garante que a soma de todos os clientes + "Sem cliente" é igual ao total da equipe.

## Detalhes técnicos
- Migração: tabela `finance_clients` (team_id, name, document, note, is_active; índice único parcial em (team_id, document)); `projects.client_id` nullable; `finance_scenarios.client_id` nullable. GRANTs + RLS (leitura `can_read_finance_structure`, escrita `finance.manage_settings`), `(select auth.uid())`.
- RPC auditada `set_project_client(_project_id, _client_id)`; mudança de cliente não altera snapshots de meses fechados (o rollup agrupa pelo cliente atual; o fechamento grava `client_id` no snapshot do projeto para meses fechados).
- Frontend: `src/lib/finance/clientRollup.ts` puro (agrupa linhas de projeto, reaproveita `performanceRollup`) + testes de reconciliação; `ClientsPanel.tsx`, `ClientFinance.tsx`, aba em `Finance.tsx`, seletor em `CreateFolderDialog.tsx` e `PricingSimulator.tsx`.
- Regra registrada em `src/lib/finance/AGENTS.md`.

## Fora do escopo
- Importar automaticamente os textos de cliente dos cenários antigos (pode ser feito depois, sob pedido).
- Um projeto com vários clientes.
