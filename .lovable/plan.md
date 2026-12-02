# 1.0-09 — Padronizar resultado e margens

Decisão da gestão: as duas margens usam a **receita líquida** (receita bruta − impostos/deduções) como base, em todas as telas.

## Fórmulas homologadas
```text
Receita líquida     = Receita bruta − Deduções (impostos)
Resultado direto    = Receita líquida − Custos diretos (pessoal dedicado + compartilhado, variáveis, custos diretos por categoria)
Resultado gerencial = Resultado direto − Despesas indiretas atribuídas (rateio dos custos gerais)
Margem direta       = Resultado direto ÷ Receita líquida
Margem gerencial    = Resultado gerencial ÷ Receita líquida
Receita líquida ≤ 0 → margem "indisponível" (—), nunca 0% nem percentual inventado
```

## O que muda para quem usa
- DRE do projeto, Sumário, Por projeto, Por performance, Fechamento mensal, Simulador, PDF e CSV mostram as mesmas duas margens, com a mesma base, e um tooltip "sobre a receita líquida".
- Status rentável/atenção/prejuízo e a régua da meta passam a comparar a margem gerencial (base líquida) com a meta da equipe.
- Receita zero: resultados aparecem em reais (podem ser negativos), margens mostram "Margem indisponível — sem receita líquida no período".
- Meses fechados mantêm os valores em reais; só o percentual é recalculado na nova base (ele não é armazenado).

## Etapas
1. Uma função pura única `computeMargins` em `engine.ts` (base, margem direta, margem gerencial, indisponível quando base ≤ 0); `computeFinance` e `computeDre` passam a usá-la; `margin` passa a ser a margem gerencial líquida.
2. Expor `directResult`/`directMargin` em `computeFinance` para as visões consolidadas (projeto, performance, fechamento) sem fórmula própria.
3. Ajustar telas e exportações para usar só esses campos; trocar textos/tooltips de "sobre faturamento" para "sobre a receita líquida"; `marginGoalState` com a nova mensagem de base zero.
4. Simulador: margem prevista na mesma base; `minimumPrice` reescrito para atingir a meta sobre receita líquida (preço = custos ÷ ((1 − impostos) × (1 − meta) − variáveis)).
5. Testes homologando lucro, prejuízo, receita zero, receita só com impostos (líquida ≤ 0) e consistência DRE = consolidado.
6. Registrar a regra em `src/lib/finance/AGENTS.md`.

## Detalhes técnicos
- Nenhuma migração: margens são calculadas só no cliente; resultados em reais continuam vindo de `_finance_project_month` / `_finance_overview_all`.
- Arquivos: `engine.ts`, `dre.ts`, `pricing.ts`, `simulator.ts`, `projectRollup.ts`, `performanceRollup.ts`, `profitability.ts`, `profitabilityPdf.ts`, componentes em `src/components/finance/*` que leem `margin`.
- Remover o comentário "decisão pendente" de `dre.ts`.
