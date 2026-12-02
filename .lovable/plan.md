# 1.0-12 — Sumário executivo em estrutura de DRE

## Objetivo
O Sumário do Painel Financeiro passa a ler como uma DRE do período e a bater, centavo a centavo, com Por projeto e Por performance. Valores que não pertencem a nenhum projeto aparecem em linhas próprias, sem somar duas vezes.

## O que muda na tela
1. **Faixa de resultado** (o bloco escuro do topo) mantém o resultado e a margem em destaque, mas a composição vira uma DRE lida de cima para baixo:
   - Receita bruta
   - (−) Deduções (impostos)
   - = Receita líquida
   - (−) Custos diretos: pessoal (hora/homem), despesas diretas por categoria e custos variáveis
   - = Resultado direto · margem direta
   - (−) Rateios: custos fixos, operacionais e administrativos
   - = Resultado gerencial · margem gerencial (sobre a receita líquida; "Indisponível" sem receita)
2. **Bloco "Fora dos projetos"** (só aparece quando existe algum valor):
   - Faturamento sem projeto (lançamentos antigos), mostrado à parte e **não** somado à receita dos projetos.
   - Custos da equipe não distribuídos (meses sem projeto ativo para receber rateio).
   - Ajustes de meses fechados.
   - Total geral da operação = projetos + fora dos projetos.
3. **Conferência**: uma linha discreta "Projetos R$ X · Performances R$ X" só mostra alerta vermelho se algum total divergir.
4. **Alertas mantidos**: projetos comerciais ativos sem faturamento continuam sinalizados ("Faturamento não configurado"), e pró-bono segue fora desse alerta.
5. O gráfico mensal e o restante do Sumário continuam como estão, mas passam a usar os mesmos números da DRE.

## Detalhes técnicos
- Hoje o topo do Sumário soma por quadro (`get_finance_overview`), enquanto Por projeto/Por performance somam por projeto (`get_team_projects_finance`). Passar o Sumário para a mesma fonte por projeto é o que garante a reconciliação e evita faturamento contado duas vezes quando um quadro está em mais de um projeto.
- Novo puro `src/lib/finance/executiveSummary.ts`: recebe as linhas por projeto + valores fora dos projetos e devolve as linhas da DRE (reaproveita `projectResult`/`computeMargins`) e a conferência com `rollupByPerformance`. Testes: soma bate com projetos e performances; faturamento sem projeto não entra na receita dos projetos; não distribuído e ajustes aparecem separados e entram só no total geral; receita zero → margem indisponível.
- Fontes "fora dos projetos": faturamento "Sem projeto" de `get_team_revenue_summary_range`; não distribuído de `get_team_cost_share` por mês do período; ajustes de `finance_period_adjustments` (hoje não há nenhum). Se precisar, uma RPC única `get_team_unattributed_summary(_team_id, _from, _to)` (SECURITY INVOKER) junta os três numa chamada.
- O filtro por quadro do Sumário continua usando a fonte atual por quadro; a DRE consolidada aparece quando "Todos" está selecionado.
- Query keys com user ID; regra registrada em `src/lib/finance/AGENTS.md`.
