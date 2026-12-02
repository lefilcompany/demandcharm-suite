DO $$ DECLARE s text; BEGIN
SELECT pg_get_functiondef('public.get_team_unattributed_summary'::regproc) INTO s;
IF position('SELECT count(*) INTO ownership FROM finance_project_snapshots s JOIN projects p ON p.id=s.project_id' in s)=0 THEN RAISE EXCEPTION 'UNEXPECTED_SUMMARY'; END IF;
s:=replace(s,'SELECT count(*) INTO ownership FROM finance_project_snapshots s JOIN projects p ON p.id=s.project_id
     WHERE s.period_id=period AND p.finance_enabled AND s.data->''board_ids'' @> jsonb_build_array(a.board_id::text);',
'SELECT count(*) INTO ownership FROM finance_project_snapshots s
     WHERE s.period_id=period AND s.data->''board_ids'' @> jsonb_build_array(a.board_id::text);
     IF ownership=1 AND NOT EXISTS (SELECT 1 FROM finance_project_snapshots s JOIN projects p ON p.id=s.project_id WHERE s.period_id=period AND p.finance_enabled AND s.data->''board_ids'' @> jsonb_build_array(a.board_id::text)) THEN ownership:=0; END IF;');
EXECUTE s;
END $$;