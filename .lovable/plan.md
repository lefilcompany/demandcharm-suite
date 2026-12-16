# Demanda 03 — Custos fixos operacionais

## Conclusão da análise

O cadastro já comporta essas despesas. Conforme a observação da demanda, não há desenvolvimento novo: a Ana só atualiza o valor.

- Em Custos, a equipe tem três valores mensais: Fixa, Operacional e Administrativa. Cada um vale todo mês até ser trocado, então a despesa recorrente já está coberta.
- Plataformas, IA, softwares e insumos de operação entram no valor de **Operacional**, como total do mês (decisão: basta o total, sem lista item por item).
- O total dos três valores é dividido entre os projetos ativos não pró-bono, pelos dias ativos no mês. É a regra de rateio existente e ela não muda.

Valores da LeFil em vigor desde dezembro/2026 (lançados pela Ana em 15/12): Fixa R$ 8.800,00, Operacional R$ 10.000,00, Administrativa R$ 14.000,00 — total R$ 32.800,00.

## Passos

1. Conferir, com a sua conta, o mês de dezembro: a soma do rateio de todos os projetos deve fechar com os R$ 32.800,00, sem valor "não distribuído", e o rateio de cada projeto no Resultado deve ser igual à parte mostrada na conferência da tela Custos.
2. Conferir que os projetos pró-bono ficam fora da divisão e que um projeto ativo só parte do mês recebe proporcional aos dias.
3. Se a conferência apontar diferença, corrigir a causa e mostrar o antes e o depois. Se fechar, nada no código é alterado.
4. Registrar a demanda 03 como concluída na lista de demandas e no andamento.

## O que depende da Ana

- Atualizar o valor de **Operacional** com os gastos de plataformas, IA, softwares e insumos. Ao salvar, o novo valor vale a partir do mês escolhido e o rateio de todos os projetos se ajusta sozinho.
- Meses anteriores: outubro tem R$ 90.000,00 de Operacional (veio da conversão de uma despesa antiga), novembro R$ 0,00 e antes de outubro não há valor. Esses meses mostram rateio conforme esses números até que os valores reais sejam cadastrados.

## Fora do escopo

- Lista de itens por plataforma ou fornecedor.
- Qualquer mudança na regra de rateio.

## Detalhes técnicos

- Fonte: `finance_team_costs` (versionado por `valid_from`), dividido por `_finance_team_cost_share`; os consumidores leem `projects[]`.
- Conferência por `get_team_projects_finance` e pela tela `TeamCostsPanel` ("Conferência do rateio"), com a sessão do usuário.
- Sem migração.
