# 1.1-03 — Indicadores visuais de margem

## Faixas (mesma regra do motor financeiro, já em uso)
| Faixa | Condição | Cor | Rótulo |
|---|---|---|---|
| Prejuízo | resultado < 0 | vermelho | "Prejuízo" |
| Abaixo da meta | resultado ≥ 0 e margem < meta | laranja | "Abaixo da meta" |
| Meta atingida | margem ≥ meta | verde | "Meta atingida" |
| Sem dados | sem receita líquida / sem lançamentos | cinza | "Sem dados" |
| Pró-bono | projeto pró-bono | neutro | "Investimento (pró-bono)" — fora das faixas de margem |

Meta = margem da equipe em vigor (ou a copiada do perfil do projeto). Margem sobre receita líquida, como já aprovado.

## O que o usuário vê
- Um selo único de margem com cor + ícone + rótulo (nunca só a cor), mostrando a margem e o desvio em pontos percentuais: ex. "Abaixo da meta · 28,4% · −11,6 p.p. da meta de 40%".
- Aplicado em: Sumário (operação e cada performance), Por projeto (cartões/tabela), Por performance, Pró-bono (selo neutro) e financeiro do projeto.
- "Sem dados" mostra "Margem indisponível" sem desvio, nunca 0%.

## Acessibilidade
- Ícone distinto por faixa (alerta, seta, check, traço) e texto legível; `aria-label` com faixa, margem e desvio por extenso; contraste AA nas três cores.

## Detalhes técnicos
- `src/lib/finance/engine.ts`: função pura `marginBand(result, margin, target, proBono)` → `{ band, label, tone, deviationPp, ariaLabel }`, reutilizando a lógica de `status`; `STATUS_LABEL` passa a usar os novos rótulos.
- Novo `src/components/finance/MarginIndicator.tsx` (selo) usando tokens `destructive`, `primary` (laranja #F28705), `success`, `muted`.
- Substituir as exibições soltas de status/margem nas telas listadas pelo selo.
- `engine.test.ts`: um teste por faixa (prejuízo, abaixo da meta, exatamente na meta, acima da meta, sem dados, pró-bono, resultado zero) conferindo faixa, rótulo, desvio em p.p. e texto acessível.
- Regra registrada em `src/lib/finance/AGENTS.md`.
