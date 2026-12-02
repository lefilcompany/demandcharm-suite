# 1.0-11 — Visão executiva por performance

## Objetivo
Deixar a aba **Por performance** do Painel Financeiro direta para a gestão: para cada performance, receita bruta, receita líquida, resultado gerencial em reais e margem (sobre a receita líquida). Os totais batem com os projetos e com o Sumário, e os projetos antigos sem performance ficam destacados para regularização.

## O que muda na tela
1. **Placar executivo no topo**: uma linha por performance, sempre na mesma ordem e com todas as performances da equipe, inclusive as sem projetos (aparecem com "Sem projetos no período"). Colunas: Receita bruta, Receita líquida, Resultado gerencial (verde/vermelho), Margem (ou "Margem indisponível" quando a receita líquida for zero), nº de projetos.
2. **Linha de total com conferência**: soma das performances + "Sem performance" = total do Sumário no mesmo período. Mostra um selo "Confere com o Sumário" ou a diferença em reais quando não conferir.
3. **Faixa "Sem performance" destacada**: em laranja, com a lista dos projetos antigos sem performance, o valor que eles somam e o botão **Definir performance** em cada um (só para quem pode editar projetos).
4. **Detalhe sob demanda**: clicar numa performance abre os projetos dela com as mesmas quatro métricas. Os gráficos atuais são simplificados para um só: resultado gerencial por performance; composição de custo fica dentro do detalhe.
5. Pró-bono continua mostrando "Não se aplica · pró-bono" na margem do projeto e entra nos totais da performance.

## Regularização de legados
- Cada projeto continua com uma única performance fixa. A nova ação só vale para projetos **sem** performance: escolhe-se a performance uma vez e ela passa a ficar fixa.
- Ação auditada; quem pode: dono ou quem tem permissão de editar projetos.

## Detalhes técnicos
- `performanceRollup.ts`: incluir performances sem projetos, ordem estável (ordem cadastrada da equipe, "Sem performance" por último), expor `gross`, `netRevenue`, `result` (gerencial), `margin` via `computeMargins`, e função `reconcile(groups, summaryTotals)` devolvendo diferença. Testes: soma dos grupos = soma dos projetos; projeto sem performance vai para o grupo legado; performance órfã (id apagado) também vai para legado; margem nula com líquida ≤ 0.
- Totais do Sumário: reutilizar o mesmo RPC `get_team_projects_finance` do período para o total de referência (mesma fonte = conferência exata); exibir diferença se houver.
- Migração: RPC `set_project_performance_once(_project_id, _performance_id)` SECURITY DEFINER — recusa se o projeto já tem performance ou se a performance é de outra equipe; exige `projects.edit`/dono; grava em `finance_audit_log`.
- UI: reescrever `PerformanceFinance.tsx` (placar em tabela, faixa legada, detalhe expansível), diálogo pequeno `AssignLegacyPerformanceDialog.tsx`; query keys com user ID; invalidar `performance-finance` e projetos após atribuir.
- Regra no `src/lib/finance/AGENTS.md`: performance atribuída só uma vez a legados via RPC.

## Fora do escopo
- Criar ou renomear performances: a tela usa as que cada equipe já cadastrou (Motor 1, Motor 2, Método (IU) e Plataformas são criadas/renomeadas pela equipe em Equipe › Performances).
