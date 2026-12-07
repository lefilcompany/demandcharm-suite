# 1.1-05 — Simulador comercial alinhado à DRE

## O que já está certo (conferido no código)

- O simulador monta a proposta como a DRE: preço de tabela → desconto → preço cobrado → impostos estimados → receita líquida → pessoal → outros custos diretos (Tecnologia, Terceiros, Outros) → custos variáveis → rateio de custos indiretos → resultado e margem.
- O preço mínimo usa a fórmula homologada da margem sobre a receita líquida: **preço mínimo = custos fixos em R$ ÷ ((1 − imposto) × (1 − meta) − variáveis)**. Já existe um teste que confirma que cobrar exatamente o mínimo dá a meta.
- O desconto recalcula só impostos e variáveis. Os custos em R$ não mudam, e cada custo entra uma vez só.
- Os avisos de mínimo inviável, de preço abaixo do mínimo e de desconto acima do máximo da equipe já existem.
- Salvar um cenário grava apenas o cenário. Nada muda em faturamento, custos ou projetos. Criar um projeto a partir do cenário continua sendo um botão separado e explícito.

## O que encontrei fora da regra e vou corrigir

1. **O preço mínimo do projeto marca casos viáveis como inviáveis.** O cálculo do financeiro do projeto recusa quando imposto + variáveis + rateio + meta passa de 100%. A fórmula real permite vários desses casos. Por exemplo, com 21% de imposto, 5% de variáveis, 10% de rateio e 65% de meta, a soma passa de 100%, mas o preço mínimo existe. A viabilidade passará a seguir a mesma fórmula do simulador.
2. **O motivo da inviabilidade não aparece.** Hoje só aparece "Indisponível". Vou mostrar um aviso específico para cada caso:
   - meta, imposto e variáveis consomem toda a receita;
   - meta de 100% ou mais;
   - nenhum custo informado, quando o mínimo de R$ 0 não significa nada;
   - desconto de 100%.
3. **Falta mostrar o efeito do desconto.** Vou incluir uma linha "Efeito do desconto" com a receita, os impostos e as variáveis que deixam de entrar, o impacto no resultado em R$ e a mudança da margem em pontos percentuais em relação ao preço de tabela.
4. **Falta um teste de ponta a ponta da regra.** Vou acrescentar casos que conferem:
   - a proposta ao preço mínimo fecha a meta no simulador e no preço mínimo do projeto;
   - os dois cálculos dão o mesmo preço para os mesmos números;
   - a soma das linhas da proposta, com desconto, bate com o resultado;
   - os casos inviáveis são sinalizados.

## Detalhes técnicos

- `src/lib/finance/pricing.ts`: remover o filtro `takeRate >= 1` e usar só `engine.minimumPrice` (null quando `(1−t)(1−m) − v − a ≤ 0`); manter `takeRate` apenas informativo.
- `src/lib/finance/simulator.ts`: novo `infeasibleReason(i)` (`margin_ge_100`, `rates_consume_revenue`, `no_costs`, `full_discount`, ou null) e `discountEffect` (Δ receita, Δ impostos, Δ variáveis, Δ resultado, Δ margem em p.p.) calculado como `simulatePricing(desconto) − simulatePricing(sem desconto)`.
- `PricingSimulator.tsx` / `ProjectScenarioProposal.tsx` / preço mínimo do projeto: avisos com `role="alert"` por motivo e um bloco com o efeito do desconto.
- Testes em `simulator.test.ts` e `pricing.test.ts`, um por regra, com valores esperados vindos da fórmula.
- Nenhuma mudança no banco.
