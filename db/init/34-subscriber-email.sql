-- SaaS mail only. A new opt-in rotates the token, invalidating old jobs and links.
CREATE TABLE IF NOT EXISTS public.platform_promo_preferences (
  license_id uuid PRIMARY KEY REFERENCES public.platform_owner_whitelist(id) ON DELETE CASCADE,
  recipient text NOT NULL,
  token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  opted_in_at timestamptz NOT NULL DEFAULT now(),
  opted_out_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.platform_campaigns (
  id uuid PRIMARY KEY,
  actor uuid NOT NULL,
  subject text NOT NULL CHECK (length(subject) BETWEEN 4 AND 100),
  message text NOT NULL CHECK (length(message) BETWEEN 10 AND 2000),
  audience text NOT NULL CHECK (audience IN ('active','soon')),
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.platform_email_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id uuid NOT NULL REFERENCES public.platform_owner_whitelist(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('welcome','renewed','promo')),
  event_id uuid NOT NULL,
  campaign_id uuid REFERENCES public.platform_campaigns(id),
  consent uuid,
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  retry_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','accepted','skipped','failed')),
  accepted_at timestamptz,
  UNIQUE (kind,event_id,license_id),
  CHECK ((kind='promo' AND campaign_id IS NOT NULL AND campaign_id=event_id AND consent IS NOT NULL)
      OR (kind<>'promo' AND campaign_id IS NULL AND consent IS NULL))
);
CREATE INDEX IF NOT EXISTS email_jobs_ready ON public.platform_email_jobs(retry_at,id) WHERE state IN ('pending','sending');
CREATE INDEX IF NOT EXISTS email_campaign_progress ON public.platform_email_jobs(campaign_id,state) WHERE campaign_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS email_campaign_recent ON public.platform_campaigns(created_at DESC);
CREATE INDEX IF NOT EXISTS email_jobs_owner ON public.platform_email_jobs(license_id);
ALTER TABLE public.platform_promo_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_email_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_promo_preferences,public.platform_campaigns,public.platform_email_jobs FROM PUBLIC;
DO $$
BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_platform') THEN
   DROP POLICY IF EXISTS mail_service ON public.platform_promo_preferences;
   CREATE POLICY mail_service ON public.platform_promo_preferences TO lumapos_platform USING (true) WITH CHECK (true);
   DROP POLICY IF EXISTS mail_service ON public.platform_campaigns;
   CREATE POLICY mail_service ON public.platform_campaigns TO lumapos_platform USING (true) WITH CHECK (true);
   DROP POLICY IF EXISTS mail_service ON public.platform_email_jobs;
   CREATE POLICY mail_service ON public.platform_email_jobs TO lumapos_platform USING (true) WITH CHECK (true);
   GRANT SELECT,INSERT,UPDATE(recipient,token,opted_in_at,opted_out_at) ON public.platform_promo_preferences TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE(cancelled_at) ON public.platform_campaigns TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE(state,retry_at,attempts,accepted_at) ON public.platform_email_jobs TO lumapos_platform;
 END IF;
END $$;
