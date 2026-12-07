# 1.2-01 Exportar a DRE detalhada

## Situação atual
- A DRE do projeto (seção Resultado no financeiro do projeto) **não tem exportação**. Hoje só exportam a lista de rentabilidade do Painel, as horas do projeto e o simulador.
- A DRE separa pessoal **dedicado** e **compartilhado**, com o número de pessoas. Quando só uma pessoa está numa dessas linhas, o valor mostrado é o custo dela. A consulta do backend que alimenta a DRE não esconde esse valor de quem não pode ver custos de pessoas. Isso vale para o leitor financeiro, para a tela e para qualquer exportação.

## O que muda para quem usa
- **Botão "Exportar Relatório" (PDF ou CSV) na seção Resultado** do financeiro do projeto. Ele usa exatamente o projeto, o período e os meses carregados na tela.
- **Conteúdo do arquivo**, na mesma ordem da tela:
  1. Cabeçalho: projeto, cliente, performance, período, quantos meses estão fechados ou abertos, data de geração e quem gerou.
  2. Linhas da DRE com sinal (+ / − / =): receita bruta, deduções (com a alíquota e a origem), receita líquida, pessoal, tecnologia, terceiros, outros custos diretos (com o detalhe), resultado direto, rateio indireto e resultado gerencial.
  3. Margens direta e gerencial, com a meta e o desvio em p.p. A palavra "Indisponível" aparece quando a receita líquida é zero.
  4. Uma tabela por competência com as mesmas linhas mês a mês, mais uma coluna de status (Aberto / Fechado / Fechado + ajustes).
  5. Uma seção de **Ajustes**: data, alvo, valor, motivo e autor de cada ajuste de mês fechado. No total e na linha do mês, cada ajuste fica identificado.
  6. Um aviso de meses fechados antes do detalhamento, igual ao da tela.
- **Quem pode exportar:** quem tem a permissão de exportar do financeiro. Os outros perfis não veem o botão, e a exportação nunca mostra mais do que a tela mostra.
- **Custos individuais protegidos (tela e arquivo):** para quem não pode ver custos de pessoas, pessoal dedicado e compartilhado viram uma linha só, **"Pessoal"**. Quando a base tiver só uma pessoa, a linha aparece como **"Restrito"**, mas o resultado continua somando o valor, para que os totais batam. Quem tem a permissão continua vendo o detalhe.

## Detalhes técnicos
- Migração: `get_project_finance_overview` passa a mascarar no backend os campos `team_cost_dedicated`, `team_cost_shared`, `people_dedicated` e `people_shared` (e `team_cost` quando a base de pessoas for ≤ 1) quando falta `finance.view_employee_costs`. O campo `staff_masked` informa o estado. O total de custos continua chegando para os resultados conferirem.
- Funções puras novas em `src/lib/finance/dreExport.ts`: `buildDreRows(months, opts)`, que é a mesma fonte de `dreRows` em `ProjectFinanceSummary.tsx` (a tela passa a usar essa função), e `dreCsv(rows, meta)`. O PDF usa o `downloadFinancePdf` atual, com uma seção por bloco.
- Testes: o CSV bate com `computeDre` e `projectResult` (totais, margens, ajustes); a versão mascarada não traz o valor dedicado nem o compartilhado e mostra "Restrito" com uma pessoa; o resultado gerencial é igual nas duas versões.
- E2E com leitor e com gestor financeiro em `e2e/finance_permissions.py`: o leitor recebe os campos mascarados do backend.
- A regra fica registrada em `src/lib/finance/AGENTS.md`.
