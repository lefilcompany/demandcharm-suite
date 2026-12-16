# Demanda 07 — Exibição e cálculo do rateio indireto

## O que a investigação mostrou

A regra de distribuição está correta e não muda: os custos gerais do mês (Fixa, Operacional, Administrativa) são divididos entre os projetos com financeiro ligado, não pró-bono, proporcionalmente aos dias ativos no mês. Em dezembro/2026, R$ 32.800,00 são divididos entre 13 projetos e a soma fecha com a origem.

O rateio "some" por três motivos, todos mostrados hoje como R$ 0,00:

| Situação | Onde ocorre | Como aparece hoje |
|---|---|---|
| Custo geral não cadastrado no mês | jan–set/2026 (nada), out (só Operacional R$ 90.000,00), nov (Operacional R$ 0,00; Fixa e Administrativa sem cadastro) | R$ 0,00 |
| Projeto com faturamento e financeiro desligado | ENXOVAL SOLLUS (R$ 224.400,00), RDF - AÇÕES CASA EM DIA (R$ 303.360,00) | fora dos painéis, sem aviso |
| Fora da regra por decisão | pró-bono; projeto ainda não iniciado ou inativo no mês | R$ 0,00 |

Decisão do usuário: os dois projetos desligados continuam desligados; a tela apenas sinaliza.

## O que será feito

1. **Situação do rateio em cada projeto e mês.** O cálculo passa a informar, junto com o valor, por que ele é aquele:
   - Rateado (valor e dias ativos do mês)
   - Zerado (custo cadastrado como R$ 0,00)
   - Não configurado (nenhum custo geral cadastrado para o mês)
   - Parcialmente configurado (algum dos três tipos sem cadastro no mês)
   - Não se aplica (pró-bono, ou projeto não iniciado/inativo no mês)

2. **Resultado do projeto.** A linha "Rateio indireto" mostra a situação: "Não configurado" no lugar de R$ 0,00, aviso de meses sem custo cadastrado dentro do período escolhido, e a parte proporcional com os dias quando o mês é parcial.

3. **Indicadores de rentabilidade.** Quando o período tem mês sem custo geral cadastrado, resultado e margem do projeto, do Sumário, Por projeto, Por performance e Por cliente recebem o selo "sem rateio em N meses", para não parecerem mais rentáveis do que são. Os valores não são alterados nem estimados.

4. **Por cliente.** Coluna própria de Rateio no placar e nos projetos de cada cliente, com a mesma situação.

5. **Projetos com faturamento e financeiro desligado.** Aviso em Por projeto e Por cliente listando ENXOVAL SOLLUS e RDF - AÇÕES CASA EM DIA (e qualquer outro que surgir) com o valor faturado fora dos painéis, e atalho para a lista de projetos. Nada é ligado automaticamente.

6. **Custos (cadastro).** A conferência do rateio mostra, por mês, quais dos três tipos estão sem cadastro, deixando claro o que a Ana precisa preencher para os meses anteriores a dezembro.

7. **Conferência final.** Com a conta de Kélven: 12 meses de 2026 de cada projeto elegível, soma do rateio igual à origem em cada mês, mesmos valores no projeto, Sumário, Por projeto e Por cliente; testes do critério de aceite.

## O que não muda

- Fórmula do rateio, pró-bono fora do rateio real, rateio por dias ativos, meses fechados.
- Nenhum valor de custo é criado ou preenchido por mim; os meses anteriores a dezembro dependem do cadastro da Ana.
- Financeiro dos projetos desligados permanece desligado.

## Detalhes técnicos

- Migração aditiva: `_finance_team_cost_share` devolve `configured_types` (fixa/operacional/administrativa com cadastro vigente); `_finance_project_month_live` acrescenta `alloc_status` (`allocated | zero | not_configured | partial | not_applicable`), `alloc_missing_types` e `active_days`. Snapshots de meses fechados sem o campo caem em "indisponível" na tela, sem recálculo.
- Regra pura em `src/lib/finance/allocStatus.ts` (espelho do banco + agregação por período: pior situação e contagem de meses), com testes; usada por `dre.ts`, `projectRollup.ts`, `clientRollup.ts` e exportações.
- Aviso de faturamento sem financeiro: reutiliza `get_team_projects_setup` (já lista todos os projetos e contratos), sem nova consulta de valores financeiros.
- Telas: `ProjectFinanceSummary`, `ExecutiveSummary`, `TeamProjectsFinance`, `PerformanceFinance`, `ClientFinance`, `TeamCostsPanel`.
- API externa `finance-api-v1` ganha os mesmos campos (aditivo).
