-- Oraculus Performance Optimization Migration
-- 1. Strip dead legacy base64 `doorImage` blobs (~22 MB across quotes) and duplicated `config.options`
-- 2. Add compact trigger-maintained `preview_options` & `series_list` columns on `public.quotes`
--    so Dashboard `GET /api/quotes` never selects or transfers full `options` / `config` JSONB
-- 3. Add single-round-trip `service_role`-only `get_vault_bootstrap()` RPC for Product Vault

-- ── 1. Compact preview extractor functions (IMMUTABLE) ────────────────────────
CREATE OR REPLACE FUNCTION public.extract_door_visual_config(p_cfg jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN '{}'::jsonb
    ELSE jsonb_strip_nulls(jsonb_build_object(
      'activeSeries', p_cfg->'activeSeries',
      'panels', p_cfg->'panels',
      'operation', p_cfg->'operation',
      'isCustom', p_cfg->'isCustom',
      'standardW', p_cfg->'standardW',
      'standardH', p_cfg->'standardH',
      'customW', p_cfg->'customW',
      'customH', p_cfg->'customH',
      'doorQuantity', p_cfg->'doorQuantity',
      'exteriorColor', p_cfg->'exteriorColor',
      'interiorColor', p_cfg->'interiorColor',
      'tuttonero', p_cfg->'tuttonero',
      'miniBlinds', p_cfg->'miniBlinds',
      'selectedGlazing', p_cfg->'selectedGlazing',
      'grillStyle', p_cfg->'grillStyle',
      'grillCols', p_cfg->'grillCols',
      'grillRows', p_cfg->'grillRows',
      'transomSize', p_cfg->'transomSize',
      'transomHeightInches', p_cfg->'transomHeightInches',
      'transomSpan', p_cfg->'transomSpan',
      'transomShape', p_cfg->'transomShape',
      'transomPrivacy', p_cfg->'transomPrivacy',
      'transomSplit', p_cfg->'transomSplit',
      'transomLegHeight', p_cfg->'transomLegHeight',
      'transomLegMode', p_cfg->'transomLegMode',
      'transomLegInches', p_cfg->'transomLegInches',
      'sideliteQuantity', p_cfg->'sideliteQuantity',
      'sidelitePosition', p_cfg->'sidelitePosition',
      'sideliteSize', p_cfg->'sideliteSize',
      'sideliteWidthInches', p_cfg->'sideliteWidthInches',
      'sideliteGlass', p_cfg->'sideliteGlass'
    ))
  END;
$$;

CREATE OR REPLACE FUNCTION public.build_quote_preview_options(
  p_series text,
  p_options jsonb,
  p_config jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_result jsonb := '[]'::jsonb;
  v_item jsonb;
  v_cfg jsonb;
  v_idx int := 0;
  v_fallback_series text := CASE WHEN p_series = 'Amalfi' THEN 'Amalfi' ELSE 'Capri' END;
BEGIN
  IF p_options IS NOT NULL AND jsonb_typeof(p_options) = 'array' AND jsonb_array_length(p_options) > 0 THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_options) LIMIT 4 LOOP
      v_idx := v_idx + 1;
      v_cfg := COALESCE(
        CASE WHEN jsonb_typeof(v_item->'config') = 'object' THEN v_item->'config' END,
        CASE WHEN jsonb_typeof(v_item->'data') = 'object' THEN v_item->'data' END,
        '{}'::jsonb
      );
      v_result := v_result || jsonb_build_array(
        jsonb_strip_nulls(jsonb_build_object(
          'tabId', COALESCE(v_item->>'tabId', v_item->>'id', 'opt-' || v_idx::text),
          'tabName', COALESCE(v_item->>'tabName', v_item->>'name', 'Option ' || v_idx::text),
          'productType', v_item->'productType',
          'imageUrl', v_item->'imageUrl',
          'config', public.extract_door_visual_config(v_cfg)
        ))
      );
    END LOOP;
    RETURN v_result;
  END IF;

  IF p_config IS NOT NULL AND jsonb_typeof(p_config) = 'object' AND (
    p_config ? 'panels' OR p_config ? 'standardW' OR p_config ? 'customW'
  ) THEN
    RETURN jsonb_build_array(
      jsonb_build_object(
        'tabId', 'opt-1',
        'tabName', 'Option 1',
        'config', public.extract_door_visual_config(p_config)
      )
    );
  END IF;

  RETURN jsonb_build_array(
    jsonb_build_object(
      'tabId', 'opt-1',
      'tabName', 'Option 1',
      'config', jsonb_build_object('activeSeries', v_fallback_series)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.build_quote_series_list(
  p_series text,
  p_options jsonb,
  p_config jsonb
)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_list text[] := '{}'::text[];
  v_item jsonb;
  v_s text;
  v_fallback text := CASE WHEN p_series = 'Amalfi' THEN 'Amalfi' ELSE 'Capri' END;
BEGIN
  IF p_options IS NOT NULL AND jsonb_typeof(p_options) = 'array' AND jsonb_array_length(p_options) > 0 THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_options) LOOP
      v_s := COALESCE(
        NULLIF(v_item->'config'->>'activeSeries', ''),
        NULLIF(v_item->'data'->>'activeSeries', ''),
        v_fallback
      );
      IF NOT (v_s = ANY(v_list)) THEN
        v_list := array_append(v_list, v_s);
      END IF;
    END LOOP;
  ELSIF p_config IS NOT NULL AND jsonb_typeof(p_config) = 'object' AND NULLIF(p_config->>'activeSeries', '') IS NOT NULL THEN
    v_list := ARRAY[p_config->>'activeSeries'];
  END IF;

  IF array_length(v_list, 1) IS NULL THEN
    RETURN ARRAY[v_fallback];
  END IF;
  RETURN v_list;
END;
$$;

-- ── 2. Add compact preview columns + automatic sync trigger on public.quotes ──
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS preview_options jsonb,
  ADD COLUMN IF NOT EXISTS series_list text[];

CREATE OR REPLACE FUNCTION public.trg_quotes_sync_preview_fn()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.preview_options := public.build_quote_preview_options(NEW.series, NEW.options, NEW.config);
  NEW.series_list := public.build_quote_series_list(NEW.series, NEW.options, NEW.config);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_quotes_sync_preview ON public.quotes;
CREATE TRIGGER trg_quotes_sync_preview
  BEFORE INSERT OR UPDATE OF series, options, config ON public.quotes
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_quotes_sync_preview_fn();

-- ── 3. Strip dead legacy base64 `doorImage` blobs & duplicated `config.options` ──
-- Also populates `preview_options` and `series_list` for all existing quotes.
UPDATE public.quotes
SET
  options = CASE
    WHEN options IS NOT NULL AND jsonb_typeof(options) = 'array' THEN (
      SELECT COALESCE(
        jsonb_agg(
          CASE
            WHEN jsonb_typeof(elem) = 'object' THEN
              (elem - 'doorImage')
              || CASE
                WHEN jsonb_typeof(elem->'config') = 'object' AND (elem->'config') ? 'doorImage'
                THEN jsonb_build_object('config', (elem->'config') - 'doorImage')
                ELSE '{}'::jsonb
              END
            ELSE elem
          END
        ),
        '[]'::jsonb
      )
      FROM jsonb_array_elements(options) AS elem
    )
    ELSE options
  END,
  config = CASE
    WHEN config IS NOT NULL AND jsonb_typeof(config) = 'object' THEN
      CASE
        WHEN options IS NOT NULL AND jsonb_typeof(options) = 'array' AND jsonb_array_length(options) > 0
        THEN (config - 'doorImage' - 'options')
        ELSE (config - 'doorImage')
      END
    ELSE config
  END,
  preview_options = public.build_quote_preview_options(series, options, config),
  series_list = public.build_quote_series_list(series, options, config);

-- ── 4. Single-round-trip Product Vault bootstrap RPC (service_role only) ──────
CREATE OR REPLACE FUNCTION public.get_vault_bootstrap()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'published', (
      SELECT to_jsonb(r)
      FROM public.catalog_revisions r
      WHERE r.status = 'published'
      ORDER BY r.version DESC
      LIMIT 1
    ),
    'draft', (
      SELECT to_jsonb(r)
      FROM public.catalog_revisions r
      WHERE r.status = 'draft'
      LIMIT 1
    ),
    'revisions', COALESCE((
      SELECT jsonb_agg(to_jsonb(r) ORDER BY r.version DESC)
      FROM (
        SELECT *
        FROM public.catalog_revisions
        WHERE status IN ('published', 'archived')
        ORDER BY version DESC
        LIMIT 50
      ) r
    ), '[]'::jsonb),
    'docs', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', d.id,
          'series', d.series,
          'topic', d.topic,
          'title', d.title,
          'content_md', d.content_md,
          'specs_json', d.specs_json,
          'updated_by', d.updated_by,
          'updated_at', d.updated_at
        )
        ORDER BY d.series ASC, d.topic ASC
      )
      FROM public.product_vault_docs d
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_vault_bootstrap() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_vault_bootstrap() TO service_role;
