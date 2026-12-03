# Previsto × Realizado por competência

## O que muda para o usuário
- Nova aba **Previsto × Realizado** no Painel Financeiro (e seção igual no financeiro de cada projeto), com seletor de período.
- Para cada mês: receita, horas, custos e resultado lado a lado em duas colunas — **Previsto** e **Realizado** — mais a diferença em R$ e %.
- Gráfico de barras pareadas por mês e tabela expansível por projeto / performance.
- Cada número traz um selo "Previsão" ou "Realização", com dica explicando a origem.
- Parcelas de contrato ainda não marcadas como recebidas aparecem só em Previsto. Meses futuros mostram Realizado vazio ("—"), nunca zero disfarçado de resultado.

## Regras
- **Receita prevista** = todas as parcelas do contrato e aditivos da competência. **Receita realizada** = só parcelas marcadas como realizadas.
- **Horas previstas** = carga contratada dos integrantes; **realizadas** = horas apontadas.
- **Custos previstos** = hora/homem contratada + custos diretos lançados + rateio pelos projetos ativos planejados + impostos e custos variáveis sobre a receita prevista. **Realizados** = mesmos componentes, com impostos/variáveis sobre a receita realizada e rateio pelos dias realmente ativos.
- **Resultado** = receita líquida − custos, em cada lado; margem sobre receita líquida (base zero = indisponível).
- Meses fechados usam os números do fechamento no lado Realizado.

## Correção necessária
Verificado no código: a visão geral atual (`_finance_overview_all`) soma **todas** as parcelas do contrato como receita, inclusive as ainda em previsão. Isso apresenta contrato futuro como receita realizada no Sumário, DRE e Por performance. A correção passa a separar os dois valores; os quadros atuais de resultado passam a mostrar o realizado, com o previsto como referência.

## Detalhes técnicos
- Migração: `_finance_overview_all` e `get_finance_overview` retornam `gross_forecast/tax_forecast/var_forecast` e `gross` (somente `status='realized'`). Snapshots de meses fechados permanecem como estão (decisão a confirmar no passo 1: conferir se o snapshot já incluiu previsões).
- Primeiro passo: consultar os dados reais para medir quanto da receita atual é previsão em cada equipe/mês.
- Puro `src/lib/finance/planVsActual.ts` (reusa `engine.ts`/`computeMargins`) + testes: contrato futuro nunca entra em realizado; mês futuro sem realizado; variação.
- UI: `PlanVsActual.tsx` (aba em `Finance.tsx`, seção em `ProjectFinancePanel.tsx`), `MonthRangeField`, export via "Exportar Relatório".
- Permissões: mesmas do Sumário (sem custo individual).
- Regra registrada em `src/lib/finance/AGENTS.md`.
