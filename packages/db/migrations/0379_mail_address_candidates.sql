-- Only whole addresses are candidates: a long text that merely contains "@" is no address, and
-- one index entry cannot hold it, so the record could not be saved at all.
CREATE OR REPLACE FUNCTION mail_record_address_candidates(fields jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT ARRAY(SELECT DISTINCT lower(btrim(value)) FROM jsonb_each_text(fields)
    WHERE value LIKE '%@%' AND octet_length(btrim(value)) <= 320)
$$;

REINDEX INDEX mail_records_address_idx;
