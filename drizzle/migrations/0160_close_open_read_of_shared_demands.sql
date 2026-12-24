-- A página pública de demanda lê pela Edge `shared-demand` (valida o token com service role).
-- Estas policies liberavam a leitura de toda demanda com token ativo a qualquer pessoa, sem o token.
DROP POLICY IF EXISTS "Anonymous can view shared demands" ON public.demands;
DROP POLICY IF EXISTS "Anonymous can view assignees for shared demands" ON public.demand_assignees;
DROP POLICY IF EXISTS "Anonymous can view attachments for shared demands" ON public.demand_attachments;
DROP POLICY IF EXISTS "Anonymous can view general interactions for shared demands" ON public.demand_interactions;
DROP POLICY IF EXISTS "Authenticated can view general interactions for shared demands" ON public.demand_interactions;
DROP POLICY IF EXISTS "Anonymous can view services for shared demands" ON public.services;
-- A parte de notas desta policy já existe em "Anonymous can view profiles for shared notes".
DROP POLICY IF EXISTS "Anonymous can view profiles for shared demands" ON public.profiles;