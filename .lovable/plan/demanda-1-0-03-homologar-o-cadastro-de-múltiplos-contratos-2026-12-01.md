# Demanda 1.0-03 — Homologar o cadastro de múltiplos contratos

## O que já existe (conferido no código)
- Cada contrato gera uma parcela por mês na tela de Faturamento do projeto (valor, início, duração em dias/meses/anos, descrição), agrupadas pelo mesmo identificador de contrato.
- Já dá para cadastrar vários contratos no mesmo projeto, inclusive ao mesmo tempo.
- Meses fechados já recusam qualquer mudança nas parcelas.

## O que falta para o critério de aceite
1. **Alteração autorizada (aditivo)** — hoje só dá para excluir o contrato inteiro, e se algum mês dele estiver fechado a exclusão falha. Novo botão **Alterar contrato**: o gestor informa novo valor e/ou nova duração e o mês a partir do qual vale. Os meses fechados ficam como estão; só os meses abertos a partir da data são refeitos, distribuindo o saldo (novo total − o que já ficou nos meses mantidos). Nada é somado duas vezes porque as parcelas antigas desses meses são substituídas, não acrescentadas.
2. **Contrato adicional** — ao criar, opção "Adicional a" um contrato existente (ex.: escopo extra). Ele soma por cima, com sua própria distribuição, e aparece agrupado sob o contrato principal.
3. **Previsto × realizado** — cada parcela passa a ter situação **Prevista** (padrão) ou **Realizada** (marcada pelo gestor, com data). Sem nota fiscal nesta fase. O resultado do projeto continua usando o valor contratado; a tela mostra lado a lado "Previsto no contrato" e "Realizado", e o tooltip da Receita bruta separa os dois.
4. **Exclusão segura** — excluir um contrato com meses fechados remove só os meses abertos e avisa quais ficaram protegidos.
5. **Histórico** — cada alteração fica registrada (quem, quando, valor/duração antes e depois, a partir de qual mês).

## Verificação
- Teste com dois contratos simultâneos (ex.: R$ 120.000 em 12 meses + R$ 30.000 em 3 meses) somando certo por mês e no total.
- Teste de aditivo com um mês fechado: o mês fechado não muda e o total final bate com o novo valor.
- Teste na tela: criar, alterar, marcar parcela como realizada e excluir num projeto da LIMA TESTES.

## Detalhes técnicos
- Migração aditiva em `finance_revenues`: `parent_contract_id uuid` (adicional), `status text default 'forecast'` check (`forecast`,`realized`), `realized_at date`. Nova tabela `finance_contract_changes` (contract_id, project, changed_by, effective_from, old/new total/duration/unit, created_at) com GRANTs + RLS pela mesma permissão de faturamento.
- RPC `finance_amend_contract(_contract_id, _total, _duration, _unit, _effective_from)` SECURITY INVOKER, numa transação: soma parcelas de meses fechados ou anteriores a `_effective_from`, apaga as abertas a partir da data, reinsere o saldo com a mesma regra de `splitContract` (portada para SQL, centavos no último mês), grava histórico. Rejeita se o saldo ficar negativo.
- RPC `finance_delete_contract` apaga só meses abertos e devolve os mantidos.
- `revenueContract.ts`: função pura `amendContract(installments, closedSet, newTotal, …)` espelhando a RPC, com testes em `revenueContract.test.ts` cobrindo os dois casos do critério.
- `ProjectRevenue.tsx`: botões Alterar / Adicional / marcar realizada; `ProjectFinanceSummary.tsx`: tooltip Previsto × Realizado.
- Regra em `src/lib/finance/AGENTS.md`.
