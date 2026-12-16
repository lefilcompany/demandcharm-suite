# Painel financeiro alinhado aos projetos

## Objetivo
Garantir que o painel da equipe, inclusive os caminhos auxiliares por quadro, use as mesmas regras já corrigidas nos quadros individuais, sem alterar lançamentos nem permissões.

## Ajustes
- Manter o Sumário, Por projeto, Por performance, Por cliente, Pró-bono e Previsto × Realizado sobre a mesma consulta projeto×mês; acrescentar teste de reconciliação do período.
- Fazer a consulta antiga de faturamento de um mês reutilizar a consulta por período, eliminando a divergência de pró-bono e de alíquota.
- Na visão por quadro, usar sempre o imposto da equipe vigente no mês, separar despesas diretas de compartilhadas e impedir rateio real em pró-bono.
- Zerar rateio legado de pró-bono também no cálculo individual e preservar meses fechados: a marcação atual de pró-bono não poderá reescrever um snapshot.
- Corrigir a explicação de “pessoas alocadas”: solicitantes internos entram; externos do cliente e prestadores ficam fora.
- Manter sem alteração a divisão igual do pessoal compartilhado, o rateio por dias ativos, os valores fora dos projetos e os dados já cadastrados.

## Verificação
- Rodar os testes financeiros e incluir o exemplo pró-bono de R$ 5.000 de pessoal, sem receita, no consolidado.
- Conferir com a conta de Kélven janeiro–dezembro de 2026: soma dos projetos, valores fora dos projetos, impostos e faturamento geral.
- Abrir o Sumário e a visão filtrada por quadro, sem criar, editar ou fechar dados reais; informar explicitamente se um cenário sem dados na LeFil não puder ser exercitado.

## Detalhes técnicos
- Uma migração atualizará somente funções de leitura/cálculo existentes; nenhuma tabela ou política de acesso será criada ou alterada.
- As mudanças de interface ficam em `ExecutiveSummary.tsx` e no rótulo equivalente da visão por quadro.
