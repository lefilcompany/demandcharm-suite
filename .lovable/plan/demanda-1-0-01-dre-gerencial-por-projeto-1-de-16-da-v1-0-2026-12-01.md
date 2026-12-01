# Demanda 1.0-01 — DRE gerencial por projeto (1 de 16 da V1.0)

Vamos fazer uma por vez, na ordem do documento. Esta é a primeira; as próximas (1.0-02 em diante) ganham plano próprio depois que esta for aprovada e entregue.

## Objetivo
Trocar a tela de resultado do projeto por uma DRE no formato do modelo enviado, em que cada linha mostra de onde vem o valor e os subtotais fecham.

## Estrutura da DRE (linhas na tela)

```text
(+) Receita bruta                      contratos do mês
(-) Deduções (impostos)                alíquota vigente do projeto
(=) Receita líquida
(-) Pessoal dedicado                   integrantes só deste projeto
(-) Pessoal compartilhado              parcela de quem atua em vários projetos
(-) Tecnologia                         custos diretos desta categoria
(-) Terceiros                          idem
(-) Outros custos diretos              demais categorias
(=) Resultado direto  |  Margem direta
(-) Rateio indireto                    fixos + operacionais + administrativos
(=) Resultado gerencial | Margem gerencial
```

- Cada linha tem um ícone de informação dizendo a origem ("Soma de 2 contratos", "3 integrantes", "Rateio entre 4 projetos ativos").
- Linhas com valor zero aparecem em cinza, nunca somem — a estrutura fica sempre igual.
- Margem fica "indisponível" quando a receita é zero (sem percentual inventado).
- Mesma DRE no relatório exportado do projeto, para o mesmo mês dar o mesmo número.

## O que fica para as próximas demandas
- Regras finas de pessoal dedicado/compartilhado (1.0-04 e 1.0-05): aqui só separamos com a regra atual (pessoa alocada em 1 projeto = dedicada; em mais de 1 = compartilhada).
- Novas categorias de custo direto (1.0-07): aqui usamos as que já existem; o que não for Tecnologia/Terceiros cai em "Outros".
- Pró-bono, performance e sumário geral: demandas próprias.

## Decisão pendente (do próprio documento)
Base das margens: receita bruta (como é hoje) ou líquida. Vou manter **bruta** até a gestão decidir; a troca depois é de uma linha.

## Detalhes técnicos
- `src/lib/finance/engine.ts`: nova função pura `computeDre(inputs)` que devolve as linhas, subtotais e as duas margens, reaproveitando `computeFinance` (resultado gerencial deve bater com o `result` atual). Testes com lucro, prejuízo e receita zero, conferindo que a soma das linhas fecha nos subtotais.
- Dados: ampliar a consulta do projeto (`get_project_finance_overview` / `get_project_hours_costs`) para devolver custo de pessoal separado em dedicado × compartilhado e custos diretos agrupados por categoria — só totais, nunca custo individual a quem não pode ver.
- `ProjectFinanceSummary.tsx`: substituir o bloco de resultado pela DRE; verificar e remover a possível duplicação de custos variáveis apontada no documento.
- Exportação do projeto (PDF/CSV) passa a usar `computeDre`.
- Verificação: abrir o financeiro de um projeto da LIMA TESTES e conferir que o resultado gerencial é igual ao valor mostrado hoje.
