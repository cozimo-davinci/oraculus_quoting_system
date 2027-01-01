-- Support multiple live quote cards & mixed PDF snapshots in a single Team Chat message
ALTER TABLE public.chat_messages
  ADD COLUMN IF NOT EXISTS quote_shares_meta jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Backfill existing single-quote live card messages into quote_shares_meta
UPDATE public.chat_messages
SET quote_shares_meta = jsonb_build_array(
  jsonb_build_object(
    'quoteId', quote_id::text,
    'shareId', CASE WHEN quote_share_id IS NOT NULL THEN quote_share_id::text ELSE NULL END
  )
)
WHERE quote_id IS NOT NULL
  AND (quote_shares_meta IS NULL OR jsonb_array_length(quote_shares_meta) = 0);
