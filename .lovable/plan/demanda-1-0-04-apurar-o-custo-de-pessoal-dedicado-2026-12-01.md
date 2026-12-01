# Demanda 1.0-04 — Apurar o custo de pessoal dedicado

Modelo escolhido pela gestão: **dedicação integral**.

## Como funciona hoje
Quem está em um só projeto ativo no mês já entra com 100% do custo nele e aparece como "dedicado" na DRE. Mas isso é deduzido, não declarado: se a pessoa entrar em um segundo projeto, deixa de ser dedicada sem que ninguém tenha decidido isso, e não há base de custo registrada.

## O que muda
1. **Marcar como exclusivo** — em Acesso do projeto, cada integrante ganha a opção **Exclusivo deste projeto**, com data de início e uma observação curta (base: ex. "contrato CLT 40h, alocação integral aprovada em 11/2026"). Só quem gerencia o acesso do projeto pode marcar.
2. **Uma pessoa, um projeto exclusivo** — a mesma pessoa não pode ser exclusiva de dois projetos ao mesmo tempo; a tela avisa e recusa.
3. **Custo sem duplicar** — no mês em que a pessoa é exclusiva, 100% do custo mensal dela vai para esse projeto e ela sai da divisão dos demais projetos (mesmo que continue como integrante lá, entra com R$ 0 e aparece como "exclusiva de outro projeto"). O custo nunca é contado também como compartilhado ou tecnologia.
4. **DRE** — a linha **Pessoal dedicado** passa a somar só quem está marcado como exclusivo; os demais vão para **Pessoal compartilhado**, mesmo estando em um projeto só.
5. **Base documentada** — no quadro Integrantes do projeto, quem é exclusivo mostra o selo **Exclusivo**, o custo mensal usado, a vigência e a observação; o relatório exportado ganha a coluna "Dedicação".
6. Meses fechados não mudam (continuam vindo do fechamento).

## Verificação
- Teste: pessoa com custo de R$ 8.000 exclusiva do projeto A e também integrante do B → A recebe R$ 8.000 em Pessoal dedicado, B recebe R$ 0, total da equipe continua R$ 8.000.
- Teste: tentativa de marcar a mesma pessoa exclusiva em dois projetos é recusada.
- Na tela, num projeto da LIMA TESTES: marcar, conferir DRE e Integrantes, desmarcar.

## Detalhes técnicos
- Migração aditiva em `project_members`: `is_exclusive boolean default false`, `exclusive_from date`, `exclusive_note text`. Trigger recusa (`EXCLUSIVE_CONFLICT`) uma segunda linha exclusiva ativa para o mesmo user/time. Escrita via RPC `set_project_member_exclusive` (mesma checagem de `set_project_staff`), com auditoria em `finance_audit_log`.
- `_finance_project_staffing`: se a pessoa tem projeto exclusivo ativo no mês (`exclusive_from <= fim do mês`), share = 1 nesse projeto e 0 nos demais; senão divisão igual atual. Nova coluna `dedicated boolean` no retorno.
- `_finance_project_month_live`: `team_cost_dedicated`/`people_dedicated` passam a usar `dedicated` em vez de `share = 1`.
- `get_project_hours_costs`: devolve `dedicated`, `exclusive_from`, `exclusive_note`.
- Pura `src/lib/finance/staffing.ts` (`staffShares`) espelhando a regra, com testes dos dois casos acima.
- UI: `FolderShareDialog.tsx` (opção exclusivo + observação), `ProjectHoursCosts.tsx` (selo e base), CSV.
- Regra em `src/lib/finance/AGENTS.md` substituindo a de "dedicado = share 1".
