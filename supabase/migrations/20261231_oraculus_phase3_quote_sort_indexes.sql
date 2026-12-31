-- Oraculus Phase 3: Composite B-Tree indexes for deterministic Dashboard sorting (Total & Updated Date)

CREATE INDEX IF NOT EXISTS idx_quotes_total_desc_id
  ON public.quotes (total DESC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS idx_quotes_updated_at_desc_id
  ON public.quotes (updated_at DESC, id DESC);
