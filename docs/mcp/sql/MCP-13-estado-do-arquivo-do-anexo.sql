-- MCP-13 — exclusão de anexos recuperável.
-- PREPARADA, NÃO INSTALADA. Apenas acrescenta uma função e uma regra de leitura; não altera
-- tabelas, gatilhos, funções nem regras existentes.
--
-- 1) attachment_object_state: diz a quem ENVIOU o anexo se o arquivo ainda existe no armazenamento
--    e quantos outros registros (anexos ou anexos de solicitação) usam o mesmo caminho. Para
--    qualquer outra conta, ou anexo inexistente, devolve NULL. SECURITY DEFINER porque precisa ler
--    storage.objects e registros de outros quadros; não devolve caminho, nome nem conteúdo.
-- 2) Regra de leitura no armazenamento: quem enviou enxerga o próprio arquivo. Sem ela, a remoção
--    pela API do armazenamento não afeta nenhum arquivo e volta sem erro (conferido em 28/12/2026).
--    A regra restritiva dos solicitantes (requester_attachment_scope) continua valendo por cima.
--
-- Reversão:
--   DROP POLICY IF EXISTS "Uploaders read own demand attachments" ON storage.objects;
--   DROP FUNCTION IF EXISTS public.attachment_object_state(uuid);

CREATE OR REPLACE FUNCTION public.attachment_object_state(p_attachment_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT jsonb_build_object(
    'object_exists', EXISTS (
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'demand-attachments' AND o.name = a.file_path),
    'other_references',
      (SELECT count(*) FROM public.demand_attachments x WHERE x.file_path = a.file_path AND x.id <> a.id)
      + (SELECT count(*) FROM public.demand_request_attachments r WHERE r.file_path = a.file_path))
  FROM public.demand_attachments a
  WHERE a.id = p_attachment_id AND a.uploaded_by = (SELECT auth.uid())
$fn$;

REVOKE ALL ON FUNCTION public.attachment_object_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attachment_object_state(uuid) TO authenticated;

CREATE POLICY "Uploaders read own demand attachments" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'demand-attachments'
    AND (owner = (SELECT auth.uid()) OR (SELECT auth.uid())::text = (storage.foldername(name))[1])
  );
