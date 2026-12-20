-- Phase C2: Editable Product Vault v1 (Single-Table Monotonic Catalog Revisions + Product Docs)

-- 1. Single-table catalog revision store (draft / published / archived)
CREATE TABLE IF NOT EXISTS public.catalog_revisions (
  version int PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  patch jsonb NOT NULL DEFAULT '{}'::jsonb,
  change_summary text NOT NULL DEFAULT '',
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_revisions_single_published
  ON public.catalog_revisions (status)
  WHERE status = 'published';

CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_revisions_single_draft
  ON public.catalog_revisions (status)
  WHERE status = 'draft';

CREATE INDEX IF NOT EXISTS idx_catalog_revisions_status_version
  ON public.catalog_revisions (status, version DESC);

ALTER TABLE public.catalog_revisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS catalog_revisions_select ON public.catalog_revisions;
CREATE POLICY catalog_revisions_select ON public.catalog_revisions
  FOR SELECT TO authenticated
  USING (status = 'published' OR public.is_sysadmin());

DROP POLICY IF EXISTS catalog_revisions_sysadmin_write ON public.catalog_revisions;
CREATE POLICY catalog_revisions_sysadmin_write ON public.catalog_revisions
  FOR ALL TO authenticated
  USING (public.is_sysadmin())
  WITH CHECK (public.is_sysadmin());

-- Seed baseline revision 0 (empty patch over compiled static catalog v2026.2)
INSERT INTO public.catalog_revisions (version, status, patch, change_summary)
VALUES (0, 'published', '{}'::jsonb, 'Baseline catalog v2026.2')
ON CONFLICT (version) DO NOTHING;

-- 2. Editable Product Vault documentation for AI & team reference
CREATE TABLE IF NOT EXISTS public.product_vault_docs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series text NOT NULL CHECK (series IN ('Capri', 'Amalfi')),
  topic text NOT NULL CHECK (char_length(topic) BETWEEN 1 AND 80),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  content_md text NOT NULL DEFAULT '',
  specs_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series, topic)
);

CREATE INDEX IF NOT EXISTS idx_product_vault_docs_series
  ON public.product_vault_docs (series, topic);

ALTER TABLE public.product_vault_docs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS product_vault_docs_select ON public.product_vault_docs;
CREATE POLICY product_vault_docs_select ON public.product_vault_docs
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS product_vault_docs_sysadmin_write ON public.product_vault_docs;
CREATE POLICY product_vault_docs_sysadmin_write ON public.product_vault_docs
  FOR ALL TO authenticated
  USING (public.is_sysadmin())
  WITH CHECK (public.is_sysadmin());

-- Seed initial Capri & Amalfi technical documentation
INSERT INTO public.product_vault_docs (series, topic, title, content_md, specs_json)
VALUES
  (
    'Capri',
    'overview',
    'Capri 3.0 — Architectural Sliding Patio Door',
    'Capri 3.0 is CCWD''s flagship architectural vinyl sliding patio door engineered for Canadian climates. Available in 2-panel, 3-panel, and 4-panel (bi-parting) configurations across 5 7/8" and 7 7/8" frame depths, standard and custom sizes (custom height up to 96").',
    '{"panels":["2","3","4"],"frameDepths":[5.875,7.875],"maxCustomHeightIn":96,"rsoWidthAddIn":1.25,"rsoHeightAddIn":0.75}'::jsonb
  ),
  (
    'Capri',
    'glazing-and-options',
    'Capri 3.0 — Glazing, Packages & Hardware',
    'Standard glazing is Double Glazed Tempered Clear / 272 Low-E, with optional Low-E 180, Low-E 366, i89, Triple Glazed packages, and 6mm Laminated glass. Supports DaVinci package, Tutto Nero package, shared Grills (Muntin, Georgian, Slimline, SDL), Mini Blinds, Retractable Screens, Transoms, and Sidelites.',
    '{"defaultGlazing":"Double Glazed Clear / 272 (Tempered)","packages":["DaVinci","Tutto Nero"],"grills":["muntin","georgian","slimline","sdl"],"retractableScreenRule":"Full width on 2/3-panel; 2 operable center panels (width/2) on 4-panel; excludes transoms/sidelites"}'::jsonb
  ),
  (
    'Amalfi',
    'overview',
    'Amalfi 1.0 — High-Performance Thermal Sliding Door',
    'Amalfi 1.0 delivers enhanced thermal efficiency and larger architectural custom sizes (custom heights up to 120"). Available in 2-panel, 3-panel, and 4-panel (bi-parting) configurations across 5 7/8" and 7 7/8" frame depths with wood/vinyl jamb extensions and full brickmold support.',
    '{"panels":["2","3","4"],"frameDepths":[5.875,7.875],"maxCustomHeightIn":120,"rsoWidthAddIn":1.25,"rsoHeightAddIn":0.75}'::jsonb
  ),
  (
    'Amalfi',
    'glazing-and-options',
    'Amalfi 1.0 — Glazing, Packages & Hardware',
    'Standard glazing is Double Glazed Tempered Clear / 272 Low-E, with optional Low-E 180, Low-E 366, i89, Triple Glazed, 6mm Laminated, and Preserve protective film ($2.50/sq ft). Supports Tutto Nero package, Multipoint lockset, Grills (Muntin, Georgian, Slimline, SDL), Mini Blinds, Retractable Screens, Transoms, and Sidelites.',
    '{"defaultGlazing":"Double Glazed Clear / 272 (Tempered)","packages":["Tutto Nero"],"locksets":["multipoint"],"grills":["muntin","georgian","slimline","sdl"],"preserveRatePerSqft":2.5}'::jsonb
  )
ON CONFLICT (series, topic) DO NOTHING;
