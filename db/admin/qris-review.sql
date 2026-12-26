-- Private reconciliation worksheet. Compare with provider and bank evidence before any allocation.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='2s';
SET LOCAL search_path=pg_catalog,public;
DO $guard$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN ('orders','order_payments','journal_entries','journal_lines','financial_accounts') AND row_security_active(oid)) THEN RAISE EXCEPTION 'Cakupan terbatas'; END IF;
END $guard$;
WITH q AS (
 SELECT o.id,o.business_id,o.outlet_id,o.created_at,
 sum(p.net_settlement_amount) AS net,
 bool_or(p.financial_account_id IS NOT NULL) AS campur,
 sum(p.amount) AS bruto,sum(p.mdr_fee_amount) AS mdr
 FROM orders o JOIN order_payments p ON p.order_id=o.id AND p.business_id=o.business_id
 WHERE p.method='qris' AND o.status='completed'
 GROUP BY o.id HAVING bool_or(p.financial_account_id IS NULL)
), cek AS (
 SELECT q.*,j.n,j.debit,j.baris,j.lain,a.opsi FROM q
 CROSS JOIN LATERAL (
  SELECT count(DISTINCT e.id) AS n,
   count(*) FILTER (WHERE l.account_code='1104' AND lower(l.memo)='qris' AND l.debit>0) AS baris,
   sum(l.debit-l.credit) FILTER (WHERE l.account_code='1104' AND lower(l.memo)='qris') AS debit,
   count(*) FILTER (WHERE l.account_code<>'1104' AND lower(l.memo)='qris' AND l.debit>0) AS lain
  FROM journal_entries e LEFT JOIN journal_lines l ON l.journal_entry_id=e.id AND l.business_id=e.business_id
  WHERE e.reference_type='pos_order' AND e.reference_id=q.id AND e.business_id=q.business_id AND e.outlet_id=q.outlet_id
 ) j CROSS JOIN LATERAL (
  SELECT count(*) AS opsi FROM financial_accounts f
  WHERE f.business_id=q.business_id AND f.outlet_id=q.outlet_id AND f.account_type='qris_settlement' AND f.coa_code='1104' AND f.is_active
 ) a
)
SELECT o.invoice_number AS nota, c.created_at AT TIME ZONE 'Asia/Jakarta' AS waktu_wib,
 c.business_id, c.outlet_id, c.bruto,c.mdr,c.net,c.debit AS debit_1104,c.opsi AS opsi_aktif,
 CASE WHEN c.n=1 AND c.baris>0 AND c.debit=c.net AND c.lain=0 AND c.net=c.bruto-c.mdr AND NOT c.campur
      THEN 'cek bukti pencairan' ELSE 'tinjau jurnal' END AS tindakan
 FROM cek c JOIN orders o ON o.id=c.id ORDER BY c.business_id,c.outlet_id,c.created_at,c.id;
COMMIT;
