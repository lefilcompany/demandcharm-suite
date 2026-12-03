# 1.0-17 Custos gerais da equipe com a regra de rateio aprovada

## Regra que vale
- Custos fixos, operacionais e administrativos da equipe são a única fonte de custo geral.
- Divisão: entre os projetos ativos que não são pró-bono, na proporção dos dias ativos no mês. Os centavos que sobram vão para a maior parte. Quando não há base, o valor fica como "não rateado".
- Pró-bono: não recebe custos gerais. Na aba Pró-bono continua aparecendo o rateio hipotético somado ao investimento.
- Mudança de status no mês: o projeto recebe rateio só pelos dias em que ficou ativo. Receita e pessoal continuam.
- Meses fechados não mudam.

## O que muda
1. **Converter as despesas compartilhadas antigas em custo geral** (escolha do usuário)
   - Antes de tudo, confirmar que o mês de cada despesa está aberto. Se estiver fechado, a despesa fica como está e aparece um aviso.
   - Cada despesa antiga vira um custo geral só no mês dela: abre uma vigência naquele mês e outra no mês seguinte, que devolve o valor anterior. Exemplos: "equipamentos-teste", R$ 90 mil, out/2026 na LeFil Company; "fegrhtyj", R$ 2 mil, nov/2026 na LIMA TESTES.
   - A despesa antiga é marcada como convertida, sai dos cálculos e fica guardada para consulta.
2. **Remover o caminho antigo nos cálculos de meses abertos**
   - O rateio antigo (por receita ou horas) deixa de ser usado no projeto, no Sumário e na visão geral sempre que a equipe tiver custo geral, o que vale para as duas equipes depois da conversão.
   - Meses já fechados mantêm os números do fechamento.
3. **Telas**
   - Na aba Custos, o lançamento de despesa compartilhada some e fica só "Custos gerais da equipe", com uma nota curta explicando a regra (ativos, sem pró-bono, por dias ativos).
   - As despesas convertidas aparecem num histórico só de leitura com o selo "Convertida em custo geral".
   - O checklist de fechamento passa a avisar se ainda existe despesa compartilhada sem conversão.
4. **Verificação**
   - Testes: conversão no mês certo com o valor devolvido no mês seguinte, pró-bono com zero, projeto inativado no meio do mês com rateio proporcional, soma das partes igual ao total.
   - Conferir na tela, na LIMA TESTES, que nov/2026 soma os custos gerais mais os R$ 2 mil convertidos e que o projeto pró-bono não recebe parte deles.

## Detalhes técnicos
- Migração: adiciona `finance_expenses.converted_to_team_cost_at` (timestamptz) e o comentário DEPRECATED no uso compartilhado (`board_id IS NULL`). Também cria a RPC `finance_convert_shared_expense(expense_id)`, restrita a quem tem `finance.manage_settings` e auditada. Ela recusa meses fechados e insere duas versões em `finance_team_costs`: em `valid_from = competência`, `monthly_amount` = em vigor + valor, com cost_type mantido ou 'operational'; em `competência + 1 mês`, o valor em vigor.
- Conversão em massa das duas linhas atuais pela RPC, executada como alteração de dados.
- `_finance_project_month_live` e `_finance_overview_all` ignoram linhas convertidas. Quando a equipe tem custo geral, `_finance_allocations` já não é usado.
- `_finance_close_checklist` e `closing.ts` ganham o item "despesa compartilhada pendente de conversão".
- Frontend: `ExpensesAllocation.tsx` e `SharedExpenseSheet.tsx` ficam só de leitura. Testes novos em `projectShare.test.ts` e `consistency.test.ts`. Atualizar `src/lib/finance/AGENTS.md`.
