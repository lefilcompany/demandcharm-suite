CREATE TABLE public.platform_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  key_prefix text NOT NULL,
  permissions jsonb NOT NULL DEFAULT '{"teams.read": true, "projects.read": true}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  last_used_at timestamptz,
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.profiles(id)
);
CREATE INDEX platform_api_keys_created_by_idx ON public.platform_api_keys (created_by);
CREATE INDEX platform_api_keys_revoked_by_idx ON public.platform_api_keys (revoked_by);

CREATE TABLE public.platform_api_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id uuid NOT NULL REFERENCES public.platform_api_keys(id) ON DELETE CASCADE,
  method text NOT NULL,
  path text NOT NULL,
  status_code integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_api_logs_key_created_idx ON public.platform_api_logs (api_key_id, created_at DESC);

ALTER TABLE public.platform_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_api_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.platform_api_keys, public.platform_api_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.platform_api_keys, public.platform_api_logs TO authenticated;
GRANT ALL ON public.platform_api_keys, public.platform_api_logs TO service_role;

CREATE POLICY "System admins read platform keys" ON public.platform_api_keys
  FOR SELECT TO authenticated
  USING ((select public.has_role((select auth.uid()), 'admin'::app_role)));
CREATE POLICY "System admins read platform logs" ON public.platform_api_logs
  FOR SELECT TO authenticated
  USING ((select public.has_role((select auth.uid()), 'admin'::app_role)));

CREATE FUNCTION public.create_platform_api_key(_name text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions' AS $$
DECLARE _uid uuid := (select auth.uid()); _key text; _clean text := nullif(trim(coalesce(_name, '')), '');
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::app_role) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _clean IS NULL OR length(_clean) > 80 THEN RAISE EXCEPTION 'INVALID_NAME'; END IF;
  _key := 'sk_int_' || encode(extensions.gen_random_bytes(24), 'hex');
  INSERT INTO platform_api_keys (name, key_hash, key_prefix, created_by)
  VALUES (_clean, encode(extensions.digest(_key, 'sha256'), 'hex'), left(_key, 12), _uid);
  RETURN _key;
END $$;

CREATE FUNCTION public.revoke_platform_api_key(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _uid uuid := (select auth.uid());
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::app_role) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  UPDATE platform_api_keys SET is_active = false, revoked_at = now(), revoked_by = _uid
   WHERE id = _id AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.create_platform_api_key(text), public.revoke_platform_api_key(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_platform_api_key(text), public.revoke_platform_api_key(uuid) TO authenticated, service_role;

CREATE FUNCTION public.integration_v1_teams_page(_cursor_created_at timestamptz, _cursor_id uuid, _updated_since timestamptz, _limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _lim int := least(greatest(coalesce(_limit, 100), 1), 200); _rows jsonb; _n int; _last jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at, r.id), '[]'::jsonb), count(*) INTO _rows, _n FROM (
    SELECT t.id, t.name, t.active, t.created_at, t.updated_at
      FROM teams t
     WHERE (_cursor_id IS NULL OR (t.created_at, t.id) > (_cursor_created_at, _cursor_id))
       AND (_updated_since IS NULL OR t.updated_at >= _updated_since)
     ORDER BY t.created_at, t.id LIMIT _lim + 1) r;
  IF _n > _lim THEN
    _rows := _rows - _lim;
    _last := _rows -> (_lim - 1);
  END IF;
  RETURN jsonb_build_object('data', _rows,
    'next', CASE WHEN _last IS NULL THEN NULL ELSE jsonb_build_object('created_at', _last->>'created_at', 'id', _last->>'id') END);
END $$;

CREATE FUNCTION public.integration_v1_projects_page(_team_id uuid, _cursor_created_at timestamptz, _cursor_id uuid, _updated_since timestamptz, _limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _lim int := least(greatest(coalesce(_limit, 100), 1), 200); _rows jsonb; _n int; _last jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at, r.id), '[]'::jsonb), count(*) INTO _rows, _n FROM (
    SELECT p.id, p.team_id, p.name, (p.status = 'active') AS active, p.status, p.created_at, p.updated_at
      FROM projects p
     WHERE (_team_id IS NULL OR p.team_id = _team_id)
       AND (_cursor_id IS NULL OR (p.created_at, p.id) > (_cursor_created_at, _cursor_id))
       AND (_updated_since IS NULL OR p.updated_at >= _updated_since)
     ORDER BY p.created_at, p.id LIMIT _lim + 1) r;
  IF _n > _lim THEN
    _rows := _rows - _lim;
    _last := _rows -> (_lim - 1);
  END IF;
  RETURN jsonb_build_object('data', _rows,
    'next', CASE WHEN _last IS NULL THEN NULL ELSE jsonb_build_object('created_at', _last->>'created_at', 'id', _last->>'id') END);
END $$;

REVOKE ALL ON FUNCTION public.integration_v1_teams_page(timestamptz, uuid, timestamptz, integer),
  public.integration_v1_projects_page(uuid, timestamptz, uuid, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.integration_v1_teams_page(timestamptz, uuid, timestamptz, integer),
  public.integration_v1_projects_page(uuid, timestamptz, uuid, timestamptz, integer) TO service_role;