-- An account must explicitly opt in. Amounts are whole IDR, durations are 24-hour days.
ALTER TABLE public.platform_owner_whitelist
  ADD COLUMN IF NOT EXISTS billing_amount numeric(12,0) CHECK (billing_amount BETWEEN 1 AND 999999999999),
  ADD COLUMN IF NOT EXISTS billing_days integer CHECK (billing_days BETWEEN 7 AND 3650),
  ADD COLUMN IF NOT EXISTS billing_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.platform_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  license_id uuid NOT NULL REFERENCES public.platform_owner_whitelist(id) ON DELETE RESTRICT,
  plan_name text,
  amount numeric(12,0) NOT NULL CHECK (amount>0),
  days integer NOT NULL CHECK (days BETWEEN 7 AND 3650),
  issued_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz NOT NULL,
  issued_by text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void')),
  closed_at timestamptz,
  closed_by text,
  payment_ref text,
  void_reason text,
  renewed_until timestamptz,
  CHECK ((status='open') = (closed_at IS NULL)),
  CHECK ((status='open') = (closed_by IS NULL)),
  CHECK ((status='paid') = (payment_ref IS NOT NULL)),
  CHECK ((status='paid') = (renewed_until IS NOT NULL)),
  CHECK ((status='void') = (void_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_platform_invoice ON public.platform_invoices(license_id) WHERE status='open';
CREATE UNIQUE INDEX IF NOT EXISTS platform_payment_once ON public.platform_invoices(lower(payment_ref)) WHERE status='paid';
CREATE INDEX IF NOT EXISTS platform_invoice_history ON public.platform_invoices(license_id,number DESC);
CREATE INDEX IF NOT EXISTS platform_invoice_paid ON public.platform_invoices(closed_at) WHERE status='paid';
CREATE TABLE IF NOT EXISTS public.platform_billing_runs (
  source text PRIMARY KEY CHECK (source IN ('worker','admin')),
  completed_at timestamptz NOT NULL,
  created_count integer NOT NULL
);

ALTER TABLE public.platform_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_billing_runs ENABLE ROW LEVEL SECURITY;

-- Admin and hourly worker use the same transaction and lock order.
CREATE OR REPLACE FUNCTION public.issue_platform_invoices(actor text, target uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog,public,pg_temp AS $$
DECLARE n integer;
BEGIN
  IF target IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('lumapos:billing:27',0));
  END IF;
  WITH eligible AS (
    SELECT w.id,w.billing_amount,w.billing_days,w.plan_name,w.expires_at
    FROM public.platform_owner_whitelist w
    WHERE w.deleted_at IS NULL AND w.status='active' AND w.expires_at IS NOT NULL
      AND w.billing_enabled AND w.billing_amount>0 AND w.billing_days IS NOT NULL
      AND EXISTS (SELECT FROM public.businesses b WHERE b.owner_user_id=w.user_id)
      AND ((target IS NOT NULL AND w.id=target) OR
        (target IS NULL AND w.expires_at<=now()+least(7,w.billing_days-1)*interval '24 hours'))
      AND NOT EXISTS (SELECT FROM public.platform_invoices i WHERE i.license_id=w.id AND i.status='open')
    ORDER BY w.id FOR UPDATE OF w
  )
  INSERT INTO public.platform_invoices(license_id,amount,days,plan_name,due_at,issued_by)
    SELECT id,billing_amount,billing_days,plan_name,expires_at,actor FROM eligible
    ON CONFLICT (license_id) WHERE status='open' DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF target IS NULL THEN
    INSERT INTO public.platform_billing_runs VALUES (
      CASE WHEN actor='worker' THEN 'worker' ELSE 'admin' END,clock_timestamp(),n)
    ON CONFLICT (source) DO UPDATE SET completed_at=excluded.completed_at,created_count=excluded.created_count;
  END IF;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.issue_platform_invoices(text,uuid) FROM PUBLIC;

-- Changes made via the pre-existing license editor cannot leave a stale payable bill.
CREATE OR REPLACE FUNCTION public.close_stale_platform_invoice() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.status='suspended'
     OR NEW.plan_name IS DISTINCT FROM OLD.plan_name
     OR NEW.deleted_at IS NOT NULL OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    UPDATE public.platform_invoices SET status='void',closed_at=clock_timestamp(),
      closed_by='system',void_reason='Paket, status atau masa lisensi berubah'
      WHERE license_id=OLD.id AND status='open';
    IF NEW.expires_at IS NULL OR NEW.plan_name IS DISTINCT FROM OLD.plan_name
       OR NEW.deleted_at IS NOT NULL OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      NEW.billing_enabled := false;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS billing_license_change ON public.platform_owner_whitelist;
CREATE TRIGGER billing_license_change BEFORE UPDATE OF expires_at,status,deleted_at,user_id,plan_name
 ON public.platform_owner_whitelist FOR EACH ROW EXECUTE FUNCTION public.close_stale_platform_invoice();

-- Expose only the signed-in owner's own statements, without payment references or admin metadata.
CREATE OR REPLACE FUNCTION public.owner_subscription(biz uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('plan',w.plan_name,'expires_at',w.expires_at,
   'invoices',coalesce((SELECT jsonb_agg(item ORDER BY item.number DESC) FROM (
     SELECT i.number,i.plan_name,i.status,i.amount,i.days,i.due_at,i.issued_at,i.renewed_until,i.closed_at
     FROM public.platform_invoices i WHERE i.license_id=w.id AND i.status<>'void'
     ORDER BY i.number DESC LIMIT 12
   ) item),'[]'::jsonb))
 FROM public.businesses b JOIN public.platform_owner_whitelist w ON w.user_id=b.owner_user_id
 WHERE b.id=biz AND b.owner_user_id=public.current_app_user_id()
   AND w.status='active' AND w.deleted_at IS NULL AND (w.expires_at IS NULL OR w.expires_at>now())
$$;
REVOKE ALL ON FUNCTION public.owner_subscription(uuid) FROM PUBLIC;

DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_platform') THEN
    DROP POLICY IF EXISTS platform_bills ON public.platform_invoices;
    CREATE POLICY platform_bills ON public.platform_invoices TO lumapos_platform USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS platform_runs ON public.platform_billing_runs;
    CREATE POLICY platform_runs ON public.platform_billing_runs TO lumapos_platform USING (true) WITH CHECK (true);
    GRANT SELECT,INSERT ON public.platform_invoices TO lumapos_platform;
    GRANT UPDATE(status,closed_at,closed_by,payment_ref,void_reason,renewed_until) ON public.platform_invoices TO lumapos_platform;
    GRANT SELECT,INSERT,UPDATE ON public.platform_billing_runs TO lumapos_platform;
    GRANT EXECUTE ON FUNCTION public.issue_platform_invoices(text,uuid) TO lumapos_platform;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_app') THEN
    GRANT EXECUTE ON FUNCTION public.owner_subscription(uuid) TO lumapos_app;
  END IF;
END $grant$;
