-- Opt-in tariff. Amounts and percentages are integers.
CREATE TABLE IF NOT EXISTS public.platform_pricing (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 settings jsonb NOT NULL DEFAULT '{"daily":0,"min":1,"max":365,"monthly":0,"quarterly":0,"annual":0,"vouchers":[]}',
 revision integer NOT NULL DEFAULT 1,
 changed_by text, changed_at timestamptz
);
INSERT INTO public.platform_pricing DEFAULT VALUES ON CONFLICT DO NOTHING;
ALTER TABLE public.platform_owner_whitelist ADD COLUMN IF NOT EXISTS daily_override integer
 CHECK(daily_override BETWEEN 0 AND 2000000);
ALTER TABLE public.platform_invoices
 DROP CONSTRAINT IF EXISTS platform_invoices_days_check,
 ADD COLUMN IF NOT EXISTS pricing_snapshot jsonb;
ALTER TABLE public.platform_invoices ADD CONSTRAINT platform_invoices_days_check CHECK(days BETWEEN 1 AND 3650);

CREATE TABLE IF NOT EXISTS public.platform_snap (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 invoice_id uuid NOT NULL REFERENCES public.platform_invoices(id),
 mode text NOT NULL CHECK(mode IN ('sandbox','production')),
 merchant text NOT NULL,
 state text NOT NULL DEFAULT 'creating' CHECK(state IN ('creating','pending','paid','closed','review')),
 redirect_url text,
 provider_ref text UNIQUE,
 review_note text, reviewed_by text, reviewed_at timestamptz,
 started_at timestamptz NOT NULL DEFAULT now(),
 checked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_snap_active ON public.platform_snap(invoice_id)
 WHERE state IN ('creating','pending','paid');
CREATE INDEX IF NOT EXISTS platform_snap_queue ON public.platform_snap(checked_at NULLS FIRST)
 WHERE state IN ('creating','pending');

ALTER TABLE public.platform_pricing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_snap ENABLE ROW LEVEL SECURITY;
DO $roles$
BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_platform') THEN
   DROP POLICY IF EXISTS pricing_admin ON public.platform_pricing;
   CREATE POLICY pricing_admin ON public.platform_pricing TO lumapos_platform USING(true) WITH CHECK(true);
   DROP POLICY IF EXISTS snap_admin ON public.platform_snap;
   CREATE POLICY snap_admin ON public.platform_snap TO lumapos_platform USING(true) WITH CHECK(true);
   GRANT SELECT, UPDATE(settings,revision,changed_at,changed_by) ON public.platform_pricing TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE(state,redirect_url,provider_ref,checked_at,review_note,reviewed_by,reviewed_at) ON public.platform_snap TO lumapos_platform;
 END IF;
END $roles$;
