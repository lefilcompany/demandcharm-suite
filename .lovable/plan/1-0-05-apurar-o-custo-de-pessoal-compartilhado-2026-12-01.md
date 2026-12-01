# 1.0-05 — Apurar o custo de pessoal compartilhado

## Regra aprovada
- Quem atua em vários projetos sem ser exclusivo tem o custo do mês dividido em partes iguais entre os projetos ativos em que está (é a regra atual, que não muda).
- As horas não mudam o custo. Elas aparecem ao lado para conferência: horas previstas × horas realizadas por projeto.
- As horas de quem não tem custo cadastrado no mês aparecem sinalizadas.

## O que muda na tela
1. **Integrantes do projeto**: quem é compartilhado mostra "1/N do custo" (ex.: "½ — também em Projeto X"), custo atribuído, horas previstas × realizadas e o custo por hora realizada (custo atribuído ÷ horas reais, ou "sem horas").
2. **Selo "Sem custo cadastrado"** em vermelho para quem tem horas no projeto mas não tem custo vigente no mês. O total de horas sem custo fica num aviso no topo do quadro.
3. **Painel Financeiro › Pessoas**: nova visão "Reconciliação" por pessoa e mês, com o custo total, a parcela de cada projeto, a soma (que deve fechar com o custo total) e as horas de cada projeto. Um selo indica quando a soma fecha.
4. No tooltip da linha **Pessoal compartilhado** da DRE: "dividido igualmente entre N projetos; horas reais X h".
5. Relatório exportado: novas colunas "Parcela", "Projetos no mês" e "Sem custo cadastrado".

## Critério de aceite
- Uma pessoa de R$ 6.000 em A e B fica com R$ 3.000 em cada; a soma fecha com R$ 6.000, e as horas de cada projeto aparecem ao lado.
- Horas apontadas por quem não tem custo vigente aparecem sinalizadas e não somam custo.
- Meses fechados não mudam.

## Detalhes técnicos
- Nova RPC `get_shared_staff_reconciliation(_team_id, _from, _to)`, SECURITY INVOKER com checagem `has_finance_permission`. Ela reusa `_finance_project_staffing` (share, monthly_cost) e as horas reais de `time_entries` por projeto/mês, e devolve `missing_cost` quando `_finance_member_cost` é nulo ou zero e há horas. Para mês fechado, o valor vem do snapshot.
- O detalhe por integrante do projeto ganha `share`, `projects_count` e `missing_cost`.
- Função pura `src/lib/finance/sharedStaff.ts` (`reconcileShared`: soma das parcelas = custo, resíduo de centavos no maior projeto, flag de horas sem custo), com testes dos casos acima.
- Regra registrada em `src/lib/finance/AGENTS.md`.
