-- Single read-only query. Check same-code accounts within a single outlet, including inactive ones.
-- Never infer a bank from a name, a current default, or a payment in another outlet.
WITH accounts AS (
  SELECT id, business_id, outlet_id, coa_code, current_balance,
         count(*) OVER (PARTITION BY business_id,outlet_id,coa_code) AS siblings
  FROM public.financial_accounts WHERE coa_code IN ('1101','1102','1103','1104')
), shared AS (
  SELECT DISTINCT business_id,outlet_id,coa_code FROM accounts WHERE siblings>1
), postings AS (
  SELECT g.*, l.debit-l.credit AS delta,
    CASE WHEN l.financial_account_id IS NOT NULL THEN direct.id ELSE payment.id END AS account_id
  FROM shared g
  JOIN public.journal_entries e ON e.business_id=g.business_id AND e.outlet_id IS NOT DISTINCT FROM g.outlet_id
  JOIN public.journal_lines l ON l.journal_entry_id=e.id AND l.business_id=e.business_id AND l.account_code=g.coa_code
  LEFT JOIN public.financial_accounts direct ON direct.id=l.financial_account_id
    AND direct.business_id=g.business_id AND direct.outlet_id IS NOT DISTINCT FROM g.outlet_id
    AND direct.coa_code=g.coa_code
  LEFT JOIN LATERAL (
    SELECT (array_agg(DISTINCT a.id))[1] AS id
    FROM public.order_payments p
    JOIN public.orders o ON o.id=p.order_id AND o.business_id=p.business_id
    JOIN public.financial_accounts a ON a.id=p.financial_account_id AND a.business_id=p.business_id
      AND a.outlet_id=o.outlet_id AND a.coa_code=g.coa_code
    WHERE l.financial_account_id IS NULL AND p.business_id=g.business_id AND o.outlet_id=g.outlet_id
      AND p.order_id=e.reference_id AND p.method<>'kasbon'
      AND ((e.reference_type='pos_order' AND p.net_settlement_amount=l.debit AND l.debit>0)
        OR (e.reference_type='pos_void' AND p.net_settlement_amount=l.credit AND l.credit>0))
    HAVING count(DISTINCT a.id)=1
  ) payment ON true
), unresolved AS (
  SELECT DISTINCT business_id,outlet_id,coa_code FROM postings WHERE account_id IS NULL
), totals AS (
  SELECT account_id,sum(delta) AS amount FROM postings GROUP BY account_id
)
SELECT count(*) FILTER (WHERE a.current_balance<>coalesce(t.amount,0)) AS rekening_selisih,
       (SELECT count(*) FROM unresolved) AS kelompok_ambigu
FROM accounts a LEFT JOIN totals t ON t.account_id=a.id
WHERE a.siblings>1 AND NOT EXISTS (
  SELECT FROM unresolved u WHERE u.business_id=a.business_id
    AND u.outlet_id IS NOT DISTINCT FROM a.outlet_id AND u.coa_code=a.coa_code
)
