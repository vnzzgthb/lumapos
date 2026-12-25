-- Run with ON_ERROR_STOP as the schema owner on the intended database.
-- Checks the expected end state, not a migration ledger. No customer data returned.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
DO $check$
DECLARE
  missing text;
BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 16 THEN
    RAISE EXCEPTION 'Rilis ini diuji pada PostgreSQL 16. Periksa versi server.';
  END IF;
  IF current_setting('TimeZone') <> 'Asia/Jakarta' THEN
    RAISE EXCEPTION 'Periksa zona waktu database. Diperlukan Asia/Jakarta.';
  END IF;
  SELECT string_agg(label, ', ' ORDER BY label) INTO missing FROM (VALUES
    ('04', to_regprocedure('public.outlet_in_scope(uuid,uuid)') IS NOT NULL),
    ('05', EXISTS (SELECT FROM pg_enum WHERE enumtypid='public.stock_movement_type'::regtype
                   AND enumlabel='adjustment_in')),
    ('06', to_regprocedure('public.create_outlet_staff(uuid,uuid,text,text,public.staff_role,text,numeric,numeric)') IS NOT NULL),
    ('07', to_regclass('public.order_fifo_allocations') IS NOT NULL),
    ('08', to_regclass('public.idx_shift_logs_report') IS NOT NULL),
    ('09', to_regprocedure('public.expire_due_approvals(uuid,uuid)') IS NOT NULL),
    ('10', to_regprocedure('public.pos_approval(uuid,text,uuid,text,jsonb,uuid,text)') IS NOT NULL),
    ('11', to_regprocedure('public.change_owner_record(uuid,text,uuid,boolean,text,uuid)') IS NOT NULL),
    ('12', EXISTS (SELECT FROM pg_proc WHERE oid=to_regprocedure('public.get_owner_dashboard_overview(uuid,uuid,date,date)')
                   AND strpos(prosrc,'''has_transactions''')>0 AND 'TimeZone=Asia/Jakarta'=ANY(proconfig))),
    ('13 PO', EXISTS (SELECT FROM pg_proc WHERE oid=to_regprocedure('public.receive_purchase_order(uuid,numeric,uuid)')
                      AND strpos(prosrc,'v_grand_total, v_fin_acc.id)')>0)),
    ('13 log', to_regclass('public.shift_log_posting_once') IS NOT NULL),
    ('13 trigger', (SELECT count(*)=3 FROM pg_trigger WHERE tgenabled IN ('O','A')
       AND (tgrelid,tgname) IN (('public.journal_lines'::regclass,'track_drawer_posting'),
                                ('public.cashier_shifts'::regclass,'check_shift_pending_cash'),
                                ('public.orders'::regclass,'check_cash_void_shift'))))
  ) checks(label,ok) WHERE ok IS NOT TRUE;
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'Periksa migrasi %', missing; END IF;
END;
$check$;

SELECT 'schema-13' AS checked,
       (SELECT count(*) FROM public.cashier_shifts WHERE status='open') AS open_shifts,
       (SELECT count(*) FROM public.approval_requests
        WHERE status='pending' AND expires_at>statement_timestamp()) AS pending_approvals;
COMMIT;
