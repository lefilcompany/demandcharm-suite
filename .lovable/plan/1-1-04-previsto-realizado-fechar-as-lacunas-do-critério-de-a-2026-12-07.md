# 1.1-04 — Previsto × Realizado: fechar as lacunas do critério de aceite

A aba **Previsto × Realizado** já existe e não conta contrato futuro como receita realizada. Mas, lendo a conta atual, encontrei uma falha contra o critério: quando um mês já começou e nenhuma parcela foi marcada como realizada, ou nenhuma hora foi apontada, o sistema mostra **R$ 0 / 0 h realizado**. Isso faz parecer prejuízo total ou trabalho nenhum, quando na verdade o dado ainda não foi lançado.

## O que muda para quem usa

1. **"Sem realizado" vira um estado próprio**
   - Mês iniciado sem parcela realizada: receita realizada aparece como "Não lançado" (cinza), nunca R$ 0.
   - Mesma regra para horas sem apontamento.
   - Resultado e margem realizados ficam "Indisponível" enquanto a receita realizada não existir.
   - Desvio desse mês fica em branco ("—"), sem cor de alerta.
   - Meses futuros continuam como "Previsão" e não têm lado realizado.

2. **Totais honestos**
   - O total realizado soma só os meses com dado lançado, e o cartão diz "realizado em X de Y meses".
   - O previsto comparado é o dos mesmos meses, para o desvio não misturar meses sem realizado.

3. **Origem conferível**
   - Cada linha da tabela por competência abre um detalhe com as parcelas do mês (contrato, valor, situação Previsão/Realizada) e as horas apontadas por projeto.
   - Desvio mostrado em R$ e em %, e para margem em pontos percentuais.

## Detalhes técnicos

- RPC `get_team_plan_vs_actual`: devolver também `revenue_realized_count` (parcelas realizadas no mês) e `hours_logged` (há apontamento ou não), para distinguir "zero lançado" de "nada lançado".
- `planVsActual.ts`: `Side` passa a aceitar `gross: number | null` e `hours: number | null`; `compareMonth` deixa de usar `?? 0`; `totals` devolve `monthsWithActual`; `variance` já trata `null`.
- Nova RPC (ou extensão) para listar parcelas do mês com `status`, sob as mesmas permissões `finance.view_team`, sem custo individual de pessoas.
- `PlanVsActual.tsx`: estado "Não lançado", contador de meses, linha expansível com a origem.
- Testes em `planVsActual.test.ts`: mês sem realizado → null (não zero); zero realizado lançado → 0; total só com meses lançados; futuro sem realizado.
- Regra registrada em `src/lib/finance/AGENTS.md`.
