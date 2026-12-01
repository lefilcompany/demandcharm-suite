# 1.0-07 — Custos diretos adicionais por projeto

## O que existe hoje
- Os custos diretos ficam guardados por quadro, com categoria em texto livre. A DRE só reconhece "Tecnologia" e "Terceiros"; todo o resto cai em "Outros".
- Não existe tela para lançar custo direto de um projeto: o Painel só permite lançar custos compartilhados (rateio).

## O que muda para o usuário
1. Na tela financeira do projeto, nova seção **Custos diretos** com o botão **Novo custo**:
   - Categoria: Tecnologia, Terceiros, Viagens, Eventos, Materiais ou Outros.
   - Em Tecnologia, um tipo: APIs, Infraestrutura, Licenças ou Outro.
   - Valor (R$), competência (mês), descrição obrigatória e projeto (já preenchido).
   - Lista do período com filtro por categoria, total por categoria, editar e excluir (bloqueado em mês fechado).
2. DRE do projeto ganha uma linha por categoria (Tecnologia, Terceiros, Viagens, Eventos, Materiais, Outros custos diretos). Ao clicar numa linha, abre a lista dos lançamentos de origem daquele mês/período.
3. Sem duplicar pessoal:
   - Não há categoria de pessoal ou horas: o trabalho da equipe interna (inclusive horas de desenvolvimento) entra só pelo custo hora/homem.
   - Tecnologia aceita apenas ferramentas e serviços (APIs, infraestrutura, licenças); o formulário avisa que desenvolvimento feito pela equipe já está no pessoal.
   - Terceiros é só para fornecedores externos; o formulário pede o nome do fornecedor.
4. Quem pode lançar: quem tem a permissão de gerenciar custos do projeto; leitor e analista só visualizam.

## Critérios de aceite
- Cada lançamento aparece na linha da sua categoria na DRE, e a soma das linhas bate com o total de custos diretos.
- Cada linha da DRE abre os lançamentos que a compõem.
- Custos de pessoas continuam vindo só do hora/homem; nenhum lançamento direto altera o custo de pessoal.
- Lançamentos antigos com categoria livre são classificados: "tecnologia" → Tecnologia, "terceiros" → Terceiros, demais → Outros.
- Meses fechados não podem receber, alterar ou excluir lançamentos.

## Detalhes técnicos
- Migração aditiva em `finance_expenses`: `project_id uuid` (nullable, índice), `direct_category text` (tecnologia|terceiros|viagens|eventos|materiais|outros), `tech_kind text` (apis|infraestrutura|licencas|outro, só para tecnologia), `supplier text` (obrigatório para terceiros). Regras por trigger de validação; backfill de `direct_category` a partir de `category` nos custos diretos existentes. `category` antiga recebe COMMENT de deprecated.
- Projeto é o destino: lançamentos com `project_id` contam só naquele projeto; sem `project_id`, continua valendo o quadro (mesma regra das receitas) — nunca os dois. `board_id` recebe um quadro do projeto apenas para manter as permissões e o guarda de mês fechado.
- `_finance_project_month_live` / quebra da DRE passam a devolver um valor por categoria; `computeDre` em `dre.ts` ganha as novas linhas, com fallback para meses fechados antigos (tudo em Outros). Testes: soma das linhas = total direto; legado mapeado; pessoal inalterado.
- RPC `get_project_direct_costs(project, from, to)` (SECURITY INVOKER) para a lista e o detalhe das linhas da DRE.
- UI: `ProjectDirectCosts.tsx` (lista + formulário em sheet com `CurrencyInput`), link a partir das linhas em `ProjectFinanceSummary.tsx`; query keys com user id.
- AGENTS.md de finance: regra de categorias fixas e destino por projeto.

## Fora do escopo
- Categorias personalizadas pela equipe.
- Anexar nota fiscal ao lançamento.
- Rateio de custo direto entre vários projetos (continua pelo rateio compartilhado).
