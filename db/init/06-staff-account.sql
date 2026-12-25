-- Keep app_users private. Create a new identity only together with its membership.
CREATE OR REPLACE FUNCTION public.create_outlet_staff(
  b uuid, o uuid, login text, display_name text, staff_kind public.staff_role,
  staff_pin text, discount numeric, salary numeric
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  new_user uuid;
  membership uuid;
BEGIN
  IF public.get_staff_role(b) IS DISTINCT FROM 'owner' OR staff_kind IS NULL OR staff_kind = 'owner'
     OR NOT EXISTS (SELECT FROM public.outlets WHERE business_id=b AND id=o AND is_active) THEN
    RAISE EXCEPTION 'Pemilik dan cabang tugas aktif diperlukan.';
  END IF;
  IF staff_pin IS NULL OR staff_pin !~ '^[0-9]{6}$' OR salary < 0 OR discount NOT BETWEEN 0 AND 100
     OR NULLIF(trim(display_name),'') IS NULL OR NULLIF(trim(login),'') IS NULL THEN
    RAISE EXCEPTION 'Data pegawai tidak valid.';
  END IF;
  -- A direct login must never activate a pending Google invitation.
  IF EXISTS (SELECT FROM public.app_users WHERE lower(email)=lower(login)) OR
     EXISTS (SELECT FROM public.staff_invitations WHERE lower(email)=lower(login)
             AND status='pending' AND expires_at>now()) THEN
    RAISE EXCEPTION 'Username atau email sudah digunakan atau memiliki undangan aktif.';
  END IF;
  INSERT INTO public.app_users(email,full_name,is_email_verified)
    VALUES (lower(login),display_name,false) RETURNING id INTO new_user;
  IF EXISTS (SELECT FROM public.staff_memberships WHERE user_id=new_user) THEN
    RAISE EXCEPTION 'Email memiliki undangan aktif.';
  END IF;
  INSERT INTO public.staff_memberships(business_id,outlet_id,user_id,role,pin_hash,max_discount_pct,base_salary)
    VALUES (b,o,new_user,staff_kind,public.crypt(staff_pin,public.gen_salt('bf',10)),discount,salary)
    RETURNING id INTO membership;
  INSERT INTO public.audit_logs(business_id,actor_id,actor_role,action,entity_name,entity_id,new_data)
    VALUES (b,public.current_app_user_id(),'owner','STAFF_ACCOUNT_CREATED','staff_memberships',membership,
            jsonb_build_object('full_name',display_name,'role',staff_kind,'outlet_id',o,'max_discount_pct',discount));
  RETURN membership;
END $$;
