# Demanda 02 — Cálculo dos impostos

## O que encontrei nos dados reais

Conferi com a sua conta todos os meses com faturamento da LeFil, de 05/2025 a 12/2027 (108 meses de projeto):

- Em todos eles o imposto é exatamente 21% do faturamento **do mês**, nunca do valor global do contrato. Nenhuma divergência.
- Totais: 2025 R$ 450.000,00 → imposto R$ 94.500,00; 2026 R$ 1.625.506,71 → R$ 341.356,47; 2027 R$ 634.604,53 → R$ 133.266,99.
- Dezembro/2026 da equipe: R$ 293.421,66 de faturamento → R$ 61.618,55 de imposto (21%).
- O exemplo do critério de aceite (R$ 10.000,00 → R$ 2.100,00 → R$ 7.900,00) já tem teste automático desde a demanda 01, e passa.

Ou seja: o cálculo está correto hoje. O que falta é um risco escondido e a apresentação.

## Problema real: a alíquota está copiada em cada projeto

A tela Configurações Gerais diz que o imposto "vale para todos os projetos". Mas 12 projetos (MORADA, MORADA PET, OFB, CGEE, MAGALU, SHOPPING RECIFE, VARZEA, VARZA - VAMO, NETSHOES, PET TOP, GAVEA ANGELS, BID WEB) guardam uma cópia própria de 21% feita na criação, e o cálculo dá preferência a essa cópia. Hoje todas valem 21%, por isso os números batem. Se a alíquota da equipe mudar, esses 12 projetos continuariam com 21% e os demais passariam para a nova, sem aviso.

## O que será feito

1. **Uma alíquota só, da equipe.** O imposto de todo projeto passa a vir sempre da alíquota das Configurações Gerais em vigor no mês. A cópia guardada em cada projeto deixa de ser usada para imposto (não é apagada). Nenhum número muda hoje, porque todas são 21%.
2. **Histórico preservado.** A alíquota continua valendo "a partir do mês escolhido": mudar a alíquota em janeiro não altera dezembro. Mês fechado mantém a alíquota do fechamento.
3. **Quadro de resultado no formato do exemplo.** Conferir, e ajustar onde faltar, para que o Resultado do projeto e o Sumário mostrem as três linhas lado a lado: Faturamento bruto, Impostos (21%) com o percentual visível, e Receita após impostos. Quando o período tiver meses com alíquotas diferentes, mostrar a alíquota média e o detalhe por mês.
4. **Filtro de período.** Conferir nas telas (Resultado do projeto, Por projeto, Sumário, exportações) que, ao trocar o período, imposto e receita líquida acompanham: 1 mês, trimestre e ano do mesmo projeto devem somar igual.
5. **Indicadores.** Conferir que margens e resultado partem da receita após impostos (regra já registrada) em todas as telas, corrigindo qualquer uma que use o bruto.
6. **Testes.** Um teste para "alíquota da equipe vale para projeto com cópia antiga" e um para "período de vários meses = soma dos meses".
7. **Conferência final** com a sua conta: SHOPPING RECIFE (projeto aberto agora) e MORADA PET, mês, trimestre e ano; e uma simulação de troca de alíquota feita e desfeita em dados de teste, sem tocar nos dados reais.

## Fora do escopo

- A NETSHOES continua com R$ 60.000,00 em dezembro (imposto R$ 12.600,00) até a Ana confirmar se é valor mensal ou total.
- RDF - AÇÕES CASA EM DIA (R$ 25.280,00) e ENXOVAL SOLLUS (R$ 18.700,00) aparecem no Sumário como valores fora de projetos porque o financeiro desses dois projetos não está ativado. O imposto deles é calculado normalmente; ativar é uma decisão de cadastro.

## Detalhes técnicos

- Migração: `_finance_project_rates` passa a devolver `tr.tax_rate` (de `_finance_team_rates`) em vez de `coalesce(ps.tax_rate, tr.tax_rate)`; `variable_rate` e `margin_target` ficam como estão. Comentário `DEPRECATED` em `finance_project_settings.tax_rate`.
- Espelho no cliente: `resolveRateSource` em `src/lib/finance/dre.ts` deixa de rotular "perfil do projeto" para imposto.
- Atualizar a regra em `src/lib/finance/AGENTS.md`, o andamento na memória das demandas e o roadmap.
- Sem alteração em `finance_revenues`, snapshots de fechamento ou permissões.
