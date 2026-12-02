# 1.0-13 — Simulador com a regra homologada

## O que muda para quem usa
- O simulador abre já com os valores padrão da equipe em vigor (impostos, custos variáveis, meta de margem, desconto máximo) em vez de números fixos; um perfil de configuração continua podendo substituí-los.
- Os custos ficam em quatro blocos, cada um contado uma única vez:
  1. Custos diretos de pessoal (equipe, por pessoa ou valor total)
  2. Outros custos diretos (Tecnologia, Terceiros, Outros — mesmas categorias da DRE)
  3. Rateio de despesas indiretas (estimativa da parte do projeto nos custos gerais)
  4. Impostos e custos variáveis (percentuais sobre a receita)
- Novo bloco **Descontos**: campo de desconto (%) sobre o preço de tabela, mostrando preço final, resultado e margem após o desconto, e quanto ainda cabe de desconto até chegar ao preço mínimo. Desconto acima do máximo da equipe ou abaixo do preço mínimo gera alerta.
- Resumo em formato DRE, igual ao da tela do projeto: receita bruta → deduções → receita líquida → custos diretos → resultado e margem diretos → rateio → resultado e margem gerenciais.
- Mostra preço mínimo (atinge a meta) e preço de tabela (aplicando o desconto máximo ainda chega ao mínimo).

## Regras de cálculo
- Margem sempre sobre a receita líquida (1.0-09); base zero = "Margem indisponível".
- Preço mínimo P resolve: P·(1−t)·(1−m) = pessoal + diretos + rateio + v·P, com t = impostos, v = variáveis, m = meta.
- Desconto d: preço final = tabela·(1−d); impostos e variáveis recalculados sobre o preço final; custos em reais não mudam.
- Sem duplicação: pessoal só no bloco 1, nenhum custo direto de "pessoal" no bloco 2, rateio só no bloco 3, variáveis só como percentual.
- Pró-bono no simulador: fora de escopo (não recebe rateio por regra 1.0-08; simulação é para projetos comerciais).

## Detalhes técnicos
- Uma única função pura `simulatePricing` em `src/lib/finance/simulator.ts` reutilizando `computeFinance`/`computeDre`; `pricing.ts` (`minimumPrice` por horas, que trata rateio como % da receita) passa a delegar a ela, eliminando as duas fórmulas paralelas hoje existentes (`engine.minimumPrice` e `pricing.minimumPrice`).
- Novos campos em `ScenarioInputs`: `direct_tech`, `direct_third`, `direct_other` (substituem `direct_expenses`, que vira a soma para cenários antigos), `discount_pct`. Migração adiciona as colunas em `finance_scenarios` com default 0 e backfill `direct_other = direct_expenses`; RLS/grants inalterados.
- Defaults lidos de `_finance_team_rates` via o hook de padrões da equipe já usado em Configurações Gerais.
- Estimativa do rateio (decisão: sugerir em reais): custos gerais da equipe em vigor no mês ÷ (projetos ativos não pró-bono + 1, contando o novo), preenchido automaticamente e editável; marcado como "sugerido" até a pessoa alterar.
- CSV de cenários ganha colunas de desconto, preço final e margem gerencial.
- Testes em `simulator.test.ts`: preço mínimo atinge exatamente a meta; desconto zero = sem efeito; desconto até o mínimo zera a folga; soma das linhas DRE = resultado; nenhum custo entra duas vezes; denominador ≤ 0 → indisponível.
- Regra registrada em `src/lib/finance/AGENTS.md`.
