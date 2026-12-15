ALTER TABLE public.finance_member_rate_versions
  ADD COLUMN IF NOT EXISTS employment_kind text,
  ADD COLUMN IF NOT EXISTS charges_detail jsonb,
  ADD COLUMN IF NOT EXISTS benefits_detail jsonb;

ALTER TABLE public.finance_member_rate_versions
  ADD CONSTRAINT finance_member_rate_versions_employment_kind_check
  CHECK (employment_kind IS NULL OR employment_kind IN ('clt', 'pj'));

ALTER TABLE public.finance_member_rate_versions
  ADD CONSTRAINT finance_member_rate_versions_pj_no_charges_check
  CHECK (employment_kind IS DISTINCT FROM 'pj' OR charges = 0);

COMMENT ON COLUMN public.finance_member_rate_versions.employment_kind IS 'clt | pj; NULL = vigência antiga sem tipo. PJ nunca tem encargos.';
COMMENT ON COLUMN public.finance_member_rate_versions.charges_detail IS 'Detalhe dos encargos CLT em R$ (thirteenth, vacation, fgts, fgts_provision, inss, inss_provision); a soma é a coluna charges.';
COMMENT ON COLUMN public.finance_member_rate_versions.benefits_detail IS 'Detalhe dos benefícios em R$ (transport, transport_discount, meal, health, other); a soma (desconto subtrai) é a coluna benefits.';