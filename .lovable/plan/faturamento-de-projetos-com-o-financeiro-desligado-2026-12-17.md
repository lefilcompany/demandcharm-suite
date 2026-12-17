# Faturamento de projetos com o financeiro desligado

## Regra aprovada

Faturamento de projeto com o controle financeiro desligado fica fora do Sumário, do faturamento geral da equipe e de todos os demais totais e indicadores. Os lançamentos continuam guardados e seus valores aparecem no aviso específico, sem ativar projetos nem alterar contratos.

## Situação confirmada

- **RDF - AÇÕES CASA EM DIA** está desligado e tem R$ 303.360,00 lançados em 2026.
- **ENXOVAL SOLLUS** está desligado e tem R$ 168.300,00 lançados em 2026 (R$ 224.400,00 no contrato até março de 2027).
- Juntos, eles colocam **R$ 471.660,00** indevidamente no Sumário pela linha “Fora dos projetos” e no faturamento geral da equipe.
- O faturamento geral de 2026 soma hoje R$ 2.064.457,88; descontados esses projetos e mantida a exclusão pró-bono já existente, o total esperado é **R$ 1.592.796,88**.
- Os outros nove projetos desligados não têm faturamento. A LeFil não tem meses financeiros fechados.
- O aviso já existe, mas sua frase diz que os projetos não entram nos números, contradizendo os totais atuais.

## Correção

### 1. Retirar a receita desligada da consolidação do Sumário

- Alterar a leitura de valores fora dos projetos para que receita vinculada a projeto desligado não entre mais em faturamento, impostos, resultado, margem, gráfico mensal ou resultado por cabeça.
- Manter na linha “Fora dos projetos” somente valores realmente sem projeto e os demais tipos de valores já tratados ali; não mudar custos diretos, resíduos de rateio ou ajustes nesta demanda.
- Cobrir também lançamentos antigos sem `project_id` quando o quadro identificar com segurança um projeto desligado. Vínculos ambíguos continuam sem atribuição inventada.
- Não apagar ou editar nenhuma linha de `finance_revenues`.

### 2. Retirar a receita desligada do faturamento geral da equipe

- Aplicar a mesma regra em `get_team_revenue_summary_range`; o resumo de um mês, que delega para ela, passa a seguir automaticamente o mesmo comportamento.
- Excluir projetos desligados do total bruto, impostos, líquido, quantidade de notas e lista por projeto.
- Manter projetos ativos contados uma única vez, pró-bono fora do faturamento comercial e receita realmente sem projeto na linha “Sem projeto”.
- Ajustar a conferência “notas × resultado” para comparar apenas notas elegíveis com os projetos ativos; faturamento desligado deixa de aparecer nessa lista e fica somente no aviso próprio.

### 3. Manter o aviso e deixar o estado visível

- Conservar o aviso **FinanceOffRevenueNotice**, com nome, cliente e valor do período para RDF e ENXOVAL, deixando explícito que esses valores estão fora de todos os totais.
- Remover das outras mensagens a ideia de que faturamento desligado ainda integra uma conferência ou total.
- Manter a tela de faturamento do projeto para consulta e correção dos lançamentos, sem transformar esses valores em indicadores enquanto o projeto estiver desligado.
- Não ligar RDF ou ENXOVAL automaticamente e não alterar suas pessoas, contratos ou lançamentos.

### 4. Mudanças de estado e meses fechados

- Ao desligar um projeto, sua receita sai dos totais dos meses abertos; ao religar, ela volta pelos cálculos já existentes, junto das regras atuais de pessoal e rateio.
- Meses fechados continuam respondendo pela fotografia do fechamento e seus ajustes: nenhum fechamento será reaberto ou recalculado retroativamente. Novos fechamentos já gravam a receita desligada fora dos valores da operação.
- Preservar permissões, RLS e os gatilhos atuais de mudança de estado; a alteração é de leitura e consolidação, não de cadastro.

## Validação

- Testes automatizados para: projeto ativo incluído uma vez; desligado excluído de receita bruta, impostos e resultado; pró-bono e “Sem projeto” inalterados; legado por quadro desligado excluído; religar restaura a receita em meses abertos; nenhum lançamento é apagado.
- Atualizar os testes do Sumário e da conferência de notas que hoje esperam receita desligada dentro dos totais.
- Ensaio SQL em transação desfeita com RDF e ENXOVAL: conferir o faturamento geral de 2026 em R$ 1.592.796,88, a ausência dos dois projetos nas linhas e no “Fora dos projetos”, e a permanência de todas as 24 parcelas.
- Ensaiar desligar e religar um projeto temporário, inclusive um fechamento, confirmando que meses abertos seguem o estado atual e meses fechados não mudam; desfazer tudo ao final.
- Conferir no navegador, na sessão do usuário, Sumário, faturamento geral, visões por projeto/cliente/performance e o aviso. Em 2026, o aviso deve continuar mostrando R$ 303.360,00 do RDF e R$ 168.300,00 do ENXOVAL, sem esses valores nos totais.
- Rodar a suíte de testes, verificar o build e registrar a regra em `src/lib/finance/AGENTS.md` e na memória do projeto.

## Detalhes técnicos

- Nova migração apenas com `CREATE OR REPLACE FUNCTION`, sem novas tabelas nem mudança de dados, sobre as definições atuais de `_finance_operation_outside_live` e `get_team_revenue_summary_range`.
- Preservar as correções mais recentes dessas funções, inclusive custos por performance, fontes dos lançamentos, arredondamento por projeto×mês e `SECURITY INVOKER` do resumo de receita.
- Se necessário para o legado, usar um resolvedor interno do projeto por quadro **sem** filtrar `finance_enabled`, somente para reconhecer e excluir receita de projeto desligado; a atribuição aos resultados continua usando o resolvedor atual de projetos ativos.
- Ajustar comentários e rótulos em `TeamRevenueTotal.tsx`, `dataPresence.ts` e seus testes; `executiveSummary.ts` continua somando apenas os valores “fora dos projetos” que a RPC entregar, agora sem receita de projeto desligado.
- Nenhuma movimentação financeira real, fechamento de competência ou troca de `finance_enabled` será aplicada aos projetos da LeFil durante a validação.
