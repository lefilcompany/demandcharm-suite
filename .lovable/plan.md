# 1.1-06 — Metas individuais por tipo de contrato e por projeto

Decisão: **os dois**. Um tipo de contrato tem sua própria meta, e um projeto pode receber um ajuste que fica acima dela.

## Ordem de precedência da meta em um mês

```text
1. Mês fechado            → meta congelada no fechamento (nunca muda)
2. Ajuste do projeto      → vigente no mês (data "a partir de")
3. Tipo de contrato       → meta do tipo vigente no mês
4. Perfil copiado         → meta do preset escolhido na criação
5. Padrão da equipe       → meta da equipe vigente no mês
```

A mesma ordem vale para todas as telas: Sumário, Por projeto, Por performance, detalhe e financeiro do projeto, Previsto × Realizado e a API externa. Isso garante desvios iguais em todos os lugares.

## O que muda para quem usa

- **Configurações Gerais › Tipos de contrato** (novo): cadastro de tipos (ex.: Fee mensal, Job, Retainer) com meta de margem e histórico por "vigente a partir de". Só o gestor financeiro edita; os demais perfis financeiros só visualizam.
- **Financeiro do projeto › Meta**: escolher o tipo de contrato e, opcionalmente, um ajuste próprio com data de início e motivo. Mostra a meta em vigor no mês e de onde ela vem: "Ajuste do projeto", "Tipo: Fee mensal", "Perfil copiado" ou "Padrão da equipe". Também mostra o histórico de mudanças.
- **Quem pode alterar**: só quem tem permissão de gerenciar configurações financeiras. Todas as mudanças ficam no registro de auditoria.
- **Meses fechados**: uma vigência que começa num mês já fechado é recusada com aviso. Mudanças posteriores só valem dali em diante. A meta usada em cada projeto fica guardada no fechamento.
- **Desvios**: o selo de margem continua igual. "Meta atingida", "Abaixo da meta" e "Prejuízo" com os p.p. são calculados sobre a meta do próprio projeto. Assim, dois projetos com a mesma margem podem ficar com cores diferentes.
- **Simulador**: ao escolher um tipo de contrato no cenário, a meta do tipo é sugerida e continua editável.

## Detalhes técnicos

- Tabelas novas (com GRANT + RLS: leitura `can_read_finance_structure`, escrita `finance.manage_settings`):
  - `finance_contract_types` (team_id, name, active).
  - `finance_contract_type_targets` (contract_type_id, margin_target, valid_from) — versionada.
  - `finance_project_targets` (project_id, margin_target, valid_from, reason, created_by) — versionada.
  - `projects.contract_type_id` (nullable), alterado só pela RPC auditada `set_project_contract_type`.
- Trigger reutilizando `finance_guard_closed_validity` nas duas tabelas de vigência: recusa `valid_from` ≤ último mês fechado da equipe (`PERIOD_CLOSED`).
- `_finance_project_rates`: `margin_target` passa a seguir a ordem acima (ajuste do projeto → tipo → preset → equipe); imposto e variáveis continuam como hoje. `_finance_project_month_live` / `_finance_overview_all` já leem dela, e os meses fechados seguem vindo do snapshot (`finance_project_snapshots` já guarda `margin_target`, a conferir na implementação).
- Função pura `resolveMarginTarget` em `src/lib/finance/` para espelhar a precedência e rotular a origem, com testes de cada nível, de mês fechado e de vigência anterior/posterior.
- UI: painel em `GeneralSettings.tsx`, seção "Meta" em `ProjectFinancePanel`, seletor no `PricingSimulator`.
- Regra registrada em `src/lib/finance/AGENTS.md`.

## Teste de aceite

Dois projetos da LIMA TESTES com a mesma margem e metas diferentes (um pelo tipo, outro com ajuste) exibem desvios distintos e corretos. Uma tentativa de vigência em mês fechado é recusada. Os números de um mês fechado não mudam depois de alterar a meta.
