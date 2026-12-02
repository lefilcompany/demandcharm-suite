# 1.0-10 — Identificar projetos pró-bono

Base existente (1.0-08): marca pró-bono no projeto, selo e exclusão do rateio de custos gerais. Esta demanda completa a identificação, os alertas e a verba de marketing.

## O que muda para quem usa
- Ao marcar pró-bono, a pessoa informa a **justificativa** (investimento estratégico) e, opcionalmente, a **verba de marketing**: valor total em R$ e origem (ex.: "Marketing 2026").
- Na tela financeira do projeto pró-bono, um cartão **Custo × verba de marketing** mostra custo acumulado no período, verba informada, quanto foi consumido (%) e saldo ou estouro.
- A verba **não vira receita**: horas e custos continuam registrados, o resultado aparece negativo e a margem fica "indisponível — projeto pró-bono".
- Alertas de "Sem faturamento" somem para pró-bono (Sumário, Por projeto, rentabilidade e checklist de fechamento) e dão lugar ao selo Pró-bono.
- Projeto comercial sem receita continua com o alerta, agora escrito como "Faturamento não configurado", deixando clara a diferença.
- Status do projeto pró-bono passa a "Investimento" em vez de "Prejuízo", sem esconder o valor negativo.
- Pró-bono continua fora do rateio (decisão mantida).

## Etapas
1. Migração: em `projects`, colunas `pro_bono_reason` (texto), `marketing_budget` (numeric ≥ 0, opcional), `marketing_budget_source` (texto); `set_project_pro_bono` passa a receber esses campos e audita; `_finance_close_checklist` ignora projetos pró-bono em `boards_without_revenue`.
2. Expor `is_pro_bono` nas linhas de projeto usadas pelo Painel Financeiro (overview por projeto/portfólio) para o cliente decidir os alertas.
3. Puro `src/lib/finance/proBono.ts`: `revenueAlert(project)` (pró-bono → nenhum; comercial sem receita → "Faturamento não configurado") e `budgetUsage(cost, budget)` (consumido, %, saldo; sem verba → indisponível); status "investimento" em `engine.ts` quando pró-bono.
4. UI: diálogo de marcar pró-bono com justificativa e verba; cartão Custo × verba no resumo do projeto; trocar alertas em `ProjectsPortfolioSummary`, `ProfitabilityTable` e checklist.
5. Testes: pró-bono sem receita (custos, resultado negativo, margem nula, sem alerta), comercial sem receita (alerta), consumo de verba (abaixo, igual, estouro, sem verba).
6. Regra em `src/lib/finance/AGENTS.md`.

## Detalhes técnicos
- Margem já é nula com receita líquida ≤ 0 (`computeMargins`); só o rótulo muda para pró-bono.
- Custo para a verba = custo total do projeto no período (`_finance_project_month`), sem rateio (pró-bono não recebe).
- Edição da verba usa a mesma permissão de `set_project_pro_bono` (`projects.edit`).
