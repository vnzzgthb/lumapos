-- Operator only. One bounded, read-only snapshot. No identities or amounts in output.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog,public;
WITH latest AS (
  SELECT DISTINCT ON (business_id,outlet_id,product_id,variant_id)
         business_id,outlet_id,product_id,variant_id,qty_after
    FROM public.stock_movements
   ORDER BY business_id,outlet_id,product_id,variant_id,id DESC
), stock AS (
  SELECT count(*) AS gaps
    FROM public.inventory_balances b FULL JOIN latest m
      ON (b.business_id,b.outlet_id,b.product_id)=(m.business_id,m.outlet_id,m.product_id)
     AND b.variant_id IS NOT DISTINCT FROM m.variant_id
   WHERE b.qty_on_hand<0 OR (m.qty_after IS NOT NULL AND m.qty_after IS DISTINCT FROM b.qty_on_hand)
), receipts AS (
  SELECT business_id,order_id,sum(amount) AS applied,sum(mdr_fee_amount) AS fee,
         bool_or(amount<>net_settlement_amount+mdr_fee_amount) AS invalid
    FROM public.order_payments GROUP BY business_id,order_id
), postings AS (
  SELECT business_id,outlet_id,reference_id,count(*) AS n
    FROM public.journal_entries WHERE reference_type='pos_order'
   GROUP BY business_id,outlet_id,reference_id
), moved AS (
  SELECT DISTINCT business_id,outlet_id,reference_id FROM public.stock_movements
  WHERE reference_type='pos_order' AND qty_change<0
), sales AS (
  SELECT count(*) AS issues
    FROM public.orders o
    LEFT JOIN receipts r ON (r.business_id,r.order_id)=(o.business_id,o.id)
    LEFT JOIN public.order_financial_metrics f
      ON (f.business_id,f.outlet_id,f.order_id)=(o.business_id,o.outlet_id,o.id)
    LEFT JOIN postings p ON (p.business_id,p.outlet_id,p.reference_id)=(o.business_id,o.outlet_id,o.id)
    LEFT JOIN moved m ON (m.business_id,m.outlet_id,m.reference_id)=(o.business_id,o.outlet_id,o.id)
   WHERE o.status='completed' AND (
     o.paid_amount-o.change_amount<>o.net_amount OR coalesce(r.applied,0)<>o.net_amount
     OR r.invalid OR f.total_cogs IS NULL OR coalesce(r.fee,0) IS DISTINCT FROM f.total_mdr_fee
     OR p.n>1 OR (p.n IS NULL AND (o.net_amount<>0 OR f.total_cogs<>0))
     OR (f.total_cogs>0 AND m.reference_id IS NULL))
), offers AS (
  SELECT signup_open, count(*) FILTER (WHERE (settings->>'daily')::int>0
    AND days BETWEEN (settings->>'min')::int AND (settings->>'max')::int
    AND coalesce((settings->'packages'->>(days::text))::int,1)>0) AS plans
  FROM public.platform_pricing CROSS JOIN (VALUES(30),(90),(365)) d(days)
  GROUP BY signup_open
)
SELECT offers.signup_open,offers.plans,stock.gaps,sales.issues,
  (SELECT count(*) FROM public.platform_snap s LEFT JOIN public.platform_invoices i ON i.id=s.invoice_id
    WHERE s.state='paid' AND (i.status IS DISTINCT FROM 'paid'
      OR i.closed_by IS DISTINCT FROM ('midtrans:'||s.mode) OR s.provider_ref IS NULL
      OR i.payment_ref IS DISTINCT FROM ((CASE WHEN s.qris THEN 'QRIS:' ELSE 'SNAP:' END)||s.provider_ref))) AS mismatch,
  (SELECT count(*) FROM public.platform_snap WHERE
    (state='creating' AND started_at<now()-interval '15 minutes')
    OR (state='pending' AND coalesce(qr_until,started_at+interval '24 hours')<now()-interval '15 minutes')) AS overdue,
  (SELECT count(*) FROM public.platform_snap WHERE mode='sandbox' AND state IN ('creating','pending','paid')) AS simulated,
  (SELECT count(*) FROM public.cashier_shifts WHERE status='closed' AND cash_variance<>0 AND
    (variance_resolution->>'action'='review' OR (variance_resolution IS NULL AND NOT coalesce(variance_waived,false)))) AS unresolved
FROM offers,stock,sales;
COMMIT;
