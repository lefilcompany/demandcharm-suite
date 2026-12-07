# 1.1-02 — Receita por cabeça

## Objetivo
Mostrar no Sumário do Painel Financeiro a receita por pessoa, usando a mesma base do Resultado por cabeça (pessoas internas alocadas em projetos ativos, cada uma contada uma vez, média mensal do período), com o denominador sempre visível.

## O que muda na tela
- Novo cartão **Receita por cabeça** ao lado de Resultado por cabeça, com:
  - valor por pessoa;
  - a conta explícita: "Receita R$ X ÷ N pessoas alocadas (média de M meses)";
  - período e metodologia no ícone de informação;
  - "Indisponível" quando a base for zero.
- Linha por performance (mesma base por performance já usada no resultado).
- Linha **Operação total** (equipe inteira), reconciliando com a receita do Sumário.
- Projetos sem performance aparecem em "Sem performance".

## Reconciliação
- Receita usada = a mesma receita exibida no Sumário para o período (definição em aberto: bruta ou líquida — ver pergunta).
- Receita por cabeça × base = receita do cartão (diferença só de arredondamento em centavos).
- Meses fechados usam a contagem congelada no fechamento.

## Detalhes técnicos
- Sem mudança no banco: reutiliza `get_team_allocated_people` e os números de `_finance_project_month` já carregados em `ExecutiveSummary.tsx`.
- `src/lib/finance/perHead.ts`: nova função pura `revenuePerHead(revenue, base)` (null quando base ≤ 0) e `reconcile(perHead, base)`.
- `perHead.test.ts`: testes — base zero = indisponível; pessoa compartilhada conta uma vez; valor × base reconcilia com a receita; base por performance.
- `ExecutiveSummary.tsx`: generalizar `PerHeadCard` para receber métrica (resultado/receita) e exibir o denominador.
- Registrar a regra em `src/lib/finance/AGENTS.md` e na memória do projeto.
