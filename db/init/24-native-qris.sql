-- Optional. No existing QR image or payment account is changed.
CREATE TABLE IF NOT EXISTS public.native_qris (
  outlet_id uuid PRIMARY KEY,
  business_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES public.financial_accounts(id) ON DELETE CASCADE,
  payload text NOT NULL CHECK(length(payload) BETWEEN 40 AND 512),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(business_id,outlet_id) REFERENCES public.outlets(business_id,id) ON DELETE CASCADE
);
ALTER TABLE public.native_qris ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS native_read ON public.native_qris;
CREATE POLICY native_read ON public.native_qris FOR SELECT USING (
  public.outlet_in_scope(business_id,outlet_id) AND
  public.get_staff_role(business_id) IN ('owner','outlet_manager','cashier')
);
DROP POLICY IF EXISTS native_owner ON public.native_qris;
CREATE POLICY native_owner ON public.native_qris FOR ALL
USING (public.get_staff_role(business_id)='owner')
WITH CHECK (
  public.get_staff_role(business_id)='owner' AND EXISTS (
    SELECT FROM public.financial_accounts f WHERE f.id=native_qris.account_id
      AND f.business_id=native_qris.business_id AND f.outlet_id=native_qris.outlet_id
      AND f.is_active AND f.account_type='qris_settlement' AND f.coa_code='1104'
  )
);
DO $grant$
BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_app') THEN
   GRANT SELECT,INSERT,UPDATE,DELETE ON public.native_qris TO lumapos_app;
 END IF;
END $grant$;
