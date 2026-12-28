-- MCP-17 — apoio do banco local de teste. Não é migração e nunca é aplicado no SoMA+.
-- Substituto local de board_demand_facts: mesma assinatura e mesmas colunas lidas pelas listas de prazo,
-- servindo linhas fictícias. A regra real foi conferida na MCP-06; aqui só a continuação da leitura é exercitada.
create table public.mcp17_facts (
  id uuid primary key, board_id uuid, stage_name text, due_on date, days_overdue int, due_in_days int,
  is_overdue_now boolean, is_delivered boolean
);
create function public.board_demand_facts(p_board_id uuid, p_tz text)
returns table (id uuid, stage_name text, due_on date, days_overdue int, due_in_days int, is_overdue_now boolean, is_delivered boolean)
language sql stable as $$
  select f.id, f.stage_name, f.due_on, f.days_overdue, f.due_in_days, f.is_overdue_now, f.is_delivered
  from public.mcp17_facts f where f.board_id = p_board_id
$$;
create table public.demand_due_date_changes (
  id uuid primary key, demand_id uuid, previous_due_date timestamptz, new_due_date timestamptz, reason text, created_at timestamptz
);
