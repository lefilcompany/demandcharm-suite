# Demanda 04 — Tratamento de projetos pró-bono

## Objetivo
Concluir o critério de aceite: projeto pró-bono sem receita nem lucro indevido, com custos das pessoas alocadas e custos diretos formando resultado negativo, também nos indicadores consolidados.

## O que já está confirmado
- A configuração pró-bono já zera faturamento, impostos e custos variáveis, preserva os lançamentos e mantém pessoal e custos diretos no resultado.
- Faturamento, Meta e Previsto × Realizado já ficam ocultos na gestão de um projeto pró-bono.
- O Sumário possui teste do exemplo: receita R$ 0,00, equipe R$ 5.000,00, impostos R$ 0,00 e resultado −R$ 5.000,00.
- **Missão CMO Mulheres 2026** já está marcada como pró-bono, mas seu controle financeiro está desligado; por isso ainda não aparece nos consolidados.

## Execução
1. Ativar o controle financeiro **somente da Missão CMO Mulheres 2026**, usando a ação existente com registro no histórico; não alterar os outros projetos pró-bono.
2. Revisar o projeto ativado: ausência das seções comerciais, faturamento e impostos zerados, pessoal e custos diretos preservados, margem/meta como não aplicáveis e resultado apresentado como investimento.
3. Conferir sua presença e seus valores nos painéis **Sumário**, **Por projeto** e **Pró-bono**, incluindo o período anual e possíveis meses retroativos.
4. Reforçar os testes do critério de aceite e da supressão de faturamento já cadastrado, sem inserir os R$ 5.000 do exemplo nos dados reais.
5. Confirmar que o **COMUNIDADE - PORTO DIGITAL** mantém suas 24 parcelas, totalizando R$ 2,00, guardadas e fora dos números enquanto for pró-bono.
6. Registrar a demanda 04 como concluída somente após os testes e a conferência na tela.

## Regras preservadas
- Pró-bono continua fora do rateio real; o rateio aplicável permanece apenas informativo na visão Pró-bono.
- Nenhum contrato, parcela, custo ou permissão existente será apagado.
- Nenhuma nova estrutura de cálculo será criada: serão reutilizadas as regras e consultas financeiras já existentes.

## Detalhes técnicos
- Ativação pela RPC auditada `set_project_finance_enabled`, restrita ao projeto autorizado pelo usuário.
- Verificação das mesmas consultas usadas pelas telas (`get_project_finance_overview` e `get_team_projects_finance`) e testes das fórmulas puras já existentes.
