CREATE TABLE public.app_user_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  connector_id text NOT NULL,
  connection_key_ciphertext text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, connector_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_user_connections TO service_role;
ALTER TABLE public.app_user_connections ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.board_github_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL UNIQUE REFERENCES public.boards(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  repo_id bigint NOT NULL UNIQUE,
  repo_full_name text NOT NULL,
  repo_html_url text,
  connected_by uuid NOT NULL,
  open_status_id uuid REFERENCES public.demand_statuses(id) ON DELETE SET NULL,
  hook_id bigint,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','needs_reconnect')),
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_github_links_team_id_idx ON public.board_github_links (team_id);
CREATE INDEX board_github_links_connected_by_idx ON public.board_github_links (connected_by);
CREATE INDEX board_github_links_open_status_id_idx ON public.board_github_links (open_status_id);
GRANT SELECT ON public.board_github_links TO authenticated;
GRANT ALL ON public.board_github_links TO service_role;
ALTER TABLE public.board_github_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Board members read github link" ON public.board_github_links
  FOR SELECT TO authenticated
  USING (public.is_board_member((select auth.uid()), board_id) OR public.is_team_admin((select auth.uid()), team_id));

CREATE TABLE public.board_github_link_secrets (
  link_id uuid PRIMARY KEY REFERENCES public.board_github_links(id) ON DELETE CASCADE,
  webhook_secret_ciphertext text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.board_github_link_secrets TO service_role;
ALTER TABLE public.board_github_link_secrets ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.github_webhook_deliveries (
  delivery_id text PRIMARY KEY,
  link_id uuid REFERENCES public.board_github_links(id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX github_webhook_deliveries_link_id_idx ON public.github_webhook_deliveries (link_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.github_webhook_deliveries TO service_role;
ALTER TABLE public.github_webhook_deliveries ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.demand_github_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demand_id uuid UNIQUE REFERENCES public.demands(id) ON DELETE CASCADE,
  link_id uuid REFERENCES public.board_github_links(id) ON DELETE SET NULL,
  board_id uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  repo_id bigint NOT NULL,
  repo_full_name text NOT NULL,
  issue_id bigint NOT NULL,
  issue_number integer NOT NULL,
  issue_title text,
  issue_state text NOT NULL CHECK (issue_state IN ('open','closed','removed')),
  html_url text,
  removed_at timestamptz,
  pending_reason text,
  synced_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (link_id, issue_id)
);
CREATE INDEX demand_github_issues_board_id_idx ON public.demand_github_issues (board_id);
CREATE INDEX demand_github_issues_team_id_idx ON public.demand_github_issues (team_id);
GRANT SELECT ON public.demand_github_issues TO authenticated;
GRANT ALL ON public.demand_github_issues TO service_role;
ALTER TABLE public.demand_github_issues ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read github issue of visible demand" ON public.demand_github_issues
  FOR SELECT TO authenticated
  USING (
    (demand_id IS NOT NULL AND public.can_access_demand((select auth.uid()), demand_id))
    OR public.has_board_role((select auth.uid()), board_id, 'admin'::public.team_role)
    OR public.is_team_admin((select auth.uid()), team_id)
  );

-- Importação em massa não dispara uma notificação por issue.
CREATE OR REPLACE FUNCTION public.notify_demand_created()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE board_admin RECORD; demand_title TEXT; creator_name TEXT;
BEGIN
  IF coalesce(current_setting('soma.quiet_demand_create', true), '') = 'on' THEN RETURN NEW; END IF;
  demand_title := NEW.title;
  SELECT full_name INTO creator_name FROM profiles WHERE id = NEW.created_by;
  FOR board_admin IN SELECT user_id FROM board_members WHERE board_id = NEW.board_id AND role = 'admin' AND user_id != NEW.created_by LOOP
    INSERT INTO notifications (user_id, title, message, type, link) VALUES (board_admin.user_id, 'Nova demanda criada', creator_name || ' criou a demanda "' || demand_title || '"', 'info', '/demands/' || NEW.id);
  END LOOP;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.apply_github_issue(
  _link_id uuid, _issue_id bigint, _issue_number integer, _title text, _body text,
  _state text, _html_url text, _quiet boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  l public.board_github_links;
  r public.demand_github_issues;
  d public.demands;
  v_title text;
  v_entry uuid;
  v_delivered uuid;
  v_reason text;
  v_result text := 'unchanged';
  v_demand_id uuid;
  v_board_limit integer;
  v_count integer;
BEGIN
  IF _state NOT IN ('open','closed','removed') THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
  SELECT * INTO l FROM public.board_github_links WHERE id = _link_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','no_link'); END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(_link_id::text || ':' || _issue_id::text, 0));
  SELECT * INTO r FROM public.demand_github_issues WHERE link_id = _link_id AND issue_id = _issue_id;
  v_title := left(coalesce(nullif(btrim(_title), ''), 'Issue #' || _issue_number), 300);

  -- Issue removida ou transferida: demanda vai para a Lixeira.
  IF _state = 'removed' THEN
    IF r.id IS NULL THEN RETURN jsonb_build_object('result','ignored'); END IF;
    IF r.demand_id IS NULL THEN
      DELETE FROM public.demand_github_issues WHERE id = r.id;
      RETURN jsonb_build_object('result','removed');
    END IF;
    IF r.removed_at IS NULL THEN
      UPDATE public.demand_time_entries
        SET ended_at = now(), duration_seconds = greatest(0, extract(epoch FROM (now() - started_at))::integer)
        WHERE demand_id = r.demand_id AND ended_at IS NULL;
      UPDATE public.demands SET archived = true, archived_at = now() WHERE id = r.demand_id AND NOT archived;
      UPDATE public.demand_github_issues
        SET removed_at = now(), issue_state = 'removed', pending_reason = NULL, synced_at = now()
        WHERE id = r.id;
    END IF;
    UPDATE public.board_github_links SET last_synced_at = now() WHERE id = l.id;
    RETURN jsonb_build_object('result','removed','demand_id', r.demand_id);
  END IF;

  IF r.removed_at IS NOT NULL THEN RETURN jsonb_build_object('result','ignored'); END IF;

  v_entry := coalesce(
    (SELECT bs.status_id FROM public.board_statuses bs WHERE bs.board_id = l.board_id AND bs.status_id = l.open_status_id AND bs.is_active),
    public.board_entry_status_id(l.board_id));

  -- Ainda sem demanda: cria (ou tenta de novo o que ficou pendente).
  IF r.id IS NULL OR r.demand_id IS NULL THEN
    IF _state = 'closed' THEN
      IF r.id IS NOT NULL THEN DELETE FROM public.demand_github_issues WHERE id = r.id; END IF;
      RETURN jsonb_build_object('result','ignored');
    END IF;

    SELECT monthly_demand_limit INTO v_board_limit FROM public.boards WHERE id = l.board_id;
    IF NOT public.can_create_demand(l.team_id) THEN
      v_reason := 'plan_limit';
    ELSIF coalesce(v_board_limit, 0) > 0 THEN
      SELECT count(*) INTO v_count FROM public.demands
        WHERE board_id = l.board_id AND NOT archived AND created_at >= date_trunc('month', now());
      IF v_count >= v_board_limit THEN v_reason := 'board_limit'; END IF;
    END IF;

    IF v_reason IS NULL THEN
      BEGIN
        IF _quiet THEN PERFORM set_config('soma.quiet_demand_create', 'on', true); END IF;
        INSERT INTO public.demands (title, description, team_id, board_id, status_id, created_by)
        VALUES (v_title, nullif(btrim(coalesce(_body, '')), ''), l.team_id, l.board_id, v_entry, l.connected_by)
        RETURNING id INTO v_demand_id;
        v_result := 'created';
      EXCEPTION WHEN OTHERS THEN
        v_demand_id := NULL;
        v_reason := CASE
          WHEN SQLERRM LIKE 'PLAN_LIMIT_DEMANDS%' THEN 'plan_limit'
          WHEN SQLERRM LIKE 'BOARD_FROZEN%' THEN 'board_frozen'
          ELSE 'error' END;
        IF v_reason = 'error' THEN
          UPDATE public.board_github_links SET last_error = left(SQLERRM, 500) WHERE id = l.id;
        END IF;
      END;
      PERFORM set_config('soma.quiet_demand_create', 'off', true);
    END IF;
    IF v_reason IS NOT NULL THEN v_result := 'pending'; END IF;

    IF r.id IS NULL THEN
      INSERT INTO public.demand_github_issues
        (demand_id, link_id, board_id, team_id, repo_id, repo_full_name, issue_id, issue_number, issue_title, issue_state, html_url, pending_reason)
      VALUES (v_demand_id, l.id, l.board_id, l.team_id, l.repo_id, l.repo_full_name, _issue_id, _issue_number, v_title, 'open', _html_url, v_reason);
    ELSE
      UPDATE public.demand_github_issues
        SET demand_id = v_demand_id, issue_title = v_title, issue_number = _issue_number, html_url = _html_url,
            pending_reason = v_reason, synced_at = now()
        WHERE id = r.id;
    END IF;
    UPDATE public.board_github_links SET last_synced_at = now() WHERE id = l.id;
    RETURN jsonb_build_object('result', v_result, 'demand_id', v_demand_id, 'pending_reason', v_reason);
  END IF;

  -- Demanda já existe: acompanha título e estado.
  SELECT * INTO d FROM public.demands WHERE id = r.demand_id FOR UPDATE;
  IF d.archived THEN
    UPDATE public.demand_github_issues
      SET issue_state = _state, issue_title = v_title, html_url = _html_url, pending_reason = NULL, synced_at = now()
      WHERE id = r.id;
    RETURN jsonb_build_object('result','in_trash','demand_id', d.id);
  END IF;

  IF r.issue_title IS DISTINCT FROM v_title AND d.title IS DISTINCT FROM v_title THEN
    UPDATE public.demands SET title = v_title WHERE id = d.id;
    v_result := 'updated';
  END IF;

  IF r.issue_state IS DISTINCT FROM _state OR r.pending_reason IS NOT NULL THEN
    SELECT bs.status_id INTO v_delivered
      FROM public.board_statuses bs JOIN public.demand_statuses ds ON ds.id = bs.status_id
      WHERE bs.board_id = l.board_id AND bs.is_active AND lower(btrim(ds.name)) = 'entregue' LIMIT 1;
    BEGIN
      IF _state = 'closed' THEN
        IF v_delivered IS NULL THEN
          v_reason := 'no_delivered_stage';
        ELSIF d.status_id IS DISTINCT FROM v_delivered THEN
          IF EXISTS (
            SELECT 1 FROM public.demands s JOIN public.demand_statuses ds ON ds.id = s.status_id
            WHERE s.parent_demand_id = d.id AND NOT s.archived AND lower(btrim(ds.name)) <> 'entregue'
          ) THEN
            v_reason := 'subdemands_open';
          ELSE
            UPDATE public.demand_time_entries
              SET ended_at = now(), duration_seconds = greatest(0, extract(epoch FROM (now() - started_at))::integer)
              WHERE demand_id = d.id AND ended_at IS NULL;
            UPDATE public.demands SET status_id = v_delivered, status_changed_by = l.connected_by WHERE id = d.id;
            v_result := 'delivered';
          END IF;
        END IF;
      ELSIF r.issue_state = 'closed' OR r.pending_reason IS NOT NULL THEN
        IF v_delivered IS NULL OR d.status_id = v_delivered THEN
          UPDATE public.demands SET status_id = v_entry, status_changed_by = l.connected_by WHERE id = d.id;
          v_result := 'reopened';
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_reason := CASE WHEN SQLERRM LIKE 'BOARD_FROZEN%' THEN 'board_frozen' ELSE 'error' END;
      IF v_reason = 'error' THEN
        UPDATE public.board_github_links SET last_error = left(SQLERRM, 500) WHERE id = l.id;
      END IF;
    END;
    IF v_reason IS NOT NULL THEN v_result := 'pending'; END IF;
  END IF;

  UPDATE public.demand_github_issues
    SET issue_state = _state, issue_title = v_title, issue_number = _issue_number, html_url = _html_url,
        pending_reason = v_reason, synced_at = now()
    WHERE id = r.id;
  UPDATE public.board_github_links SET last_synced_at = now() WHERE id = l.id;
  RETURN jsonb_build_object('result', v_result, 'demand_id', d.id, 'pending_reason', v_reason);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.apply_github_issue(uuid, bigint, integer, text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_github_issue(uuid, bigint, integer, text, text, text, text, boolean) TO service_role;