# Custo de pessoal faltando nos projetos (o "rateio" que não aparece)

## O que encontrei

Comparei o MORADA PET com os demais projetos da LeFil Company, em dezembro/2026, usando a sua conta.

- O rateio dos custos gerais (fixos, operacionais e administrativos) está chegando igual a todos os projetos: R$ 2.511,71 em cada um.
- O que falta nos outros projetos é o **custo das pessoas** (linha "Pessoal compartilhado" do quadro de resultado).

Causa confirmada: o cálculo ignora toda pessoa cujo papel na equipe é "solicitante". Na LeFil, várias pessoas internas, com custo cadastrado e participando de projetos, estão com esse papel na equipe:

| Pessoa | Custo mensal | Projetos |
|---|---|---|
| Sthephanie Villarim | R$ 14.434,50 | 7 |
| Sinara Vasconcelos | R$ 9.581,96 | 6 |
| Samuel M. | R$ 6.514,11 | 5 |
| Vinicius Fernando | R$ 2.500,00 | 5 |

Efeito por projeto hoje:

| Projeto | Pessoas que contam | Custo de pessoal mostrado |
|---|---|---|
| MORADA PET | 4 de 6 | R$ 2.722,87 |
| CGEE - MONITOR NEWS | 0 de 3 | R$ 0,00 |
| CALENDÁRIO 2027 | 0 de 1 | R$ 0,00 |
| MAGALU, VARZEA - COMUNIDADE | 1 de 4 | R$ 666,67 |
| NETSHOES | 2 de 5 | parcial |

O MORADA PET parece correto porque 4 das 6 pessoas dele não são "solicitantes". Mas ele também está incompleto: a Sthephanie não entra no custo.

Essa regra é antiga, de quando "solicitante" significava cliente. Desde 15/12 quem define cliente é a marcação "externo do cliente", que já é respeitada.

## O que vou corrigir

1. O custo de pessoal passa a contar toda pessoa interna do projeto, qualquer que seja o papel dela na equipe. Externos do cliente continuam fora, como combinado em 15/12.
2. A divisão continua igual entre os projetos de cada pessoa (regra já aprovada). Nada muda em faturamento, rateio de custos gerais, acessos ou papéis.
3. Na aba "Horas e custos", o rateio de dezembro aparece como R$ 2.523,08, e no quadro de resultado como R$ 2.511,71 (este é o correto, proporcional aos dias ativos). Vou fazer as duas telas mostrarem o mesmo valor.
4. Conferir as demais telas que usam a mesma base (Sumário, Por projeto, Por performance, Por cliente, Pró-bono, resultado por cabeça, aviso "Sem pessoas alocadas") para que todas reflitam a correção.

## O que muda nos números (estimativa de dezembro)

- CGEE: pessoal de R$ 0,00 para cerca de R$ 3.399,81.
- MORADA PET: de R$ 2.722,87 para cerca de R$ 4.784,94 (entra a parte da Sthephanie).
- Os demais projetos sobem conforme as pessoas da tabela acima. Pró-bono Porto Digital também passa a mostrar o investimento completo.
- Nenhum mês está fechado, então não há número congelado afetado.

## Pontos que não vou alterar sem a sua confirmação

- **Rafaela Lopes** está marcada no financeiro como "externa do cliente" desde 11/2026, mas é interna, tem custo cadastrado (R$ 3.765,18) e está em 7 projetos. Por causa dessa marcação ela não conta em nenhum. Se for engano, me avise e eu corrijo a marcação.
- Os projetos foram criados em 15 e 16/12, então meses anteriores a dezembro mostram faturamento, mas sem pessoal e sem rateio. Isso vale para todos, inclusive o MORADA PET. Se os contratos retroativos devem receber custos, é uma regra nova a decidir.

## Verificação

- Teste automático: pessoa interna com papel "solicitante" conta no custo do projeto; externo do cliente não conta; soma das partes de cada pessoa igual ao custo dela.
- Com a sua conta: abrir CGEE, MAGALU, CALENDÁRIO e MORADA PET e conferir pessoal e rateio no quadro de resultado, em "Horas e custos" e nos sumários da equipe.

## Detalhes técnicos

- Nova migração (0117): recriar `_finance_project_staffing` removendo `tm.role <> 'requester'` do filtro de `team_members` (mantém `member_kind = 'internal'` e a exclusão por `finance_member_profiles.kind <> 'internal'`). O filtro `bm.role <> 'requester'` do caminho por quadros (projetos sem equipe própria) permanece, pois é papel de quadro.
- `get_project_hours_costs`: ler `fixa/operacional/administrativa` do item do projeto em `_finance_team_cost_share(...).projects[]`, em vez de recalcular, para bater com `_finance_project_month_live`.
- `_finance_allocated_people`, `get_shared_staff_reconciliation` e `get_team_projects_finance` derivam de `_finance_project_staffing` e acompanham a mudança; revisar `get_team_projects_setup` e `finance_people_gaps` por filtros equivalentes.
- Atualizar a regra em `src/lib/finance/AGENTS.md` ("internal, non-requester members" → interno por `member_kind`) e a memória "Pessoas no centro de custo".
