-- Logical archive only. No rows are moved or deleted. Retain the dashboard
-- reconciliation from 07 and the approval counts from 09.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $migration$
DECLARE
  dashboard text := pg_get_functiondef('public.get_owner_dashboard_overview(uuid,uuid,date,date)'::regprocedure);
  old_limit text := 'ORDER BY created_at DESC LIMIT 8';
  scoped_limit text := $sql$AND created_at >= (v_start::timestamp AT TIME ZONE 'Asia/Jakarta')
          AND created_at < ((v_end+1)::timestamp AT TIME ZONE 'Asia/Jakarta')
        ORDER BY created_at DESC, id DESC LIMIT 8$sql$;
  marker text := $sql$'recent_transactions', COALESCE($sql$;
BEGIN
  IF strpos(dashboard,scoped_limit) = 0 THEN
    IF strpos(dashboard,old_limit) = 0 OR strpos(dashboard,marker) = 0 THEN
      RAISE EXCEPTION 'Versi fungsi dasbor berbeda. Periksa migrasi 07 dan 09.';
    END IF;
    EXECUTE replace(replace(dashboard,old_limit,scoped_limit),marker,
      $sql$'has_transactions', EXISTS (
      SELECT FROM public.orders WHERE business_id = p_business_id
        AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
    ),
    $sql$ || marker);
  END IF;
END;
$migration$;
ALTER FUNCTION public.get_owner_dashboard_overview(uuid,uuid,date,date) SET timezone='Asia/Jakarta';
COMMIT;
