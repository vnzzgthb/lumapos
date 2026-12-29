-- Public sign-up stays disabled on upgrade. No tenant role can read pending identities.
ALTER TABLE public.platform_pricing ADD COLUMN IF NOT EXISTS signup_open boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS public.platform_challenges (
 token text PRIMARY KEY, email text NOT NULL, otp text, failures integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz
);
CREATE INDEX IF NOT EXISTS challenge_email ON public.platform_challenges(email,created_at);
CREATE TABLE IF NOT EXISTS public.platform_signups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL, full_name text NOT NULL,
 shop text NOT NULL, phone text NOT NULL, password_hash text,
 quote jsonb NOT NULL, amount numeric(12,0) NOT NULL CHECK(amount>0),
 created_at timestamptz NOT NULL DEFAULT now(), active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS signup_unique ON public.platform_signups(email) WHERE active;
ALTER TABLE public.platform_snap
 ALTER COLUMN invoice_id DROP NOT NULL,
 ADD COLUMN IF NOT EXISTS signup_id uuid UNIQUE REFERENCES public.platform_signups(id),
 ADD COLUMN IF NOT EXISTS qris boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS qr_until timestamptz,
 ADD COLUMN IF NOT EXISTS notifications integer NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS notified_at timestamptz,
 ADD COLUMN IF NOT EXISTS charge_ref text;
ALTER TABLE public.platform_snap DROP CONSTRAINT IF EXISTS snap_subject;
ALTER TABLE public.platform_snap ADD CONSTRAINT snap_subject CHECK
 ((invoice_id IS NOT NULL OR signup_id IS NOT NULL) AND (signup_id IS NULL OR qris));
CREATE TABLE IF NOT EXISTS public.platform_mail (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), license_id uuid NOT NULL, due_at timestamptz NOT NULL,
 kind text NOT NULL CHECK(kind IN ('active','7','3','1')), retry_at timestamptz NOT NULL DEFAULT now(),
 sent_at timestamptz, UNIQUE(license_id,due_at,kind)
);
CREATE INDEX IF NOT EXISTS mail_queue ON public.platform_mail(retry_at) WHERE sent_at IS NULL;
ALTER TABLE public.platform_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_mail ENABLE ROW LEVEL SECURITY;

-- Only the platform service can provision a shop. All inputs come from the locked, paid registration.
CREATE OR REPLACE FUNCTION public.provision_signup(payment uuid) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; u uuid; b uuid; o uuid; w uuid; bill uuid; until_at timestamptz;
BEGIN
 SELECT g.*,s.mode,s.provider_ref INTO STRICT r FROM public.platform_signups g
 JOIN public.platform_snap s ON s.signup_id=g.id
 WHERE s.id=payment AND s.state='paid' AND s.invoice_id IS NULL AND s.provider_ref IS NOT NULL
 AND g.active AND g.password_hash IS NOT NULL FOR UPDATE OF s,g;
 until_at:=now()+(r.quote->>'days')::integer*interval '24 hours';
 INSERT INTO public.app_users(email,full_name,password_hash,is_email_verified,must_change_password)
 VALUES(r.email,r.full_name,r.password_hash,true,false) RETURNING id INTO u;
 INSERT INTO public.platform_owner_whitelist(user_id,email,business_label,contact_phone,
 max_outlets,max_staff,expires_at,plan_name,created_by_email)
 VALUES(u,r.email,r.shop,r.phone,1,3,until_at,'Harian','midtrans:'||r.mode) RETURNING id INTO w;
 INSERT INTO public.businesses(name,owner_user_id,store_code)
 VALUES(r.shop,u,upper(left(replace(gen_random_uuid()::text,'-',''),8))) RETURNING id INTO b;
 INSERT INTO public.outlets(business_id,name,code,tax_rate,enabled_modes)
 VALUES(b,'Cabang Utama','UTAMA',0,ARRAY['retail','fnb','wholesale','service']) RETURNING id INTO o;
 UPDATE public.staff_memberships SET outlet_id=o WHERE user_id=u AND business_id=b AND role='owner';
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing owner membership'; END IF;
 INSERT INTO public.financial_accounts(business_id,outlet_id,coa_code,name,account_type,mdr_rate_pct,
 mdr_min_amount,current_balance,card_gradient_variant) VALUES
 (b,o,'1101','Kas Laci','cash_drawer',0,0,0,'lavender_orchid'),
 (b,o,'1103','Rekening Bank','bank',0,0,0,'periwinkle_lavender'),
 (b,o,'1104','QRIS Toko','qris_settlement',0.30,500000,0,'lilac_pink');
 INSERT INTO public.platform_invoices(license_id,plan_name,amount,days,due_at,issued_by,status,
 closed_at,closed_by,payment_ref,renewed_until,pricing_snapshot)
 VALUES(w,'Harian',r.amount,(r.quote->>'days')::integer,now(),r.email,'paid',now(),
 'midtrans:'||r.mode,'QRIS:'||r.provider_ref,until_at,r.quote) RETURNING id INTO bill;
 UPDATE public.platform_snap SET invoice_id=bill WHERE id=payment;
 UPDATE public.platform_signups SET password_hash=NULL,active=false WHERE id=r.id;
 INSERT INTO public.platform_mail(license_id,due_at,kind) VALUES(w,until_at,'active');
 RETURN w;
END $$;
REVOKE ALL ON FUNCTION public.provision_signup(uuid) FROM PUBLIC;
DO $roles$ BEGIN
 IF to_regclass('public.platform_signups') IS NOT NULL AND EXISTS(SELECT FROM pg_roles WHERE rolname='lumapos_platform') THEN
   DROP POLICY IF EXISTS signup_admin ON public.platform_signups;
   CREATE POLICY signup_admin ON public.platform_signups TO lumapos_platform USING(true) WITH CHECK(true);
   DROP POLICY IF EXISTS challenge_admin ON public.platform_challenges;
   CREATE POLICY challenge_admin ON public.platform_challenges TO lumapos_platform USING(true) WITH CHECK(true);
   DROP POLICY IF EXISTS mail_admin ON public.platform_mail;
   CREATE POLICY mail_admin ON public.platform_mail TO lumapos_platform USING(true) WITH CHECK(true);
   GRANT SELECT,INSERT,UPDATE,DELETE ON public.platform_challenges TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE(active,password_hash,email,full_name,shop,phone) ON public.platform_signups TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE ON public.platform_mail TO lumapos_platform;
   GRANT UPDATE(signup_open) ON public.platform_pricing TO lumapos_platform;
   GRANT UPDATE(qr_until,charge_ref,notifications,notified_at) ON public.platform_snap TO lumapos_platform;
   GRANT EXECUTE ON FUNCTION public.provision_signup(uuid) TO lumapos_platform;
 END IF;
END $roles$;
