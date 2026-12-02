# 1.0-14 — Validar permissões e confidencialidade financeira

## Matriz homologada (a que já está cadastrada nos perfis do sistema)

```text
Ação                                   Sem acesso  Leitor  Analista  Ger. projetos  Gestor fin.
Ver Painel Financeiro / resultados         ✗         ✓        ✓          ✗              ✓
Ver composição de custos (sem pessoa)      ✗         ✗        ✓          ✗              ✓
Ver custo/remuneração por pessoa           ✗         ✗        ✗          ✗              ✓
Exportar relatórios financeiros            ✗         ✗        ✓          ✗              ✓
Lançar faturamento / despesas / rateio     ✗         ✗        ✗          ✗              ✓
Configurações gerais, presets, custos      ✗         ✗        ✗          ✗              ✓
Fechar mês / ajustes                       ✗         ✗        ✗          ✗              ✓
Ver e editar projetos (sem números)        ✗         ✓ ver    ✓ ver      ✓              ✓
```
Dono da equipe = Gestor financeiro por padrão; solicitantes e externos nunca têm financeiro.

## O que será feito
1. Auditoria do backend contra a matriz: cada tabela financeira, cada função chamável pelo app e a API externa. Hoje já confirmado: tabelas de custo por pessoa (vigências, taxas, custos congelados) só leem com "ver custo por pessoa"; funções internas de cálculo não podem ser chamadas pelo app.
2. Fechar o que a auditoria apontar. Pontos a confirmar primeiro:
   - Custo médio hora/homem da equipe e custo de pessoal de um projeto com **uma só pessoa** revelam a remuneração individual → só mostrar média quando houver 2+ pessoas, ou exigir "ver custo por pessoa".
   - Funções liberadas ao app sem checagem explícita de permissão financeira (demandas pendentes de atribuição, escopos de administração, conceder/revogar acesso, criar chave da API) → confirmar e adicionar a checagem onde faltar.
   - Exportações (CSV/PDF de cenários, pessoas, custos, relatórios) passam pelo mesmo bloqueio que a tela, nunca só pelo botão escondido.
   - Analista e leitor recebendo colunas de pessoa em respostas de resumo → remover os campos no servidor.
3. Interface só espelha o backend: botões de edição/exportação e abas ocultos conforme a matriz.
4. Testes com os cinco perfis, também fora da interface.

## Detalhes técnicos
- Nova suíte `e2e/finance_permissions.py` (Playwright + chamadas diretas ao Data API com o token de cada perfil): cria na LIMA TESTES cinco usuários de teste `E2E-PERM-*`, atribui cada perfil via RPC auditada, e para cada um testa:
  - SELECT direto em `finance_member_rate_versions`, `finance_member_rates`, `finance_employee_costs`, `finance_revenues`, `finance_expenses`, `finance_team_costs`, `finance_scenarios` (esperado: linhas ou vazio/negado conforme matriz);
  - INSERT/UPDATE/DELETE nas mesmas tabelas (esperado: negado exceto gestor);
  - RPCs `get_finance_people`, `get_project_hours_costs`, `get_shared_staff_reconciliation`, `finance_team_hourly_cost`, `export_finance_scenarios`, `finance_close_period`, `finance_amend_contract`, `set_project_pro_bono` (permitido/negado);
  - Edge `finance-api-v1` sem chave e com chave revogada → 401;
  - Interface: abas e botões visíveis por perfil.
  Ao final apaga tudo marcado `E2E-PERM-*` (prévia e produção compartilham o banco).
- Teste SQL de regressão das policies em `src/lib/finance/permissions.test.ts` espelhando a matriz (`financeMatrix.ts`, fonte única usada pela UI e pelos testes).
- Correções via migração: `REVOKE EXECUTE ... FROM authenticated` onde a função não deve ser pública; checagem `has_finance_permission(... 'finance.view_employee_costs')` nas RPCs que devolvem valor de pessoa; agregados com < 2 pessoas retornam null para quem não tem esse direito.
- Linter de segurança e scan rodados ao fim; resultado anexado ao relatório.
- Relatório de homologação (matriz × resultado de cada teste) salvo nos Arquivos.
- Regra registrada em `src/lib/finance/AGENTS.md`.
