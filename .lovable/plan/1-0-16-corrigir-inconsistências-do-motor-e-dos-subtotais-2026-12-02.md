# 1.0-16 — Corrigir inconsistências do motor e dos subtotais

## O que já foi conferido
- **Custos variáveis no resultado do projeto:** nos números, eles contam uma vez só. O banco manda os custos variáveis separados das despesas diretas, e a DRE os soma uma vez em "Outros custos diretos". Na tela, aparecem só no detalhe dessa linha. Na faixa de parâmetros, "Custos variáveis" é o percentual da equipe, não um valor somado. Falta provar isso com dados reais (passo 1).
- **Base da margem (mesmo erro em dois lugares):**
  - O PDF de rentabilidade diz "Margem = resultado ÷ faturamento bruto".
  - A simulação do fechamento mensal calcula a margem como resultado ÷ receita bruta.
  - A regra aprovada é margem sobre a receita líquida, e as outras telas já seguem essa regra.

## Passos
1. **Provar com dados reais:** para cada projeto da LIMA TESTES em 2026, comparar o que o banco devolve com a DRE, o Sumário e a tela Por performance. Os números a conferir são receita bruta, deduções, líquida, cada custo, rateio, resultado e margens. Qualquer diferença em centavos é anotada e corrigida no lugar de onde vem.
2. **Custos variáveis:** se o passo 1 confirmar que não há duplicação no valor, deixar a linha mais clara. O detalhe de "Outros custos diretos" passa a mostrar o percentual aplicado (ex.: "Custos variáveis · 5% da receita bruta"). Se houver duplicação, corrigir a soma no lugar de onde ela vem.
3. **Margem do fechamento:** a simulação passa a usar a mesma regra única do motor. O resultado é dividido pela receita líquida e aparece "Indisponível" quando ela é zero ou negativa.
4. **PDF:** corrigir a nota para "Margem = resultado ÷ receita líquida" e garantir que a margem impressa venha da mesma regra.
5. **Documentação:** revisar as regras do financeiro e a memória para que todas digam "receita líquida". Remover as menções que ainda falam em faturamento bruto.
6. **Testes:** a mesma lista de meses gera o mesmo resultado e a mesma margem na DRE, no Sumário, em Por performance e no fechamento. Os custos variáveis entram uma única vez. A margem fica indisponível quando a receita líquida é zero.

## Detalhes técnicos
- Fonte única: `computeMargins` (`engine.ts`). `MonthlyClosing.tsx:178` passa a usá-la em vez de `result / gross`.
- `profitabilityPdf.ts:110`: texto da nota. A margem vem de `computeFinance`.
- `dre.ts` `computeDre`/`otherDirectCosts`: `variable_costs` vem de `_finance_project_month_live` (`gross × variable_rate`), separado de `direct_expenses`. Em `projectRollup.ts`, `directExpenses = direct + variable` só no motor, nunca somado de novo na DRE.
- Conciliação: script de leitura que chama `get_project_finance_overview` e compara com `computeDre` + `projectRollup` + `performanceRollup` + `executiveSummary`, em centavos.
- Novo teste `src/lib/finance/consistency.test.ts`.
