# Demanda 01 — Periodicidade dos lançamentos financeiros

## O que encontrei nos dados reais

- O sistema já divide cada contrato em parcelas mensais e calcula o imposto (21% na LeFil) sobre o faturamento de cada mês. O resultado, os custos e o rateio também são calculados mês a mês e somados apenas dentro do período escolhido na tela.
- Dos 16 contratos da LeFil, 15 estão divididos corretamente. Exemplos: CGEE R$ 94.800 em 12 parcelas de R$ 7.900; MAGALU R$ 675.000 em 12 de R$ 56.250; VARZEA R$ 120.000 em 6 de R$ 20.000.
- O único caso concentrado é **NETSHOES - MONITOR NEWS**: R$ 60.000 inteiros em dezembro/2026, lançado por Ana em 15/12 com duração de "1 mês".
- Causa: o formulário "Novo contrato" já abre com a duração preenchida como **1 mês**. Quem digita o valor total e não troca a duração lança tudo em um único mês, sem nenhum aviso.
- Dois contratos estão em dias (BID WEB e GAVEA ANGELS, 45 dias): cada mês recebe o valor dos dias que caem nele, por isso as parcelas são diferentes. Isso é a regra atual e não será alterado.

Conclusão: não há erro de cálculo; o problema é de lançamento, facilitado pelo formulário. Não é preciso alterar o banco de dados.

## O que será feito

1. **Formulário de novo contrato**
   - A duração deixa de vir preenchida: a pessoa precisa informar por quantos meses (ou dias/anos) o contrato vale.
   - Quando o valor inteiro cair em um único mês, aparece um aviso claro antes de lançar: "Todo o valor entra em 12/2026. Se o contrato dura mais, informe a duração." O botão passa a dizer "Lançar tudo em um mês".
   - O mesmo aviso aparece ao alterar um contrato existente.

2. **Lista de faturamento do projeto**
   - Cada contrato mostra o valor mensal em destaque e o total como informação secundária (ex.: "R$ 10.000/mês · total R$ 120.000 em 12 meses"), para o total nunca ser lido como receita do mês.
   - Contratos com todo o valor em um único mês recebem a marca "Valor em um único mês".

3. **Prova do critério de aceite**
   - Teste automático: contrato de R$ 120.000 em 12 meses gera 12 parcelas de R$ 10.000; em um mês selecionado o resultado mostra bruto R$ 10.000, impostos R$ 2.100 e líquido R$ 7.900; no período de 12 meses, R$ 120.000.
   - Conferência nas telas com a sua conta: resultado do projeto com um mês e com vários meses, e o painel da equipe, comparando com as parcelas lançadas.

4. **NETSHOES - MONITOR NEWS**
   - Não altero o lançamento sozinho: preciso saber se R$ 60.000 é o valor mensal ou o total do contrato, e a duração. Com a resposta, a correção é feita pelo próprio "Alterar contrato", sem apagar nada.

5. **Registro**
   - Marcar a demanda 01 na lista guardada na memória e no roadmap, com o que foi conferido.

## Fora do escopo

- Regra de cálculo dos impostos (demanda 02) e custos operacionais (demanda 03): ficam para as próximas demandas.
- Divisão por dias dos contratos de 45 dias.

## Ideia opcional

- Destacar na lista "Projetos da equipe" os projetos com contrato concentrado em um único mês, para a Ana localizar sem abrir cada projeto.

## Detalhes técnicos

- `src/components/finance/ProjectRevenue.tsx`: estado inicial `duration: ""`, aviso quando `plan.length === 1` e a unidade não é dias de um mesmo mês por intenção explícita; cabeçalho do contrato com valor mensal (`periodValue` para meses/anos; para dias, faixa mínima–máxima das parcelas).
- `src/lib/finance/revenueContract.ts`: função pura `isSingleMonth(installments)` usada pelo formulário e pela lista.
- Testes em `revenueContract.test.ts` e `projectRollup.test.ts` (critério de aceite com `projectResult`).
- Sem migração; `_finance_project_month_live` já soma `finance_revenues` por competência e aplica `_gross * _tax_rate`.
