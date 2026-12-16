# Pró-bono como projeto de investimento, sem faturamento

## Objetivo

Projetos pró-bono não exigirão faturamento. Seu resultado será calculado como investimento, usando **custo das pessoas alocadas + custos diretos**, e continuarão aparecendo em todas as visões financeiras como projetos, com receita zerada e margem não aplicável.

Os 24 lançamentos simbólicos do **COMUNIDADE PORTO DIGITAL**, que totalizam **R$ 2,00**, serão preservados, mas não entrarão em nenhum número enquanto o projeto estiver marcado como pró-bono.

## Regras que passam a valer

- Enquanto `is_pro_bono` estiver ativo, receita bruta, impostos e custos variáveis calculados sobre receita ficam em zero, mesmo existindo contratos ou parcelas guardados.
- O custo real continua composto por pessoal alocado e custos diretos de tecnologia, terceiros, viagens, eventos, materiais e outros.
- O resultado permanece negativo quando houver investimento, mas a identificação será **Investimento (pró-bono)**, sem margem, meta ou alerta de faturamento ausente.
- O rateio real de custos gerais continua fora do pró-bono. O **rateio aplicável** permanece apenas como informação separada na aba Pró-bono, sem alterar os projetos comerciais ou a DRE real.
- Nenhum contrato, parcela ou fechamento será apagado ou reescrito. Se o projeto deixar de ser pró-bono, os lançamentos guardados voltam a seguir as regras comerciais.

## Telas e sumários

- Na gestão financeira de um projeto pró-bono, ocultar **Faturamento**, **Meta** e **Previsto × Realizado**. Manter Resultado, Custos diretos, Horas e custos e as demais informações pertinentes.
- Explicar no Resultado que o valor representa investimento formado por pessoal e custos diretos, sem receita comercial e sem margem.
- Manter o projeto listado em **Sumário**, **Por projeto**, **Por performance**, **Por cliente** e **Pró-bono**, sempre com receita zero e seus custos incluídos uma única vez.
- No **Previsto × Realizado da equipe**, manter horas e custos do pró-bono, mas não mostrar suas parcelas nem pedir receita realizada; o lado comercial de receita fica zerado.
- Ajustar textos comerciais dos cartões de projeto, como “para onde vai o faturamento” e “custos passaram o faturamento”, para linguagem de investimento quando forem pró-bono.
- Garantir que DRE, exportações, consulta por quadro e API financeira usem a mesma regra, sem o faturamento simbólico reaparecer como receita “fora dos projetos”.

## Detalhes técnicos

- Aplicar a supressão de receita na fonte central projeto×mês (`_finance_project_month_live` e na leitura de meses fechados de `_finance_project_month`), preservando os dados armazenados.
- Revisar também `_finance_overview_all`, `get_team_revenue_summary_range` e `get_team_plan_vs_actual`, incluindo o caminho de receitas antigas ligadas por quadro, para que nenhuma consulta paralela volte a contar os valores.
- Reutilizar `useProjectProBono` no painel do projeto para filtrar as seções sem mudar a navegação dos projetos comerciais.
- Manter `proBonoRollup` como fonte do investimento da aba Pró-bono: pessoal + diretos + rateio aplicável apenas informativo.
- Registrar a decisão nas regras do módulo financeiro e na memória do projeto.

## Validação

- Testes de cálculo: pró-bono com receita armazenada deve apresentar receita, impostos e variáveis zerados; pessoal e custos diretos permanecem inalterados; margem fica não aplicável.
- Testes de apresentação: pró-bono não recebe alerta de contrato ausente nem textos de faturamento; projetos comerciais continuam inalterados.
- Conferir que a soma de Por performance e Por cliente continua reconciliando com o Sumário e que o investimento pró-bono não duplica custos.
- Testar o fluxo em um projeto de teste com pessoas, custo direto e parcela simbólica, inclusive virada de pró-bono para comercial e vice-versa.
- Validar na LeFil Company que o COMUNIDADE PORTO DIGITAL continua listado, seus R$ 2,00 não aparecem em nenhum sumário e as 24 parcelas continuam guardadas.
- Rodar a suíte financeira e o teste E2E antes de concluir.
