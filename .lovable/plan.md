# 1.1-01 — Resultado por cabeça

Base aprovada: **pessoas alocadas** — pessoas internas alocadas em pelo menos um projeto ativo no mês, contadas uma única vez.

## O que muda na tela
- Sumário do Painel Financeiro ganha o cartão **Resultado por cabeça**: resultado gerencial do período ÷ média mensal de pessoas alocadas.
- O cartão mostra o período escolhido, a base (ex.: "8 pessoas alocadas, média de jan–mar/2026") e um ícone de metodologia com a explicação: quem conta, que compartilhados contam uma vez, que solicitantes e externos ficam de fora.
- Aba Por performance mostra o mesmo indicador por performance (pessoa em duas performances conta uma vez em cada performance, mas uma vez só no total da equipe).
- Sem pessoas alocadas: mostra "Indisponível — sem pessoas alocadas no período", nunca divide por zero.

## Regras
1. Pessoa conta no mês se é integrante interno (não solicitante) de um projeto financeiro ativo em algum dia do mês.
2. Contagem por pessoa distinta: compartilhada em 3 projetos = 1.
3. Período com vários meses: base = média das contagens mensais; resultado = soma dos resultados dos meses.
4. Meses fechados usam a contagem congelada no fechamento.
5. Pró-bono entra na base (as pessoas trabalham nele), coerente com o resultado gerencial que já inclui o custo deles.

## Detalhes técnicos
- Confirmar primeiro, no banco, as fontes de alocação (`project_members`, `_finance_project_staffing`, status por `_project_active_in_month`).
- Nova RPC `get_team_headcount_allocated(_team_id, _from, _to, _performance_id?)` → por mês: `allocated_people` (COUNT DISTINCT user_id). Permissão igual à do Sumário; nunca expõe custos individuais.
- Fechamento: `finance_close_period` grava `allocated_people` em `finance_periods.operation_data`.
- Função pura `src/lib/finance/perHead.ts` (`resultPerHead`, retorna `null` com base 0) + testes: compartilhado não duplica, base zero indisponível, média de vários meses.
- Cartão no `FinanceSummary`/`PerformanceFinance`; regra registrada em `src/lib/finance/AGENTS.md`.
