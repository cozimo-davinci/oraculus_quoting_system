-- Stage 2: Dalibor live progress tracking, confirm race fencing, plain save mode, and version-checked revert

ALTER TABLE public.ai_conversations
  ADD COLUMN IF NOT EXISTS progress jsonb NULL,
  ADD COLUMN IF NOT EXISTS last_heartbeat_at timestamptz NULL;

ALTER TABLE public.ai_pending_proposals
  ADD COLUMN IF NOT EXISTS confirmed_include_pricing boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS target_quote_version bigint NULL,
  ADD COLUMN IF NOT EXISTS pre_snapshot jsonb NULL,
  ADD COLUMN IF NOT EXISTS post_version bigint NULL,
  ADD COLUMN IF NOT EXISTS was_created boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reverted_at timestamptz NULL;

ALTER TABLE public.ai_pending_proposals
  DROP CONSTRAINT IF EXISTS ai_pending_proposals_confirmed_mode_check;

ALTER TABLE public.ai_pending_proposals
  ADD CONSTRAINT ai_pending_proposals_confirmed_mode_check
  CHECK (confirmed_mode IN ('save', 'link', 'pdf'));

ALTER TABLE public.ai_pending_proposals
  DROP CONSTRAINT IF EXISTS ai_pending_proposals_status_check;

ALTER TABLE public.ai_pending_proposals
  ADD CONSTRAINT ai_pending_proposals_status_check
  CHECK (status IN ('pending', 'confirming', 'confirmed', 'reverted', 'expired', 'cancelled'));
