# Deixar evidente o cálculo do pessoal compartilhado

## Decisão

- A regra continua a mesma: custo mensal da pessoa ÷ número de projetos em que ela atua. Nenhum número muda.
- A ideia do custo cheio em cada projeto fica descartada e registrada na memória como rejeitada.
- O trabalho é só de apresentação: mostrar a conta em vez de só o resultado.

## O que existe hoje

- No Resultado do projeto, a linha "Pessoal compartilhado · N pessoas" mostra apenas o valor; a explicação fica escondida no ícone de informação.
- Em Horas e custos, cada pessoa mostra uma fração pequena ("1/7 do custo — também em …") e o valor já dividido, sem o custo original.
- Na conferência da equipe (Painel Financeiro), aparece "R$ X de R$ Y · fecha", sem a conta por projeto.

## O que será feito

1. **Horas e custos do projeto — a conta em cada pessoa**
   - Abaixo do nome de quem é compartilhado, a conta completa em uma linha:
     `R$ 14.434,50 ÷ 7 projetos = R$ 2.062,07 neste projeto`
   - Os outros projetos da pessoa continuam listados logo abaixo.
   - Quem é exclusivo mostra "100% do custo neste projeto"; quem não tem custo cadastrado continua com o alerta atual.
   - No topo da lista, uma frase fixa com a regra e o fechamento: "Cada pessoa compartilhada entra com o custo mensal dividido pelos projetos em que atua. Soma das partes = custo de pessoal do mês."

2. **Resultado do projeto — linha "Pessoal compartilhado"**
   - A explicação sai do ícone e fica visível abaixo do nome da linha: "Custo de cada pessoa ÷ projetos em que atua".
   - Um atalho "Ver cálculo por pessoa" leva direto para Horas e custos no mesmo período.
   - Para quem não pode ver custos individuais, fica só a frase da regra, sem valores por pessoa (como hoje).

3. **Conferência da equipe (Painel Financeiro)**
   - Cada pessoa passa a mostrar a conta: `R$ 14.434,50 ÷ 7 projetos = R$ 2.062,07 por projeto`, seguida da lista de projetos com a parte de cada um e o selo "fecha".

4. **Exportação de Horas e custos**
   - O arquivo ganha as colunas "Custo mensal da pessoa" e "Projetos em que atua", ao lado da parte do projeto, para a conta poder ser refeita fora do sistema.

5. **Conferência**
   - Teste automático do texto da conta (R$ 6.000 ÷ 3 = R$ 2.000; centavos de arredondamento explicados quando houver).
   - Verificação na tela com a sua conta no MORADA PET e no MAGALU, em dezembro: a conta exibida bate com o valor da coluna "Custo no mês" e a soma fecha com o custo de pessoal do Resultado.

## Fora do escopo

- Qualquer mudança na regra de divisão, no total da equipe ou no banco de dados.

## Detalhes técnicos

- Sem migração: `get_project_hours_costs.people[]` já traz `cost`, `share`, `projects_count` e `other_projects`; o custo mensal da pessoa sai de `cost ÷ share`. Primeiro passo: confirmar no retorno real que esse valor bate ao centavo com o custo cadastrado; se não bater, mostrar o valor arredondado com a nota "arredondado".
- Função pura nova em `src/lib/finance/sharedStaff.ts` (`splitFormula`) usada por `ProjectHoursCosts.tsx`, `SharedStaffReconciliation.tsx` e pelo CSV em `timeSlices.ts`, com teste em `sharedStaff.test.ts`.
- `dreExport.ts`: a linha de pessoal compartilhado ganha uma legenda visível (`note`) renderizada em `ProjectFinanceSummary.tsx`; o atalho usa a troca de seção já existente em `ProjectFinancePanel.tsx`.
- Visibilidade: a conta por pessoa só aparece onde o custo individual já aparece hoje (`finance.view_employee_costs`).
