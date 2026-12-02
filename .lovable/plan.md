# 1.0-15 — Vigência, histórico e competências fechadas

Este item já foi implementado antes (alteração 61be83f). Este plano é de **homologação**: confirmar que tudo continua valendo e corrigir apenas o que falhar.

## O que já existe
- Ativar/inativar projeto com data de vigência e motivo, com linha do tempo no projeto.
- Projeto inativo só perde rateio, proporcional aos dias ativos; receita e pessoal seguem.
- Custos de pessoas e padrões da equipe com vigência; meses fechados recusam alterações.
- Perfis de configuração são copiados ao projeto na criação; editar o perfil depois não muda projetos existentes.

## Passos
1. Testar inativação/reativação com data no meio do mês e conferir o rateio proporcional.
2. Tentar inativar com data dentro de um mês fechado e confirmar o bloqueio com mensagem clara.
3. Alterar alíquota/margem da equipe com vigência futura e conferir que meses anteriores não mudam.
4. Tentar editar custo, receita ou despesa de mês fechado: deve ser recusado; correção só por ajuste auditado.
5. Confirmar a precedência: valor copiado ao projeto > padrão da equipe vigente no mês; editar perfil não afeta projetos já criados.
6. Exibir na tela de Configurações Gerais o histórico de alterações dos padrões (quem, quando, vigência), se ainda não estiver visível.
7. Registrar a regra de precedência em `src/lib/finance/AGENTS.md` e adicionar testes para cada regra acima.

## Detalhes técnicos
- Banco: `set_project_status`, `project_status_history.effective_at`, `finance_guard_closed_period`, `finance_guard_closed_validity`, `finance_seed_project_from_preset`.
- Testes no padrão de `src/lib/finance/*.test.ts` e roteiro e2e com a equipe LIMA TESTES.
