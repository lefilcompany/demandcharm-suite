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
  -- MCP-25: as listas de demandas perguntam o atraso das linhas da página; as demandas sem prazo fictício respondem "em dia".
  union all
  select d.id, null, null, 0, null, false, false from public.demands d
  where d.board_id = p_board_id and not d.archived and not exists (select 1 from public.mcp17_facts f where f.id = d.id)
$$;
create table public.demand_due_date_changes (
  id uuid primary key, demand_id uuid, previous_due_date timestamptz, new_due_date timestamptz, reason text, created_at timestamptz
);

-- MCP-25: as listas de demandas leem o responsável junto com a demanda; a API de dados só junta tabelas ligadas por chave, como no SoMA+.
create table public.demand_assignees (id uuid primary key default gen_random_uuid(), demand_id uuid not null references public.demands(id) on delete cascade, user_id uuid not null, assigned_at timestamptz default now(), is_primary boolean not null default false);
