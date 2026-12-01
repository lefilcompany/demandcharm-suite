# 1.0-08 — Homologar o rateio de despesas indiretas

Decisões da gestão: projetos pró-bono ficam fora do rateio; projeto ativado ou inativado no meio do mês recebe pelos dias em que esteve ativo.

## O que muda para quem usa
- Projeto ganha a marcação **Pró-bono** (na criação e na tela do projeto). Pró-bono não recebe custos fixos, operacionais e administrativos.
- Cada mês, o custo geral é dividido pelos projetos ativos não pró-bono, proporcional aos dias ativos de cada um no mês.
- A soma das partes bate exatamente com o custo de origem: centavos de arredondamento vão para a maior parte.
- Mês sem nenhum projeto elegível mostra o valor como **Não distribuído**, em vez de sumir.
- Painel Financeiro › Custos ganha um quadro de conferência por mês: custo de origem, total distribuído, não distribuído e diferença (sempre zero).
- Meses fechados não mudam: continuam lendo o valor congelado no fechamento.

## Detalhes técnicos
1. Migração: `projects.is_pro_bono boolean default false` (alteração via RPC auditada, mesma permissão de `set_project_status`).
2. Nova função `_finance_project_active_days(project, month)` a partir de `project_status_history` (fuso São Paulo, `_sp_month_start`).
3. Reescrever `_finance_team_cost_share`: peso = dias ativos ÷ soma dos dias dos elegíveis; resíduo de centavos na maior parte; linha de não distribuído quando a base é zero.
4. `_finance_overview_all` e o fechamento usam a nova parte; snapshots fechados intocados.
5. RPC `get_team_cost_reconciliation(team, start, end)` (SECURITY INVOKER) para o quadro de conferência.
6. Espelho puro em `src/lib/finance/projectShare.ts` com testes: soma = origem, pró-bono excluído, proporção por dias, mês sem elegíveis, mês fechado inalterado.
7. UI: toggle pró-bono em `CreateFolderDialog`/`ProjectStatusControl`, badge no cartão, quadro de conferência em `TeamCostsPanel`.
8. Registrar a regra em `src/lib/finance/AGENTS.md`.

## Fora do escopo
- "Despesas mantidas no BI": sem fonte no sistema; seguem fora até definirem a integração.
