# 1.0-15 — Preservar histórico e vigência de projetos e parâmetros

## O que já existe (conferido)
- Ativar/inativar grava `project_status_history`, mas sempre com a data de agora (sem data de vigência escolhida).
- O rateio indireto já usa os dias ativos do mês a partir desse histórico.
- Meses fechados já bloqueiam alterações em lançamentos (`finance_guard_closed_period`).
- Padrões da equipe e configurações do projeto têm `valid_from` e auditoria, mas não há trava contra vigência caindo em mês fechado.

## O que muda
1. **Inativar/reativar com data de vigência**: a janela pede "a partir de" (padrão hoje). Não aceita data dentro de mês fechado nem anterior à última mudança de status. Motivo opcional fica no histórico.
2. **Efeito futuro do projeto inativo** (regra aprovada): a partir da data, o projeto só deixa de receber custos gerais (rateio, proporcional aos dias ativos). Receita do contrato e custo de pessoal continuam; o passado fica como está.
3. **Histórico visível**: linha do tempo de status do projeto e de vigências das configurações (equipe e projeto), com quem alterou e quando.
4. **Configurações versionadas**: editar padrões da equipe ou do projeto cria nova vigência (a partir de um mês), nunca sobrescreve; vigência em mês fechado é recusada.
5. **Precedência documentada e testada**: configuração do projeto (copiada do perfil) > padrão da equipe vigente no mês. Mudar o perfil ou o padrão da equipe não altera projetos já criados.
6. **Meses fechados**: continuam servidos pelo fechamento; nenhuma mudança de status ou configuração altera seus valores.

## Detalhes técnicos
- Migração: `project_status_history.effective_at` (backfill = `changed_at`) + `reason`; `set_project_status(_project_id, _status, _effective_at, _reason)` valida mês fechado e ordem; `_finance_project_active_days` passa a ler `effective_at`. Status atual (`projects.status`) aplicado na hora quando a data é hoje/passado; data futura aguarda (aplicada na leitura via histórico + `is_board_frozen`).
- Trigger de guarda em `finance_team_defaults` e `finance_project_settings`: recusa INSERT/UPDATE/DELETE com `valid_from` em mês fechado (`PERIOD_CLOSED`); UPDATE de valores vira nova linha pela UI.
- Receita e pessoal de `_finance_project_month_live` não mudam com o status; só `_finance_team_cost_share` (via dias ativos) reage à inativação.
- Pure `src/lib/finance/projectValidity.ts` (dias ativos, precedência de parâmetros) + testes: inativado não gera impacto futuro, passado preservado, mês fechado intacto, precedência projeto > equipe.
- UI: `ProjectStatusControl.tsx` (data + motivo), histórico em `ProjectFinancePanel` e `GeneralSettings`.
- Regra no `src/lib/finance/AGENTS.md`.
