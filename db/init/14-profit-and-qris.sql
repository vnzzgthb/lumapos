-- Additive upgrade for schema 13. Never re-post historical payments.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $migration$
DECLARE
 d text := pg_get_functiondef('public.get_owner_dashboard_overview(uuid,uuid,date,date)'::regprocedure);
 c text := pg_get_functiondef('public.process_pos_checkout(jsonb)'::regprocedure);
 old_profit text := $old$v_net_profit := v_net_sales - v_total_cogs - v_total_opex;
  v_prev_profit := v_prev_sales - v_prev_cogs - v_prev_opex;$old$;
 -- Same date, outlet and journal accounts as computeLiveSakEmkmStatements.
 journal_profit text := $new$SELECT coalesce(sum(l.credit-l.debit) FILTER (WHERE e.entry_date>=v_start),0),
         coalesce(sum(l.credit-l.debit) FILTER (WHERE e.entry_date<v_start),0)
  INTO v_net_profit,v_prev_profit
  FROM public.journal_entries e
  JOIN public.journal_lines l ON l.journal_entry_id=e.id AND l.business_id=e.business_id
  JOIN public.chart_of_accounts a ON a.business_id=e.business_id AND a.code=l.account_code
  WHERE e.business_id=p_business_id AND (p_outlet_id IS NULL OR e.outlet_id=p_outlet_id)
    AND e.entry_date BETWEEN v_prev_start AND v_end
    AND (a.code IN ('4101','4102','4103','4201','5101','6201') OR a.category='expense');$new$;
 guard text := $new$IF v_method = 'qris' AND (v_fin_acc.account_type <> 'qris_settlement' OR v_fin_acc.coa_code <> '1104') THEN
            RAISE EXCEPTION 'Gunakan rekening settlement QRIS 1104 aktif milik cabang ini.';
          END IF;
          $new$;
BEGIN
 IF strpos(d,journal_profit)=0 THEN
   IF strpos(d,old_profit)=0 OR strpos(d,'''has_transactions''')=0 THEN
     RAISE EXCEPTION 'Versi dasbor berbeda. Periksa skema 13.';
   END IF;
   EXECUTE replace(d,old_profit,journal_profit);
 END IF;
 IF strpos(c,guard)=0 THEN
   IF strpos(c,'AND outlet_id = v_outlet_id FOR UPDATE;')=0 OR
      split_part(c,'v_acc_code := v_fin_acc.coa_code;',2)='' OR
      strpos(c,'Pilih rekening pembayaran aktif di cabang transaksi.')=0 THEN
      RAISE EXCEPTION 'Versi checkout tidak sesuai skema 13.';
   END IF;
   EXECUTE replace(c,'v_acc_code := v_fin_acc.coa_code;',guard || 'v_acc_code := v_fin_acc.coa_code;');
 END IF;
END $migration$;
-- Return counts only. Existing restrictive branch policies stay unchanged.
CREATE OR REPLACE FUNCTION public.platform_counts(b uuid,u uuid)
RETURNS TABLE(outlet_count int,staff_count int,has_membership boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT (SELECT count(*)::int FROM public.outlets WHERE business_id=b AND is_active),
        (SELECT count(*)::int FROM public.staff_memberships WHERE business_id=b AND is_active AND role<>'owner'),
        EXISTS (SELECT FROM public.staff_memberships WHERE user_id=u)
$$;
REVOKE ALL ON FUNCTION public.platform_counts(uuid,uuid) FROM PUBLIC;

-- Check all memberships under the same lock before retiring a staff login.
CREATE OR REPLACE FUNCTION public.remove_staff_membership(b uuid, m uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE u uuid;
BEGIN
 IF public.get_staff_role(b) IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Khusus pemilik'; END IF;
 SELECT user_id INTO STRICT u FROM public.staff_memberships
 WHERE id=m AND business_id=b AND role<>'owner' AND user_id<>public.current_app_user_id() FOR UPDATE;
 PERFORM 1 FROM public.app_users WHERE id=u FOR UPDATE;
 DELETE FROM public.staff_memberships WHERE id=m AND business_id=b;
 DELETE FROM public.active_sessions WHERE business_id=b AND user_id=u;
 IF EXISTS (SELECT FROM public.staff_memberships WHERE user_id=u)
    OR EXISTS (SELECT FROM public.businesses WHERE owner_user_id=u)
    OR EXISTS (SELECT FROM public.platform_owner_whitelist w JOIN public.app_users a
       ON w.user_id=a.id OR lower(w.email)=lower(a.email) WHERE a.id=u) THEN RETURN; END IF;
 BEGIN
   DELETE FROM public.app_users WHERE id=u;
 EXCEPTION WHEN foreign_key_violation THEN
   UPDATE public.app_users SET email='deleted.'||u||'@archived.lumapos.local',password_hash=NULL WHERE id=u;
 END;
END $$;
REVOKE ALL ON FUNCTION public.remove_staff_membership(uuid,uuid) FROM PUBLIC;
COMMIT;
