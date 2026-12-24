ALTER TABLE public.finance_clients
  ADD COLUMN postal_code text,
  ADD COLUMN address_street text,
  ADD COLUMN address_number text,
  ADD COLUMN address_complement text,
  ADD COLUMN address_neighborhood text,
  ADD COLUMN address_city text,
  ADD COLUMN address_state text;

ALTER TABLE public.finance_clients ADD CONSTRAINT finance_clients_postal_code_check
  CHECK (postal_code IS NULL OR postal_code ~ '^[0-9]{8}$');
ALTER TABLE public.finance_clients ADD CONSTRAINT finance_clients_address_street_length
  CHECK (address_street IS NULL OR length(btrim(address_street)) BETWEEN 1 AND 160);
ALTER TABLE public.finance_clients ADD CONSTRAINT finance_clients_address_number_length
  CHECK (address_number IS NULL OR length(btrim(address_number)) BETWEEN 1 AND 20);
ALTER TABLE public.finance_clients ADD CONSTRAINT finance_clients_address_complement_length
  CHECK (address_complement IS NULL OR length(btrim(address_complement)) BETWEEN 1 AND 120);
ALTER TABLE public.finance_clients ADD CONSTRAINT finance_clients_address_neighborhood_length
  CHECK (address_neighborhood IS NULL OR length(btrim(address_neighborhood)) BETWEEN 1 AND 100);
ALTER TABLE public.finance_clients ADD CONSTRAINT finance_clients_address_city_length
  CHECK (address_city IS NULL OR length(btrim(address_city)) BETWEEN 1 AND 100);
ALTER TABLE public.finance_clients ADD CONSTRAINT finance_clients_address_state_check
  CHECK (address_state IS NULL OR address_state ~ '^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$');

COMMENT ON COLUMN public.finance_clients.postal_code IS 'Brazilian postal code (8 digits); existing finance client access policies apply.';
COMMENT ON COLUMN public.finance_clients.address_street IS 'Optional street/avenue; existing finance client access policies apply.';
COMMENT ON COLUMN public.finance_clients.address_number IS 'Optional address number; existing finance client access policies apply.';
COMMENT ON COLUMN public.finance_clients.address_complement IS 'Optional address complement; existing finance client access policies apply.';
COMMENT ON COLUMN public.finance_clients.address_neighborhood IS 'Optional neighborhood; existing finance client access policies apply.';
COMMENT ON COLUMN public.finance_clients.address_city IS 'Optional city; existing finance client access policies apply.';
COMMENT ON COLUMN public.finance_clients.address_state IS 'Optional two-letter Brazilian state code; existing finance client access policies apply.';