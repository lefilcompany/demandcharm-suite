# 1.0-06 — Cadastro e cálculo do custo hora/homem

## Objetivo
Quem tem permissão de configurar finanças (ex.: Ana Oliveira) cadastra o custo de cada pessoa com vigência, e o custo/hora e o custo alocado batem com a base aprovada, sem mudar meses já fechados.

## O que muda para o usuário
1. Em Painel Financeiro › Pessoas, o formulário de custo da pessoa passa a ter:
   - Forma de informar: **Custo mensal** ou **Custo por hora**.
   - Custo mensal: Salário, Encargos e Benefícios em R$ (o total aparece somado).
   - Custo por hora: valor da hora; o custo mensal é a hora × horas base.
   - Horas base do mês (padrão 160).
   - **Vigente a partir de** (mês) e observação opcional.
   - Resumo ao vivo: custo mensal total e custo/hora.
2. Histórico por pessoa: lista das vigências (mês, salário, encargos, benefícios, total, custo/hora, quem alterou). Um valor novo vale do mês escolhido em diante; meses anteriores continuam com o valor antigo.
3. Meses fechados: não é possível escolher vigência em um mês fechado; o aviso explica o motivo. Ao fechar o mês, o custo de cada pessoa daquele mês fica congelado.
4. Analista e leitor financeiro só visualizam; edição só para quem configura finanças.

## Critérios de aceite
- Custo mensal = salário + encargos + benefícios; custo/hora = custo mensal ÷ horas base.
- Modo por hora: custo mensal = custo/hora × horas base.
- Mês M usa a vigência mais recente com início ≤ M.
- Alterar valor depois de fechar um mês não altera o custo daquele mês nas telas e no relatório.
- Custo alocado ao projeto continua seguindo as regras de exclusivo (100%) e compartilhado (divisão igual).

## Detalhes técnicos
- Migração aditiva: nova tabela `finance_member_rate_versions` (team_id, user_id, valid_from date (1º do mês), input_mode 'monthly'|'hourly', salary, charges, benefits, hourly_rate, productive_hours, monthly_cost calculado, notes, created_by/at), único (team_id, user_id, valid_from). GRANTs + RLS iguais a `finance_member_rates` (ver: `finance.view_employee_costs`; gravar: `finance.manage_settings`), com `(select auth.uid())`. Trigger de auditoria e guarda que recusa `valid_from` em competência fechada.
- Backfill: cada linha de `finance_member_rates` vira versão com início no mês mais antigo com dados da equipe (ou mês de `created_at`), salário = monthly_cost, encargos/benefícios = 0. `finance_member_rates` passa a refletir a versão vigente atual (sincronizado por trigger) e recebe COMMENT de deprecated como fonte de cálculo.
- `_finance_member_cost(team, user, month)`: mês fechado → `finance_employee_costs`; senão → versão vigente no mês. `finance_team_hourly_cost` usa versões vigentes no mês.
- `finance_close_period` passa a gravar em `finance_employee_costs` o custo de cada pessoa do mês fechado (congelamento), já protegido por `finance_guard_closed_period`.
- Pure `src/lib/finance/memberRate.ts`: `computeMonthlyCost`, `costPerHour`, `resolveRateForMonth`, com testes para soma, modo por hora, vigência e mês fechado.
- UI: `CostsProductivity.tsx` (formulário + histórico) usando `CurrencyInput`; hook `useMemberRateVersions` com user id na query key.
- AGENTS.md: regra de custo por vigência + congelamento no fechamento.

## Fora do escopo
- Encargos em % ou padrões por vínculo.
- Importação em lote de custos.
