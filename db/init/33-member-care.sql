-- Support content is private to this platform license, never part of an outlet export.
CREATE TABLE IF NOT EXISTS public.platform_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id uuid NOT NULL REFERENCES public.platform_owner_whitelist(id),
  subject text NOT NULL CHECK (length(subject) BETWEEN 4 AND 100),
  category text NOT NULL CHECK (category IN ('Kasir','Stok','Pembayaran','Langganan','Lainnya')),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','answered','closed')),
  version integer NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 51),
  messages jsonb NOT NULL CHECK (jsonb_typeof(messages)='array' AND jsonb_array_length(messages) BETWEEN 1 AND 50),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tickets_owner ON public.platform_tickets(license_id,updated_at DESC,id);
CREATE INDEX IF NOT EXISTS tickets_inbox ON public.platform_tickets(state,updated_at DESC,id);
CREATE INDEX IF NOT EXISTS paid_referrals ON public.platform_invoices((pricing_snapshot->>'referrer'),license_id)
  WHERE status='paid' AND closed_by='midtrans:production' AND pricing_snapshot->>'referrer' IS NOT NULL;
CREATE INDEX IF NOT EXISTS closed_shift_variances ON public.cashier_shifts(business_id,closed_at,outlet_id)
  WHERE status='closed' AND cash_variance<>0;
ALTER TABLE public.platform_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_tickets FROM PUBLIC;
DO $$
BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_platform') THEN
   DROP POLICY IF EXISTS ticket_scope ON public.platform_tickets;
   CREATE POLICY ticket_scope ON public.platform_tickets TO lumapos_platform
     USING (current_setting('app.ticket_scope',true) IN ('admin',license_id::text));
   GRANT SELECT,INSERT,UPDATE(state,version,messages,updated_at) ON public.platform_tickets TO lumapos_platform;
 END IF;
END $$;
