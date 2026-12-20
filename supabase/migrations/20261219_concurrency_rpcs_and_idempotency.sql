-- Concurrency hardening:
-- 1. Monotonic `version` column + DB-clock `updated_at` / `config.activeSeries` sync triggers on `public.quotes`
-- 2. Server-side `quote_idempotency_keys` cache table for `PUT /api/quotes/:id` `Idempotency-Key` replay
-- 3. Transactional `publish_vault_draft` and `rollback_vault_to_version` RPCs (zero publish/rollback gap)

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION public.tg_quotes_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.created_at := COALESCE(NEW.created_at, clock_timestamp());
  NEW.updated_at := clock_timestamp();
  NEW.version := COALESCE(NEW.version, 1);
  IF NEW.series IS NOT NULL THEN
    NEW.config := jsonb_set(COALESCE(NEW.config, '{}'::jsonb), '{activeSeries}', to_jsonb(NEW.series), true);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_quotes_before_insert ON public.quotes;
CREATE TRIGGER trg_quotes_before_insert
  BEFORE INSERT ON public.quotes
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_quotes_before_insert();

CREATE OR REPLACE FUNCTION public.tg_quotes_before_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF OLD.updated_at IS NOT NULL AND v_now <= OLD.updated_at THEN
    v_now := OLD.updated_at + interval '1 microsecond';
  END IF;
  NEW.updated_at := v_now;
  NEW.version := COALESCE(OLD.version, 1) + 1;
  IF NEW.series IS NOT NULL THEN
    NEW.config := jsonb_set(COALESCE(NEW.config, '{}'::jsonb), '{activeSeries}', to_jsonb(NEW.series), true);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_quotes_before_update ON public.quotes;
CREATE TRIGGER trg_quotes_before_update
  BEFORE UPDATE ON public.quotes
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_quotes_before_update();

-- Keep catalog_revisions.updated_at on Postgres clock on update
CREATE OR REPLACE FUNCTION public.tg_catalog_revisions_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF OLD.updated_at IS NOT NULL AND v_now <= OLD.updated_at THEN
    v_now := OLD.updated_at + interval '1 microsecond';
  END IF;
  NEW.updated_at := v_now;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_catalog_revisions_before_update ON public.catalog_revisions;
CREATE TRIGGER trg_catalog_revisions_before_update
  BEFORE UPDATE ON public.catalog_revisions
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_catalog_revisions_touch_updated_at();

-- Server-side idempotency cache for PUT /api/quotes/:id retries
CREATE TABLE IF NOT EXISTS public.quote_idempotency_keys (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  request_hash text NOT NULL,
  response_status integer NOT NULL DEFAULT 200,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  PRIMARY KEY (user_id, quote_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_quote_idempotency_keys_expires_at
  ON public.quote_idempotency_keys (expires_at);

ALTER TABLE public.quote_idempotency_keys ENABLE ROW LEVEL SECURITY;

-- Atomic publish of the current Product Vault draft (archives previous published + inserts next monotonic version + deletes draft)
CREATE OR REPLACE FUNCTION public.publish_vault_draft(
  p_actor_id uuid,
  p_change_summary text DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL
)
RETURNS SETOF public.catalog_revisions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_draft public.catalog_revisions%ROWTYPE;
  v_next_version integer;
  v_summary text;
  v_inserted public.catalog_revisions%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('catalog_revisions_publish'));

  SELECT * INTO v_draft
  FROM public.catalog_revisions
  WHERE status = 'draft'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No saved draft found to publish.'
      USING ERRCODE = 'P0002', DETAIL = 'NO_DRAFT';
  END IF;

  IF p_expected_updated_at IS NOT NULL
     AND date_trunc('milliseconds', v_draft.updated_at) <> date_trunc('milliseconds', p_expected_updated_at) THEN
    RAISE EXCEPTION 'Draft changed in another session before publish. Reload to review latest changes.'
      USING ERRCODE = '40001', DETAIL = 'DRAFT_CONFLICT';
  END IF;

  SELECT COALESCE(MAX(version), 0) + 1
  INTO v_next_version
  FROM public.catalog_revisions
  WHERE version >= 0;

  v_summary := COALESCE(
    NULLIF(btrim(p_change_summary), ''),
    NULLIF(btrim(v_draft.change_summary), ''),
    'Published revision v' || v_next_version
  );

  UPDATE public.catalog_revisions
  SET status = 'archived'
  WHERE status = 'published';

  INSERT INTO public.catalog_revisions (
    version, status, patch, change_summary, updated_by, created_at, updated_at
  )
  VALUES (
    v_next_version, 'published', v_draft.patch, v_summary, p_actor_id, now(), now()
  )
  RETURNING * INTO v_inserted;

  DELETE FROM public.catalog_revisions
  WHERE status = 'draft';

  RETURN NEXT v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_vault_draft(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_vault_draft(uuid, text, timestamptz) TO service_role;

-- Atomic rollback of the Product Vault to a historical revision (always mints strictly greater monotonic version)
CREATE OR REPLACE FUNCTION public.rollback_vault_to_version(
  p_actor_id uuid,
  p_target_version integer,
  p_change_summary text DEFAULT NULL
)
RETURNS SETOF public.catalog_revisions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target public.catalog_revisions%ROWTYPE;
  v_next_version integer;
  v_summary text;
  v_inserted public.catalog_revisions%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('catalog_revisions_publish'));

  SELECT * INTO v_target
  FROM public.catalog_revisions
  WHERE version = p_target_version
    AND status IN ('published', 'archived');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Revision v% not found.', p_target_version
      USING ERRCODE = 'P0002', DETAIL = 'TARGET_NOT_FOUND';
  END IF;

  SELECT COALESCE(MAX(version), 0) + 1
  INTO v_next_version
  FROM public.catalog_revisions
  WHERE version >= 0;

  v_summary := COALESCE(
    NULLIF(btrim(p_change_summary), ''),
    'Rolled back to v' || p_target_version || ' (minted v' || v_next_version || ')'
  );

  UPDATE public.catalog_revisions
  SET status = 'archived'
  WHERE status = 'published';

  INSERT INTO public.catalog_revisions (
    version, status, patch, change_summary, updated_by, created_at, updated_at
  )
  VALUES (
    v_next_version, 'published', v_target.patch, v_summary, p_actor_id, now(), now()
  )
  RETURNING * INTO v_inserted;

  RETURN NEXT v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.rollback_vault_to_version(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rollback_vault_to_version(uuid, integer, text) TO service_role;
