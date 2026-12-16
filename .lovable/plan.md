# Demanda 06 — Listagem de colaboradores alocados

## Diagnóstico confirmado

- A lista de **Horas e custos** nasce do cálculo de pessoal, não da equipe cadastrada no projeto. Por isso participantes com horas podem ficar de fora, enquanto outras pessoas aparecem com classificação incorreta.
- Internos sem um perfil financeiro complementar são exibidos como **“Sem vínculo”**, embora `team_members.member_kind = 'internal'` já reconheça seu vínculo e seus custos já entrem no cálculo.
- No **CALENDÁRIO 2027 - CASA EM DIA**, Lara Oliveira, Marcos Monteiro e Rafaela Lopes têm apontamentos em dezembro sem estarem na equipe explícita do projeto. Horas não podem virar alocação de custo automaticamente.
- A **Missão CMO Mulheres 2026** não tem equipe explícita: 15 internos entram por uma alternativa legada que copia participantes dos quadros. É o único projeto com financeiro ativo que ainda depende dessa alternativa.
- Já existem proteções contra duplicidade: uma pessoa por projeto e uma atribuição por demanda e competência; o cálculo também remove sobreposição de timers.

## Correções

### 1. Registrar a equipe escolhida da Missão CMO

- Usar o fluxo existente **Acesso ao projeto**, mantendo a performance **Comunidade** e vinculando somente **Marcos Monteiro, Samuel M. - Dev, Sinara Vasconcelos e Vinicius Fernando | LeFil - Dev**.
- Não incluir os demais participantes dos quadros e não alterar a equipe de outros projetos manualmente.
- Remover a alternativa que copia participantes de quadros para o custo de pessoal. Depois do ajuste da Missão CMO, nenhum projeto ativo com financeiro ligado dependerá dela.
- Recalcular os meses abertos conforme a decisão de usar somente os 4; meses fechados continuam preservados pelas fotografias de fechamento.
- Medir e apresentar o antes/depois: a Missão CMO deixará de receber a parte dos outros 11, e a parcela dessas pessoas nos demais projetos será recalculada pela regra existente de divisão igual.

### 2. Corrigir a classificação dos vínculos

- Adotar uma única regra de classificação: perfil financeiro vigente no mês, quando existir; caso contrário, o tipo de membro da equipe.
- Interno da equipe sem perfil complementar passa a aparecer como **“Interno”**, não como “Sem vínculo” nem como pendência de cadastro.
- Prestadores e externos do cliente mantêm sua classificação e continuam fora do custo interno; “Sem vínculo” fica reservado a quem realmente não tem classificação identificável.
- Aplicar a mesma regra na lista de integrantes, nos totais de horas, nos avisos de cadastro e nas exportações.

### 3. Fazer a lista representar a equipe do projeto

- Em **Horas e custos**, listar os integrantes explicitamente vinculados ao projeto, mesmo sem horas no mês, incluindo saídas somente até o mês correspondente.
- Associar a cada integrante sua parcela de custo já calculada, sem alterar as regras de dedicado, compartilhado, pró-bono ou fechamento.
- Mostrar separadamente **“Participantes com horas fora da equipe alocada”**, com nome, vínculo e horas, além de atalho para revisar o acesso ao projeto. Essas horas continuam no projeto correto, mas não criam custo nem mudam a divisão de pessoal automaticamente.
- Manter cada pessoa uma única vez por projeto, mesmo quando participa de mais de um quadro vinculado.

### 4. Conferência e critério de aceite

- Validar na Missão CMO uma equipe de exatamente 4 pessoas, todas classificadas como internas, sem integrantes herdados dos quadros.
- Validar no CALENDÁRIO 2027 que Sinara aparece como equipe alocada e Lara, Marcos e Rafaela aparecem uma única vez na área de horas fora da alocação, sem custo automático.
- Conferir que as horas permanecem atribuídas ao projeto correto e que pessoal, dedicado/compartilhado e resultado continuam reconciliando entre **Horas e custos**, **Resultado**, **Sumário**, **Por projeto** e **Pró-bono**.
- Confirmar que a soma das parcelas de cada pessoa entre projetos continua igual ao custo mensal dela, sem duplicidade, e que meses fechados não mudam.
- Acrescentar testes para classificação de interno sem perfil, equipe explícita sem horas, participante externo à alocação com horas, saída com vigência e deduplicação entre quadros.
- Rodar os testes financeiros e conferir os fluxos no navegador com a sessão de Kélven; registrar a demanda 06 como concluída somente após essas verificações.

## Detalhes técnicos

- Ajustar `_finance_project_staffing` e `get_project_hours_costs`; alinhar `finance_people_gaps` à mesma classificação efetiva.
- Manter `_finance_project_month` como fonte dos valores e não criar nova tabela nem nova fórmula de custo.
- Atualizar `ProjectHoursCosts.tsx`, os tipos/exportação de `timeSlices.ts` e os testes financeiros correspondentes.
- Registrar a mudança estrutural em `src/lib/finance/AGENTS.md` e o andamento na memória da lista de demandas e no roadmap.
