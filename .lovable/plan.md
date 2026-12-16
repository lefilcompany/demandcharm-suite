# Pessoal compartilhado com custo cheio em cada projeto

## Regra nova (sua decisão de 16/12/2026)

- Quem atua em vários projetos sem ser exclusivo entra com o **custo mensal cheio** em cada projeto, sem dividir pelo número de projetos.
- O total da equipe é a **soma dos projetos**, mesmo com a pessoa contada várias vezes.
- Quem é exclusivo de um projeto continua 100% nele e zero nos outros.
- Horas registradas continuam sem alterar o custo.
- Esta regra substitui a divisão igual adotada antes.

## O que encontrei

- A divisão acontece em um único ponto do cálculo, que entrega a cada projeto "custo ÷ número de projetos da pessoa". Todas as telas leem desse ponto: resultado do projeto, Horas e custos, Sumário, por cliente, por performance, visão por quadro, conferência de pessoal compartilhado e exportações.
- A LeFil não tem mês fechado, então todos os meses serão recalculados.
- Impacto em dezembro/2026: o pessoal somado nos projetos passa de R$ 57.832,60 para cerca de R$ 364.153,54 (11 pessoas; faturamento bruto do mês perto de R$ 293.000).

## O que será feito

1. **Cálculo**
   - Pessoa não exclusiva passa a pesar 100% em cada projeto em que está alocada; exclusivos ficam como estão.
   - As horas contratadas da pessoa também passam a contar cheias em cada projeto, para o custo por hora continuar coerente.
   - Meses fechados (de outras equipes) não mudam: seguem a fotografia do fechamento.

2. **Telas do projeto**
   - Resultado: a linha "Pessoal compartilhado" mostra o custo cheio e a explicação muda para "custo integral de quem também atua em outros projetos".
   - Horas e custos: sai a fração (½, ⅓, 1/7) ao lado da pessoa; fica "Custo integral — também em: …".

3. **Conferência de pessoal compartilhado**
   - Deixa de exigir que a soma das partes seja igual ao custo da pessoa. Passa a mostrar o custo da pessoa, em quantos projetos ele é contado e o total somado (ex.: R$ 14.434,50 × 7 = R$ 101.041,50).

4. **Total da equipe (Sumário, por cliente, por performance, por quadro)**
   - Continua sendo a soma dos projetos, agora com o pessoal multiplicado.
   - Aviso curto no Sumário: "O custo de pessoal soma cada projeto por inteiro; uma pessoa em vários projetos é contada em cada um."
   - Resultado e receita por cabeça continuam contando cada pessoa uma vez.

5. **Exportações e painel externo**
   - PDF, CSV e a consulta externa usam o mesmo cálculo e passam a refletir a regra sem ajuste próprio; apenas os textos de explicação são atualizados.

6. **Testes e conferência**
   - Testes da regra: pessoa de R$ 6.000 em 3 projetos gera R$ 6.000 em cada um (R$ 18.000 na soma); exclusiva gera R$ 6.000 em um e zero nos outros.
   - Conferência com a sua conta em dezembro: custo de cada pessoa aparece cheio no MORADA PET e no MAGALU, e o pessoal do Sumário fecha com a soma dos projetos.

7. **Registro**
   - Decisão já guardada na memória; regras técnicas e roadmap atualizados ao final.

## Pontos de atenção

- Quase todos os projetos passam a mostrar prejuízo, porque cada um carrega o salário inteiro de quem está nele.
- Pró-bono segue a mesma regra: o investimento sobe na mesma proporção.
- A equipe LIMA TESTES também muda nos meses abertos.

## Detalhes técnicos

- Migração nova: `_finance_project_staffing` devolve `share = 1.0` para não exclusivos (hoje `1.0 / n`); assinatura mantida, então `_finance_project_month_live`, `get_team_projects_finance`, `_finance_overview_all`, `get_project_hours_costs`, `get_shared_staff_reconciliation` e `_finance_allocated_people` continuam lendo dela. Primeiro passo: reler cada uma para confirmar que nenhuma recalcula a fração por conta própria (ex.: `projects_count`) e ajustar as que recalcularem.
- Espelhos puros: `staffing.ts` (`staffShares`), `sharedStaff.ts` (`reconcileShared`, `shareLabel`) e seus testes; `consistency.test.ts` e `executiveSummary.test.ts` revisados.
- Textos: `dreExport.ts`, `ProjectHoursCosts.tsx`, `SharedStaffReconciliation.tsx`, `timeSlices.ts` (coluna de participação do CSV), `ExecutiveSummary.tsx`.
- `src/lib/finance/AGENTS.md`: substituir a regra 1.0-05 e o trecho "split equally" da regra de staffing.
