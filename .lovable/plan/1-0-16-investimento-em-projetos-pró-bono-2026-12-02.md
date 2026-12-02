# 1.0-16 — Investimento em projetos pró-bono

## O que já existe (conferido)
- Projetos têm marca pró-bono, justificativa, verba de marketing e origem (`proBono.ts`, `ProBonoBudgetCard`).
- Pró-bono fica fora da divisão dos custos gerais da equipe e não entra como receita.
- Há visões por projeto e por performance no Painel Financeiro, mas nenhuma consolida o pró-bono.

## O que muda
Nova aba **Pró-bono** no Painel Financeiro (mesmo seletor de período e mesmas permissões das demais):
1. **Cartões do período**: investimento total, pessoal dedicado/compartilhado, outros custos diretos, rateio aplicável (decisão aprovada: parte que o projeto receberia se participasse da divisão, somada ao investimento), verba de marketing e saldo.
2. **Por performance**: tabela com investimento por performance; projetos sem performance ficam num grupo próprio.
3. **Por projeto**: lista expansível com custo × verba, justificativa e origem da verba.
4. **Acumulado**: gráfico mês a mês com o investimento somado ao longo do período.
5. **Rateio aplicável sem dupla contagem**: o valor é calculado só para esta aba (custos gerais do mês divididos por dias ativos entre comerciais + pró-bono). Os demais projetos, o Sumário e a DRE não mudam, e a aba avisa que o valor já está nos custos dos projetos comerciais.
6. **Conferência**: o total bate com a soma dos projetos pró-bono do Sumário; nada é contado como receita.

## Detalhes técnicos
- Reutiliza os project-months de `_finance_project_month` (via RPC já usada pelo Sumário), filtrando `is_pro_bono`; meses fechados vêm do fechamento.
- Nova RPC `get_pro_bono_investment(_team, _from, _to)` (SECURITY INVOKER, mesmas permissões do painel) que devolve por projeto/mês os custos diretos e o rateio aplicável calculado com `splitByDays` incluindo os pró-bono, sem gravar nada.
- Pure `src/lib/finance/proBonoRollup.ts` (soma por período/performance/projeto, acumulado, uso da verba via `budgetUsage`) + testes: um projeto conta numa única performance, acumulado crescente, total = soma dos projetos, receita nunca somada.
- UI `src/components/finance/ProBonoInvestment.tsx` + aba em `src/pages/Finance.tsx`.
- Regra em `src/lib/finance/AGENTS.md`.
