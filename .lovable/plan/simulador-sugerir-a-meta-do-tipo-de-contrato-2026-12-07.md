# Simulador: sugerir a meta do tipo de contrato

## O que muda para quem usa

- No simulador, ao lado de "Perfil de configuração", aparece um seletor **Tipo de contrato**, com os tipos ativos da equipe.
- Ao escolher um tipo, a **Meta de margem** é preenchida com a meta do tipo em vigor na competência do cenário. Uma nota mostra "Meta sugerida pelo tipo: Fee mensal (35%)". O campo continua editável.
- Se a competência mudar, a sugestão é atualizada para a vigência daquele mês. Isso só acontece enquanto a pessoa não tiver digitado a meta à mão.
- Se o tipo não tiver meta em vigor naquele mês, a meta atual fica como está e aparece o aviso "Sem meta vigente para este tipo nesta competência".
- Ordem igual à dos projetos: o tipo de contrato prevalece sobre o perfil copiado. Se a pessoa aplicar um perfil depois de escolher o tipo, a meta do tipo continua.
- O tipo escolhido fica salvo no cenário. Ao criar um projeto a partir dele, o projeto já nasce com esse tipo de contrato.
- Salvar o cenário continua sem alterar dados reais.

## Detalhes técnicos

- Migração: `finance_scenarios.contract_type_id uuid NULL REFERENCES finance_contract_types(id) ON DELETE SET NULL`. Não muda RLS.
- `PricingSimulator.tsx`:
  - usa `useContractTypes(teamId)` e `inForce(targets, competence)` de `marginTarget.ts`;
  - novo ref `targetTouched` para não sobrescrever a meta editada à mão;
  - `applyPreset` não troca a meta quando há tipo com meta em vigor;
  - o payload salva `contract_type_id`;
  - "criar projeto" chama `set_project_contract_type` depois da criação, sem bloquear se falhar.
- Função pura `suggestScenarioTarget(typeTargets, competence, current)` em `marginTarget.ts`, com testes: vigência em vigor, vigência futura ignorada e sem vigência mantendo o valor atual.
